import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import {CATALOG,validatePins,assertStartup,MAX_PIN_AGE_MS} from '../policy.mjs';
import {checkProcessState} from '../guard.mjs';
import {buildRequest,runProbe,createNativeTransport} from '../probe.mjs';
https.request=()=>{throw Error('real HTTPS forbidden in test');};
globalThis.fetch=()=>{throw Error('real fetch forbidden in test');};
const pin=provider=>({version:1,provider,ipv4:'8.8.8.8',created_ms:Date.now()});
const key='fixture-only-never-real-credential';
const env={FELIC_METADATA_MODE:'metadata-probe',FELIC_METADATA_OPERATOR_APPROVED:'true',FELIC_PAID_ENABLED:'false',FELIC_LIVE_NETWORK:'metadata-only',FELIC_METADATA_PROVIDER:'openai'};
test('mandatory owner activation, no paid mode or provider-key/proxy/TLS env',()=>{
  assert.doesNotThrow(()=>assertStartup(env));
  assert.throws(()=>createNativeTransport('openai',pin('openai'),key));
  for(const e of [{FELIC_METADATA_OPERATOR_APPROVED:'false'},{FELIC_METADATA_MODE:'production'},{FELIC_PAID_ENABLED:'true'},{FELIC_LIVE_NETWORK:'true'},{FELIC_METADATA_PROVIDER:'other'},{OPENAI_API_KEY:''},{GEMINI_API_KEY:'fake'},{HTTPS_PROXY:'fake'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},{NODE_OPTIONS:'fake'}])assert.throws(()=>assertStartup({...env,...e}),/startup_locked/);
});
test('exact provider, fresh one public IPv4 pin, no extra destination or private/IPv6/future pin',()=>{
  for(const p of ['openai','gemini'])assert.equal(validatePins(pin(p),p).ipv4,'8.8.8.8');
  for(const ip of ['127.0.0.1','192.168.10.11','169.254.169.254','10.2.0.1','100.64.1.2','192.0.2.2','224.1.2.3','240.0.0.1','::1','::ffff:8.8.8.8','api.openai.com'])assert.throws(()=>validatePins({...pin('openai'),ipv4:ip},'openai'),/pin_invalid/);
  assert.throws(()=>validatePins({...pin('openai'),created_ms:Date.now()-MAX_PIN_AGE_MS-1},'openai'),/pin_invalid/);
  assert.throws(()=>validatePins({...pin('openai'),created_ms:Date.now()+10000},'openai'),/pin_invalid/);
  assert.throws(()=>validatePins({...pin('openai'),url:'https://evil.invalid'},'openai'),/pin_invalid/);
  assert.throws(()=>validatePins(pin('gemini'),'openai'),/pin_invalid/);
});
const zero='0000000000000000',status=['CapInh','CapPrm','CapEff','CapBnd','CapAmb'].map(n=>n+':\t'+zero).join('\n')+'\nNoNewPrivs:\t1\n';
const state={uid:1000,gid:1000,status,netns:'net:[12345]',hostNetns:'net:[12346]',ipv6All:'1',ipv6Default:'1',egressAttested:'v1'};
test('runtime process must be non-root with zero effective/permitted/bounding/ambient/inheritable caps, separate netns, IPv6 disabled',()=>{
  assert.doesNotThrow(()=>checkProcessState(state));
  for(const e of [{uid:0},{gid:0},{netns:state.hostNetns},{hostNetns:''},{ipv6All:'0'},{ipv6Default:'0'},{egressAttested:'no'},{status:status.replace('CapBnd:\t'+zero,'CapBnd:\t0000000000001000')},{status:status.replace('NoNewPrivs:\t1','NoNewPrivs:\t0')},{status:status.replace('CapEff:\t'+zero,'CapEff:\t0000000000001000')}])assert.throws(()=>checkProcessState({...state,...e}),/egress_unverified/);
});
test('pinned TLS request has provider hostname/SNI, exact GET path and provider credential header only',()=>{
  for(const p of ['openai','gemini']){
    const signal=new AbortController().signal,u=new URL(CATALOG[p].url),req=buildRequest(p,pin(p),key,signal);
    assert.equal(req.hostname,'8.8.8.8');assert.equal(req.port,443);assert.equal(req.path,u.pathname);assert.equal(req.method,'GET');assert.equal(req.servername,u.hostname);assert.equal(req.headers.Host,u.hostname);assert.equal(req.rejectUnauthorized,true);assert.equal(req.minVersion,'TLSv1.2');assert.equal(req.agent,false);assert.equal(req.family,4);assert.equal(req.signal,signal);assert.equal(typeof req.checkServerIdentity,'function');
    assert.equal(req.headers['Accept-Encoding'],'identity');
    if(p==='openai'){assert.equal(req.headers.Authorization,'Bearer '+key);assert(!Object.hasOwn(req.headers,'x-goog-api-key'));}
    else{assert.equal(req.headers['x-goog-api-key'],key);assert(!Object.hasOwn(req.headers,'Authorization'));}
    assert.equal(req.body,undefined);assert.equal(req.lookup,undefined);
  }
  assert.throws(()=>buildRequest('openai',pin('openai'),'bad\nkey',new AbortController().signal),/credential_unavailable/);
});
test('both metadata providers one call, output only allowlisted names, pagination conservative, no key or raw response leakage',async()=>{
  for(const p of ['openai','gemini']){
    let calls=0;
    const result=await runProbe({provider:p,pin:pin(p),credential:key,transport:opts=>{
      calls++;assert.equal(opts.method,'GET');
      return p==='openai'?Response.json({object:'list',has_more:true,data:[{id:CATALOG[p].models[0],object:'model',key},{id:'unknown-secret-model',object:'model'}]}):Response.json({models:[{name:'models/'+CATALOG[p].models[0],description:key}],nextPageToken:'secret-token'});
    }});
    assert.equal(result.result,'ok');assert.equal(result.metadata_attempts,1);assert.equal(calls,1);assert.equal(result.simulated,true);assert.equal(result.credential_configured,false);assert.equal(result.generation_calls,0);assert.equal(result.upload_calls,0);assert.equal(result.paid_enabled,false);assert.equal(result.generation_entitlement_verified,false);assert.equal(result.price_verified,false);assert.equal(result.catalog_page_complete,false);assert.equal(result.models[0].metadata_presence,'present');
    assert(!JSON.stringify(result).includes(key));assert(!JSON.stringify(result).includes('unknown-secret-model'));assert(!JSON.stringify(result).includes('secret-token'));
  }
});
test('unknown provider, invalid pin, invalid credential never call transport',async()=>{
  let calls=0;const t=()=>{calls++;return Response.json({});};
  for(const opts of [{provider:'evil',pin:pin('openai'),credential:key},{provider:'openai',pin:{...pin('openai'),ipv4:'127.0.0.1'},credential:key},{provider:'openai',pin:pin('openai'),credential:'bad'}]){
    const v=await runProbe({...opts,transport:t});assert.equal(v.result,'blocked');assert.equal(v.metadata_attempts,0);
  }
  assert.equal(calls,0);
});
test('redirect and non-200 refusal, raw provider error/key never returned, no retry',async()=>{
  for(const [code,expected] of [[301,'redirect_refused'],[307,'redirect_refused'],[401,'provider_auth_failed'],[403,'provider_auth_failed'],[429,'provider_throttled'],[503,'provider_unavailable']]){
    let n=0;
    const v=await runProbe({provider:'openai',pin:pin('openai'),credential:key,transport:()=>{n++;return new Response(key,{status:code,headers:{location:'https://evil.invalid/private'}});}});
    assert.equal(v.error,expected);assert.equal(v.metadata_attempts,1);assert.equal(n,1);assert(!JSON.stringify(v).includes(key));assert(!JSON.stringify(v).includes('evil.invalid'));
  }
});
test('malformed, encoded, oversized header, streamed oversize or wrong catalog shape rejected',async()=>{
  for(const [create,expected] of [
    [()=>new Response('bad'),'invalid_metadata'],
    [()=>new Response('{bad',{headers:{'content-type':'application/json'}}),'invalid_metadata'],
    [()=>Response.json({object:'list',data:[{id:1}]}),'invalid_metadata'],
    [()=>new Response('{}',{headers:{'content-type':'application/json','content-encoding':'gzip'}}),'invalid_metadata'],
    [()=>new Response('{}',{headers:{'content-type':'application/json','content-length':'9999999'}}),'response_too_large'],
    [()=>new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(150));c.enqueue(new Uint8Array(150));c.close();}}),{headers:{'content-type':'application/json'}}),'response_too_large']
  ])assert.equal((await runProbe({provider:'openai',pin:pin('openai'),credential:key,transport:create,maxBytes:200})).error,expected);
});
test('transport failure, deadline before headers and hanging body all stop without retry',async()=>{
  let n=0;const a=await runProbe({provider:'gemini',pin:pin('gemini'),credential:key,transport:()=>{n++;throw Error(key);}});assert.equal(a.error,'transport_failed');assert.equal(n,1);assert(!JSON.stringify(a).includes(key));
  let aborted=false;n=0;
  const b=await runProbe({provider:'gemini',pin:pin('gemini'),credential:key,timeoutMs:25,transport:opts=>{n++;return new Promise((_,reject)=>opts.signal.addEventListener('abort',()=>{aborted=true;reject(Error('blocked'));},{once:true}));}});
  assert.equal(b.error,'timeout');assert.equal(aborted,true);assert.equal(n,1);
  let cancelled=false;
  const c=await runProbe({provider:'gemini',pin:pin('gemini'),credential:key,timeoutMs:25,transport:()=>new Response(new ReadableStream({pull(){return new Promise(()=>{});},cancel(){cancelled=true;}}),{headers:{'content-type':'application/json'}})});
  assert.equal(c.error,'timeout');assert.equal(cancelled,true);
});
