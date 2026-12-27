import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,symlinkSync,linkSync,unlinkSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import http from 'node:http';
import https from 'node:https';
import {CATALOG,assertEndpoint,assertIntent,assertFixtureEnv,MAX_METADATA_BYTES,safeStatus} from '../policy.mjs';
import {createFixtureDispatcher,syntheticTransport,summarizeCatalog} from '../dispatcher.mjs';
import {readOwnedSecret,loadProviderCredential,verifyBearer} from '../secrets.mjs';
import {createMetadataHttpsTransport,isPublicIPv4} from '../https-transport.mjs';
import {makeServer,makeRateGate,peerCall,sanitizePeer} from '../http.mjs';
import {createBudgetPreview} from '../budget-preview.mjs';
// Make the suite fail closed if any test path tries real HTTPS or a non-loopback fetch.
const localFetch=globalThis.fetch;
globalThis.fetch=(url,...args)=>{assert.equal(new URL(url).hostname,'127.0.0.1','external fetch forbidden in fixture tests');return localFetch(url,...args);};
https.request=()=>{throw Error('real HTTPS forbidden in fixture tests');};
const withTemp=fn=>{const p=mkdtempSync(join(tmpdir(),'felic-p5b2a-'));try{return fn(p);}finally{rmSync(p,{recursive:true,force:true});}};
const intent=provider=>({provider,operation:'list_models'});
const fixtureEnv={FELIC_CONNECT_MODE:'connectivity-fixture',FELIC_PAID_ENABLED:'false',FELIC_LIVE_NETWORK:'false'};
const token=()=>randomBytes(32).toString('hex');
test('locked startup and dormant real HTTPS/provider credentials, no environment unlock',()=>{
  assert.doesNotThrow(()=>assertFixtureEnv(fixtureEnv));
  for(const extra of [{FELIC_CONNECT_MODE:'live'},{FELIC_PAID_ENABLED:'true'},{FELIC_LIVE_NETWORK:'true'},{OPENAI_API_KEY:''},{GEMINI_API_KEY:'fake'},{GOOGLE_API_KEY:'fake'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},{HTTPS_PROXY:'http://localhost:1'},{NODE_EXTRA_CA_CERTS:'/tmp/file'},{NODE_OPTIONS:'--require x'}])assert.throws(()=>assertFixtureEnv({...fixtureEnv,...extra}),/offline_locked/);
  assert.throws(createMetadataHttpsTransport,/offline_locked/);
  for(const p of ['openai','gemini'])assert.throws(()=>loadProviderCredential(p),/offline_locked/);
});
test('only two exact canonical GET catalog URLs; every paid method or arbitrary URL rejected',()=>{
  for(const p of ['openai','gemini']){
    const u=CATALOG[p].url;assert.equal(assertEndpoint(p,u,'GET').href,u);
    for(const [url,method] of [[u,'POST'],[u,'DELETE'],[u,'HEAD'],[u+'?x=1','GET'],[u+'#foo','GET'],[u.replace('https:','http:'),'GET'],[u.replace('https://','https://user@'),'GET'],[u.replace('/v1','/:443/v1'),'GET'],[u.replace('/v1','%2fv1'),'GET'],['https://127.0.0.1/','GET'],['https://api.openai.com.evil.invalid/v1/models','GET'],['https://api.openai.com/v1/images/generations','POST'],['https://api.openai.com/v1/images/edits','POST'],['https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=fake','POST'],['https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent','POST']])assert.throws(()=>assertEndpoint(p,url,method),/scope_refused/);
  }
  assert.throws(()=>assertEndpoint('constructor',CATALOG.openai.url,'GET'));
});
test('paid and malformed intents never call transport',async()=>{
  let calls=0;const d=createFixtureDispatcher({transport:(...args)=>{calls++;return syntheticTransport(...args);}});
  for(const v of [{provider:'openai',operation:'generate_image'},{provider:'gemini',operation:'upload_start'},{provider:'gemini',operation:'edit'},{...intent('openai'),url:CATALOG.openai.url},{...intent('gemini'),body:''},null,[],{provider:'__proto__',operation:'list_models'},{provider:['openai'],operation:'list_models'}])assert.equal((await d.dispatch(v)).error,'scope_refused');
  assert.equal(calls,0);
});
test('fixture probes attach only provider-specific synthetic headers; output finite model names and no raw secret',async()=>{
  let calls=0;const d=createFixtureDispatcher({transport:(p,u,i)=>{calls++;assert.equal(i.method,'GET');assert.equal(i.redirect,'error');assert.equal(i.body,undefined);return syntheticTransport(p,u,i);}});
  for(const p of ['openai','gemini']){const v=await d.dispatch(intent(p));assert.equal(v.result,'ok');assert.equal(v.paid_enabled,false);assert.equal(v.live_network,false);assert.equal(v.credential_configured,false);assert.equal(v.generation_entitlement_verified,false);assert.equal(v.price_verified,false);assert.equal(v.models.length,CATALOG[p].models.length);assert(!JSON.stringify(v).includes('fixture-only-'));}
  assert.equal(calls,2);
});
test('unknown IDs and provider fields never leave sanitized metadata; pagination conservative',()=>{
  const unknown='secret-never-exported';
  const v=summarizeCatalog('openai',{object:'list',has_more:true,data:[{id:CATALOG.openai.models[0],object:'model',secret:unknown},{id:unknown,object:'model'}]});
  assert.equal(v.models[0].metadata_presence,'present');assert.equal(v.models[1].metadata_presence,'indeterminate');assert(!JSON.stringify(v).includes(unknown));
  assert.equal(summarizeCatalog('gemini',{models:[],nextPageToken:'private-token'}).models[0].metadata_presence,'indeterminate');
  assert.equal(summarizeCatalog('gemini',{models:[]}).models[0].metadata_presence,'not_listed');
  assert.equal(summarizeCatalog('openai',{object:'list',data:[]}).models[0].metadata_presence,'indeterminate');
  assert.throws(()=>summarizeCatalog('gemini',{models:[{name:'bad'}]}),/invalid_metadata/);
});
test('3xx/401/403/429/5xx and thrown errors are sanitized, no redirect or automatic retry',async()=>{
  for(const [status,code] of [[301,'redirect_refused'],[307,'redirect_refused'],[401,'provider_auth_failed'],[403,'provider_auth_failed'],[429,'provider_throttled'],[503,'provider_unavailable']]){
    let n=0;const d=createFixtureDispatcher({transport:()=>{n++;return new Response('private-body',{status,headers:{location:'https://evil.invalid/secret','x-request-id':'sensitive'}});}});
    const v=await d.dispatch(intent('openai'));assert.equal(v.error,code);assert.equal(n,1);assert(!JSON.stringify(v).match(/private-body|sensitive|evil/));
  }
  let n=0;const d=createFixtureDispatcher({transport:()=>{n++;throw Error('credential sentinel');}});const v=await d.dispatch(intent('gemini'));assert.equal(v.error,'transport_failed');assert.equal(n,1);assert(!JSON.stringify(v).includes('sentinel'));
});
test('bad JSON, body shape, content type, response length, streamed limit blocked',async()=>{
  for(const [create,code] of [
    [()=>new Response('{bad',{headers:{'content-type':'application/json'}}),'invalid_metadata'],
    [()=>Response.json([]),'invalid_metadata'],[()=>Response.json({object:'list',data:[{id:7}]}),'invalid_metadata'],
    [()=>new Response('hello'),'invalid_metadata'],
    [()=>new Response('{}',{headers:{'content-type':'application/json','content-length':String(MAX_METADATA_BYTES+1)}}),'response_too_large'],
    [()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(110));c.enqueue(new Uint8Array(110));c.close();}}),{headers:{'content-type':'application/json'}}),'response_too_large']
  ]){
    const d=createFixtureDispatcher({transport:create,maxBytes:200});assert.equal((await d.dispatch(intent('openai'))).error,code);
  }
});
test('timeout abort and single in-flight dispatch, no automatic retry',async()=>{
  let calls=0,aborted=false;
  const d=createFixtureDispatcher({timeoutMs:30,transport:(_p,_u,i)=>{calls++;return new Promise((_,reject)=>i.signal.addEventListener('abort',()=>{aborted=true;reject(Error('fixture abort'));},{once:true}));}});
  const a=d.dispatch(intent('openai'));assert.equal((await d.dispatch(intent('gemini'))).error,'busy');assert.equal((await a).error,'timeout');assert.equal(calls,1);assert.equal(aborted,true);
});
test('timeout also bounds a hanging response body',async()=>{
  let cancelled=false;
  const d=createFixtureDispatcher({timeoutMs:30,transport:()=>new Response(new ReadableStream({pull(){return new Promise(()=>{});},cancel(){cancelled=true;}}),{headers:{'content-type':'application/json'}})});
  assert.equal((await d.dispatch(intent('openai'))).error,'timeout');assert.equal(cancelled,true);
});
test('credential loader handles owner-only file, rejects insecure permissions/symlink/hardlink/oversize; never returns key in error',()=>withTemp(p=>{
  const dir=join(p,'secrets');mkdirSync(dir,{mode:0o700});
  const value=token(),file=join(dir,'operator.token');writeFileSync(file,value+'\n',{mode:0o600});
  assert.equal(readOwnedSecret(dir,'operator'),value);assert(verifyBearer('Bearer '+value,value));
  assert(!verifyBearer('Bearer '+token(),value));assert(!verifyBearer(value,value));assert(!verifyBearer('Bearer '+value+'\n',value));
  chmodSync(file,0o644);assert.throws(()=>readOwnedSecret(dir,'operator'),{message:'offline_locked'});chmodSync(file,0o600);
  chmodSync(dir,0o755);assert.throws(()=>readOwnedSecret(dir,'operator'),/offline_locked/);chmodSync(dir,0o700);
  linkSync(file,join(dir,'linked'));assert.throws(()=>readOwnedSecret(dir,'operator'),/offline_locked/);unlinkSync(join(dir,'linked'));
  symlinkSync(dir,join(p,'alias'));assert.throws(()=>readOwnedSecret(join(p,'alias'),'operator'),/offline_locked/);
  unlinkSync(file);symlinkSync(join(p,'missing'),file);assert.throws(()=>readOwnedSecret(dir,'operator'),/offline_locked/);unlinkSync(file);
  writeFileSync(file,'y'.repeat(5000),{mode:0o600});assert.throws(()=>readOwnedSecret(dir,'operator'),/offline_locked/);
  writeFileSync(file,value+'\n\n');assert.throws(()=>readOwnedSecret(dir,'operator'),/offline_locked/);
  writeFileSync(file,'not a token');assert.throws(()=>readOwnedSecret(dir,'operator'),/offline_locked/);
  assert.throws(()=>readOwnedSecret(dir,'../bad'),/offline_locked/);
}));
test('DNS policy blocks private, loopback, reserved and non-IPv4 addresses',()=>{
  for(const ip of ['0.0.0.0','127.0.0.1','10.1.2.3','172.16.5.6','192.168.10.11','169.254.169.254','100.64.0.1','192.0.2.1','198.18.0.1','203.0.113.1','224.1.2.3','240.0.0.1','::1','::ffff:127.0.0.1','not-an-ip'])assert.equal(isPublicIPv4(ip),false,ip);
  assert.equal(isPublicIPv4('8.8.8.8'),true);
});
test('global rate gate throttles both providers and resets only with monotonic interval',async()=>{
  let t=0,calls=0;const g=makeRateGate({max:2,windowMs:10,clock:()=>t});
  const f=()=>{calls++;return {result:'ok'};};
  await g.run(f,'openai');await g.run(f,'gemini');assert.equal((await g.run(f,'openai')).error,'rate_limited');assert.equal(calls,2);t=10;await g.run(f,'gemini');assert.equal(calls,3);
});
test('peer sanitization rejects raw credential leak and unknown model IDs',()=>{
  const safe={...safeStatus(),provider:'gemini',result:'ok',catalog_page_complete:true,models:[{model:CATALOG.gemini.models[0],metadata_presence:'present',key:'secret'}],secret:'secret'};
  assert(!JSON.stringify(sanitizePeer('gemini',safe)).includes('secret'));
  assert.equal(sanitizePeer('gemini',{...safe,models:[{model:'secret',metadata_presence:'present'}]}).error,'invalid_metadata');
  assert.equal(sanitizePeer('gemini',{...safe,paid_enabled:true}).error,'invalid_metadata');
});
test('four loopback HTTP roles: auth, finite catalog routing, layer-by-layer paid refusal, no secrets',async()=>{
  const op=token(),internal=token(),live=[];let dispatched=0;
  const listen=async s=>{live.push(s);s.listen(0,'127.0.0.1');await once(s,'listening');return 'http://127.0.0.1:'+s.address().port;};
  try{
    const d=await listen(makeServer({role:'dispatcher',internalToken:internal,dispatcher:createFixtureDispatcher({transport:(...args)=>{dispatched++;return syntheticTransport(...args);}})}));
    const w=await listen(makeServer({role:'worker',operatorToken:op,internalToken:internal,callDispatcher:(p,a)=>peerCall(d,p,a)}));
    const g=await listen(makeServer({role:'gemini',callWorker:(p,a)=>peerCall(w,p,a)}));
    const o=await listen(makeServer({role:'openai',callWorker:(p,a)=>peerCall(w,p,a)}));
    const call=async(base,path,auth,method='POST',body)=>{const r=await fetch(base+path,{method,headers:auth?{Authorization:'Bearer '+auth}:{},body});const v=await r.json();assert(!JSON.stringify(v).includes(op));assert(!JSON.stringify(v).includes(internal));return v;};
    assert.equal((await call(g,'/health',null,'GET')).result,'ok');
    assert.equal((await call(g,'/diagnostics/catalog')).error,'not_authorized');
    assert.equal((await call(w,'/catalog/gemini',internal)).error,'not_authorized');
    assert.equal((await call(d,'/catalog/openai',op)).error,'not_authorized');
    for(const [base,path,auth] of [[g,'/mcp',op],[o,'/images/generations',op],[w,'/catalog/gemini?url=evil',op],[d,'/upload/v1beta/files',internal],[d,'/v1/images/edits',internal],[g,'/diagnostics/catalog?x=y',op]])assert.equal((await call(base,path,auth)).error,'scope_refused');
    // fetch normalizes dot segments before sending; use raw request path to
    // exercise rejection of the actual noncanonical target at the worker.
    const raw=await new Promise((resolve,reject)=>{const u=new URL(w);const req=http.request({hostname:u.hostname,port:u.port,method:'POST',path:'/catalog/openai/../gemini',headers:{Authorization:'Bearer '+op}},res=>{const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve(JSON.parse(Buffer.concat(chunks))));});req.on('error',reject);req.end();});
    assert.equal(raw.error,'scope_refused');
    assert.equal((await call(g,'/diagnostics/catalog',op,'POST','body')).error,'scope_refused');
    assert.equal((await call(d,'/catalog/gemini',internal,'GET')).error,'scope_refused');
    assert.equal(dispatched,0);
    assert.equal((await call(g,'/diagnostics/catalog',op)).provider,'gemini');assert.equal((await call(o,'/diagnostics/catalog',op)).provider,'openai');assert.equal(dispatched,2);
  }finally{await Promise.all(live.map(s=>new Promise(r=>{s.close(r);s.closeAllConnections();})));}
});
const policy={approved_for_live:false,total_daily_milli:100,total_daily_jobs:4,providers:{gemini:{daily_milli:80,daily_jobs:3,max_job_milli:60},openai:{daily_milli:80,daily_jobs:3,max_job_milli:60}}};
const item=(id,provider,milli)=>({id,provider,milli,payload_sha:'a'.repeat(64)});
test('offline combined budget atomic cap, provider cap, idempotency and no release of cancelled reservation',()=>withTemp(p=>{
  const db=createBudgetPreview(join(p,'budget.sqlite'),policy);try{
    const a=item('gemini-job-0001','gemini',60);assert.equal(db.admit(a).reused,false);assert.equal(db.admit(a).reused,true);assert.throws(()=>db.admit({...a,milli:59}),/scope_refused/);
    assert.throws(()=>db.admit(item('gemini-job-0002','gemini',30)),/scope_refused/);
    assert.throws(()=>db.admit(item('openai-job-0001','openai',50)),/scope_refused/);
    db.admit(item('openai-job-0002','openai',40));db.cancel(a.id);
    assert.throws(()=>db.admit(item('gemini-job-0003','gemini',1)),/scope_refused/);
  }finally{db.close();}
}));
test('offline budget cross-day dispatch cap, persistent unknown/no replay, policy mismatch',()=>withTemp(p=>{
  let day='2026-12-27';const path=join(p,'budget.sqlite'),opts={day:()=>day};
  let db=createBudgetPreview(path,policy,opts);
  const a=item('gemini-job-0001','gemini',60),b=item('openai-job-0001','openai',40),c=item('openai-job-0002','openai',50);
  db.admit(a);db.admit(b);day='2026-12-28';db.admit(c);
  assert.equal(db.simulateClaim(a.id).provider_calls,0);db.simulateClaim(b.id);assert.throws(()=>db.simulateClaim(c.id),/scope_refused/);db.close();
  db=createBudgetPreview(path,policy,opts);assert.equal(db.recover(),2);assert.equal(db.status(a.id).state,'outcome_unknown');assert.throws(()=>db.simulateClaim(a.id),/scope_refused/);assert.throws(()=>db.simulateClaim(c.id),/scope_refused/);db.close();
  db=createBudgetPreview(path,{...policy,total_daily_milli:110},opts);assert.throws(()=>db.simulateClaim(c.id),/scope_refused/);db.close();
  assert.throws(()=>createBudgetPreview(':memory:',{...policy,approved_for_live:true},opts),/offline_locked/);
}));
