import {DatabaseSync,backup} from 'node:sqlite';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {syntheticPNG} from '../../phase5e/fixture.mjs';
const nativeBytes=p=>p==='gemini'?syntheticPNG(4096,4096):p==='flow'?syntheticPNG(3061,1312):syntheticPNG(3840,2160);
async function port(){const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function ready(url,child){for(let i=0;i<240;i++){if(child.exitCode!==null)throw Error('combined preview process exited');try{if((await fetch(url+'/health')).ok)return;}catch{}await sleep(40);}throw Error('combined preview health timeout');}
async function stop(child){if(child.exitCode===null&&child.signalCode===null){child.kill();await once(child,'exit');}}
test('four-process three-provider combined HTTP preview, OAuth, singleton worker, restart and ledger snapshot',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'felic-p5-http-')),refs=join(dir,'references'),out=join(dir,'output'),registry=join(dir,'projects.json');
 const ps=[];const [gp,op,fp,gg,og,fg]=await Promise.all([port(),port(),port(),port(),port(),port()]);
 try{
  await mkdir(join(refs,'demo'),{recursive:true});await writeFile(registry,'{"demo":"demo"}');
  const env={...process.env,FELIC_MODE:'three-provider-preview',FELIC_PAID_ENABLED:'false',FELIC_LIVE_NETWORK:'false',FELIC_GEMINI_WORKER_PORT:String(gp),FELIC_OPENAI_WORKER_PORT:String(op),FELIC_FLOW_WORKER_PORT:String(fp),FELIC_WORKER_HOST:'127.0.0.1',FELIC_DATA_ROOT:join(dir,'data'),FELIC_OUTPUT_ROOT:out,FELIC_HOST_OUTPUT_ROOT:out,FELIC_REFERENCES_ROOT:refs,FELIC_PHASE5F_REGISTRY_FILE:registry,FELIC_PHASE5F_POLICY_FILE:'phase5f.policy.example.json',FELIC_PHASE5F_TOTAL_POLICY_FILE:'phase5f.total.policy.example.json',GEMINI_ORIGIN:'http://127.0.0.1:'+gg,OPENAI_ORIGIN:'http://127.0.0.1:'+og,FLOW_ORIGIN:'http://127.0.0.1:'+fg,GEMINI_PREVIEW_SIGNING_SECRET:'s'.repeat(40),GEMINI_PREVIEW_OWNER_CODE:'g'.repeat(40),OPENAI_PREVIEW_SIGNING_SECRET:'v'.repeat(40),OPENAI_PREVIEW_OWNER_CODE:'o'.repeat(40),FLOW_PREVIEW_SIGNING_SECRET:'f'.repeat(40),FLOW_PREVIEW_OWNER_CODE:'z'.repeat(40)};
  delete env.OPENAI_API_KEY;delete env.GEMINI_API_KEY;delete env.GOOGLE_API_KEY;
  const worker=spawn(process.execPath,['phase5f/server.mjs'],{env:{...env,ROLE:'worker'},stdio:'ignore'});ps.push(worker);await ready('http://127.0.0.1:'+gp,worker);await ready('http://127.0.0.1:'+op,worker);await ready('http://127.0.0.1:'+fp,worker);
  const duplicate=spawn(process.execPath,['phase5f/server.mjs'],{env:{...env,ROLE:'worker',FELIC_GEMINI_WORKER_PORT:String(await port()),FELIC_OPENAI_WORKER_PORT:String(await port()),FELIC_FLOW_WORKER_PORT:String(await port())},stdio:'ignore'});
  ps.push(duplicate);const [duplicateCode]=await once(duplicate,'exit');assert.notEqual(duplicateCode,0,'duplicate worker must not acquire ledger');
  const calls={},tokens={};
  for(const [provider,p] of [['gemini',gg],['openai',og],['flow',fg]]){
    const gateway=spawn(process.execPath,['phase5f/server.mjs'],{env:{...env,ROLE:provider,FELIC_GATEWAY_PORT:String(p)},stdio:'ignore'});ps.push(gateway);
    const origin='http://127.0.0.1:'+p;await ready(origin,gateway);
    const resource=await fetch(origin+'/.well-known/oauth-protected-resource/mcp');assert.equal((await resource.json()).resource,origin+'/mcp');
    assert.equal((await fetch(origin+'/mcp',{method:'POST',body:'{}'})).status,401);
    const verifier='x'.repeat(50),challenge=createHash('sha256').update(verifier).digest('base64url'),redirect='http://127.0.0.1:9876/callback';
    const auth=await fetch(origin+'/authorize',{method:'POST',redirect:'manual',headers:{Origin:origin},body:new URLSearchParams({redirect_uri:redirect,client_id:'felic-chatgpt',response_type:'code',code_challenge_method:'S256',code_challenge:challenge,state:'p5-http',owner:env[provider.toUpperCase()+'_PREVIEW_OWNER_CODE']})});
    assert.equal(auth.status,303);
    const token=await fetch(origin+'/token',{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:'felic-chatgpt',redirect_uri:redirect,code:new URL(auth.headers.get('location')).searchParams.get('code'),code_verifier:verifier})});
    assert.equal(token.status,200);const access=(await token.json()).access_token;tokens[provider]=access;
    const call=async(name,args={})=>{const r=await fetch(origin+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});assert.equal(r.status,200);const result=(await r.json()).result;assert.equal(result.isError,undefined,result.content[0].text);return JSON.parse(result.content[0].text);};
    calls[provider]=call;const stat=await call('status');assert.equal(stat.paid_enabled,false);assert.equal(stat.production_network_enabled,false);
    const job={request_id:'phase5f-http-job-'+provider,prompt:'synthetic local test',...(provider==='flow'?{approved_flow_local_tickets:1,resolution:'2k',aspect_ratio:'21:9'}:{approved_reservation_usd:provider==='gemini'?.25:1,...(provider==='openai'?{model:'gpt-image-2.6-flare',size:'3840x2160',quality:'high',complexity:'low'}:{resolution:'4K',aspect_ratio:'1:1'})})};
    const q=await call('estimate_batch_cost',{project_id:'demo',items:[job]});
    const batch_request_id='phase5f-http-batch-'+provider;await call('generate_batch',{quote_id:q.quote_id,batch_request_id,confirmed:true});
    let b;for(let i=0;i<240;i++){b=await call('get_batch_status',{batch_request_id});if(b.complete)break;await sleep(50);}
    assert.equal(b.counts.response_saved,1);
    const m=await call('get_batch_manifest',{batch_request_id});assert.deepEqual(await readFile(m.jobs[0].assets[0].host_path),nativeBytes(provider));
    assert.equal(m.jobs[0].native_output_verified,true);assert.equal(m.jobs[0].provider_native_generation_verified,false);assert.equal(m.jobs[0].billing_status,'unreconciled');assert.equal(m.jobs[0].actual_cost_usd,null);
    if(provider==='flow'){assert.equal(m.jobs[0].flow_local_tickets,1);assert.equal(m.jobs[0].actual_flow_credits,null);assert.equal(m.jobs[0].reservation_usd,null);}else{
    const price=await call('estimate_published_cost',{provider,model:provider==='gemini'?'gemini-nano-banana-3':'gpt-image-2.6-flare',text_input_tokens:100,image_input_tokens:200,...(provider==='gemini'?{resolution:'4K',text_and_thinking_output_tokens:100}:{image_output_tokens:1000})});
    assert.equal(price.hard_billing_cap,false);assert.equal(price.paid_enabled,false);}
  }
  assert.equal((await calls.gemini('status')).combined_admitted_today.n,3);
  for(const [p,port] of [['gemini',gg],['openai',og],['flow',fg]])for(const [other,t] of Object.entries(tokens))if(other!==p)assert.equal((await fetch('http://127.0.0.1:'+port+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+t},body:'{}'})).status,401);
  assert.equal((await calls.openai('status')).combined_dispatched_today.n,3);
  // Force-kill the actual worker; retained completed images must not replay.
  worker.kill('SIGKILL');await once(worker,'exit');
  const dbPath=join(dir,'data','phase5f-three-provider-preview.sqlite');
  const db=new DatabaseSync(dbPath);
  // Deterministic crash-state fixture: no provider send occurred for these
  // seeded rows. Only the newly killed preview worker's DB is in scope.
  const original=db.prepare('SELECT j.*,b.project,q.policy FROM p5f_flow_jobs j JOIN p5f_flow_batches b ON b.id=j.batch_id JOIN p5f_flow_quotes q ON q.id=b.quote_id').get();
  db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
  for(const [tag,state] of [['claimed','running'],['queued','queued']]){
    const id='phase5f-recovery-'+tag,quote='phase5f-recovery-quote-'+tag,batch='phase5f-recovery-batch-'+tag,body={...JSON.parse(original.body),id};
    db.prepare('INSERT INTO p5f_flow_quotes VALUES(?,?,?,?,?,?,?)').run(quote,original.project,'generate_batch',JSON.stringify([body]),original.policy,original.reservation,original.created+900);
    db.prepare('INSERT INTO p5f_flow_batches VALUES(?,?,?,?,?,?)').run(batch,quote,original.project,original.admitted_day,original.reservation,original.created);
    db.prepare('INSERT INTO p5f_flow_jobs(id,batch_id,seq,body,reservation,admitted_day,dispatch_day,status,created,started) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,batch,1,JSON.stringify(body),original.reservation,original.admitted_day,state==='running'?original.dispatch_day:null,state,original.created,state==='running'?original.created:null);
  }
  db.exec('COMMIT');
  const snap=join(dir,'quarantine-snapshot.sqlite');
  await backup(db,snap);db.close();
  const quarantined=new DatabaseSync(snap,{readOnly:true});
  assert.equal(quarantined.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  assert.equal(quarantined.prepare('SELECT count(*) n FROM p5f_flow_jobs').get().n,3);
  assert.equal(quarantined.prepare('SELECT count(*) n FROM p5f_openai_jobs').get().n,1);
  quarantined.close(); // never restore a historic copy over the live ledger
  const restarted=spawn(process.execPath,['phase5f/server.mjs'],{env:{...env,ROLE:'worker'},stdio:'ignore'});
  ps.push(restarted);await ready('http://127.0.0.1:'+gp,restarted);await ready('http://127.0.0.1:'+op,restarted);await ready('http://127.0.0.1:'+fp,restarted);
  const interrupted=await calls.flow('get_job_status',{request_id:'phase5f-recovery-claimed'});
  assert.equal(interrupted.status,'outcome_unknown');
  let queued;
  for(let i=0;i<240;i++){queued=await calls.flow('get_job_status',{request_id:'phase5f-recovery-queued'});if(queued.status==='response_saved')break;await sleep(50);}
  assert.equal(queued.status,'response_saved');
  assert.deepEqual(await readFile(queued.assets[0].host_path),nativeBytes('flow'));
  for(const provider of ['gemini','openai','flow']){
    const b=await calls[provider]('get_batch_manifest',{batch_request_id:'phase5f-http-batch-'+provider});
    assert.equal(b.counts.response_saved,1);
    assert.deepEqual(await readFile(b.jobs[0].assets[0].host_path),nativeBytes(provider));
    assert.equal((await calls[provider]('status')).combined_admitted_today.n,5);
    assert.equal((await calls[provider]('status')).combined_dispatched_today.n,5);
  }
 }finally{for(const child of ps.reverse())await stop(child);await rm(dir,{recursive:true,force:true});}
});
test('server process rejects real API key or paid flag before opening sockets',async()=>{
 for(const override of [{FELIC_PAID_ENABLED:'true'},{OPENAI_API_KEY:'test-rejection-sentinel'},{FLOW_ACCESS_TOKEN:'test-rejection-sentinel'}]){
  const env={...process.env,FELIC_MODE:'three-provider-preview',FELIC_PAID_ENABLED:'false',FELIC_LIVE_NETWORK:'false',ROLE:'gemini',...override};
  const child=spawn(process.execPath,['phase5f/server.mjs'],{env,stdio:'ignore'});
  const [code]=await once(child,'exit');assert.notEqual(code,0);
 }
});
