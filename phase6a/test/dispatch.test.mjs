import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createCandidateQueue} from '../queue.mjs';
import {dispatchEnvelope,handoffMetadata,readHandoff,LIVE_RELEASED} from '../dispatch-contract.mjs';
import {buildGuardedJobRequest,executeLiveApiJob,runApiHandoffFixture} from '../api-executor.mjs';
import {createNativeFixture} from '../../phase5e/fixture.mjs';
import {createFlowFixture} from '../../phase5f/flow-fixture.mjs';
import {flowMeter} from '../../phase5f/flow-adapter.mjs';
const policy=JSON.parse(await readFile(new URL('../../phase5f.policy.example.json',import.meta.url),'utf8'));
const totalPolicy={approved_for_live:false,daily_max_jobs:4,daily_max_reservation_milli:1250,daily_max_flow_local_tickets:1};
const item=(provider,tag)=>({request_id:'phase6a-fixture-job-'+tag,prompt:'fixture only - no generation',...(provider==='gemini'?{model:'gemini-nano-banana-3',resolution:'4K',aspect_ratio:'1:1',approved_reservation_usd:.25}:provider==='openai'?{model:'gpt-image-2.6-flare',size:'3840x2160',quality:'high',complexity:'low',approved_reservation_usd:1}:{resolution:'2k',aspect_ratio:'21:9',approved_flow_local_tickets:1})});
const envelope=p=>dispatchEnvelope({provider:p,request_id:'phase6a-test-api-001',reservation:p==='openai'?1000:250,params:p==='openai'?{model:'gpt-image-2.6-flare',prompt:'new text-only prompt',size:'3840x2160',quality:'high',complexity:'low',background:'opaque',output_format:'png',n:1}:{model:'gemini-nano-banana-3',prompt:'new text-only prompt',resolution:'4K',aspect_ratio:'1:1'}});
const pin=p=>({version:1,provider:p,ipv4:'8.8.8.8',created_ms:Date.now()});
const key='synthetic-fixture-not-a-real-key';
async function setup(){
 const root=await mkdtemp(join(tmpdir(),'felic-phase6a-'));
 const handoff=join(root,'handoff'),attempt=join(root,'attempt');await mkdir(handoff,{mode:0o700});await mkdir(attempt,{mode:0o700});
 let fault=null;const calls=[];
 const transport={async dispatch(e){
  calls.push(e.request_id);
  const path=join(handoff,e.provider,e.request_id),claim=join(attempt,e.provider,e.request_id);await mkdir(path,{recursive:true,mode:0o700});await mkdir(claim,{recursive:true,mode:0o700});
  if(fault==='unknown')throw Error('fixture outcome uncertain');
  let reply;
  if(e.provider==='flow'){
   const r=await createFlowFixture().generate(e.params,e.request_id);
   reply=handoffMetadata(e,r,flowMeter(),{simulated:true});
   await writeFile(join(path,r.asset.file),r.bytes,{flag:'wx',mode:0o600});
  }else reply=await runApiHandoffFixture({value:e,outputDir:path,attemptDir:claim,dispatch:x=>createNativeFixture(x.provider).generate(x.params)});
  if(fault==='forged')reply={...reply,request_id:'another-job-id'};
  return reply;
 }};
 const opts={dataRoot:join(root,'data'),outputRoot:join(root,'out'),hostOutputRoot:join(root,'out'),referencesRoot:join(root,'unused'),projects:{demo:'demo'},policy,totalPolicy,mode:'phase6a-integration-test',paidEnabled:false,networkEnabled:false,transport,handoffRoot:handoff};
 return {root,opts,calls,fault:v=>{fault=v;},close:()=>rm(root,{recursive:true,force:true})};
}
test('dynamic prompt stays on the exact accepted pinned TLS endpoint, no upload/URL or resize knobs',()=>{
 for(const p of ['gemini','openai']){
  const e=envelope(p),r=buildGuardedJobRequest(e,pin(p),key,new AbortController().signal);
  const body=JSON.parse(r.body);
  assert.equal(r.options.hostname,'8.8.8.8');assert.equal(r.options.rejectUnauthorized,true);assert.equal(r.options.agent,false);assert.equal(r.options.method,'POST');assert.equal(r.options.port,443);
  assert.equal(r.options.headers['Content-Length'],String(r.body.length));
  assert.ok(!r.body.toString().includes(key));
  if(p==='gemini'){assert.equal(body.contents[0].parts[0].text,e.params.prompt);assert.equal(body.generationConfig.imageConfig.imageSize,'4K');}
  else{assert.equal(body.prompt,e.params.prompt);assert.equal(body.n,1);assert.equal(body.size,'3840x2160');}
  for(const change of [{url:'https://example.invalid'},{reference_ids:['fixture']},{resolution:'8K'},{prompt:''}])assert.throws(()=>buildGuardedJobRequest({...e,params:{...e.params,...change}},pin(p),key,new AbortController().signal));
  assert.throws(()=>buildGuardedJobRequest(e,{...pin(p),ipv4:'127.0.0.1'},key,new AbortController().signal));
 }
});
test('compile-time live release lock cannot be changed through config, API or environment',async()=>{
 assert.equal(LIVE_RELEASED,false);await assert.rejects(executeLiveApiJob(envelope('openai')),/locked/);
 const s=await setup();try{
 const {transport,handoffRoot,...opts}=s.opts;
 const q=await createCandidateQueue({...opts,provider:'flow',mode:'phase6a-locked'});
 try{assert.equal((await q.call('status')).live_transport_released,false);assert.equal(await q.runNext(),false);
 const quote=await q.call('estimate_cost',{project_id:'demo',item:item('flow','locked')});
 await assert.rejects(q.call('generate_image',{quote_id:quote.quote_id,batch_request_id:'phase6a-locked-batch',confirmed:true}),/locked/);
 }finally{await q.close();}
 await assert.rejects(createCandidateQueue({...opts,provider:'flow',mode:'phase6a-locked',transport,handoffRoot}));
 await assert.rejects(createCandidateQueue({...s.opts,provider:'openai',paidEnabled:true}));
 }finally{await s.close();}
});
test('shared candidate queue dispatches three fixture jobs through metadata-only handoffs and full native decode',async()=>{
 const s=await setup(),q=[];try{
 for(const provider of ['gemini','openai','flow']){
  const a=await createCandidateQueue({...s.opts,provider});q.push(a);
  const bid='phase6a-test-batch-'+provider,quote=await a.call('estimate_cost',{project_id:'demo',item:item(provider,provider)});
  await a.call('generate_image',{quote_id:quote.quote_id,batch_request_id:bid,confirmed:true});
 }
 await Promise.all(q.map(a=>a.runNext()));
 for(const [i,p] of ['gemini','openai','flow'].entries()){
  const d=await q[i].call('get_job_status',{request_id:item(p,p).request_id});
  assert.equal(d.status,'response_saved');assert.equal(d.provider_native_generation_verified,false);assert.equal(d.full_decode_verified,true);
  assert.ok((await readFile(d.assets[0].host_path)).length>1000);
  assert.equal(d.actual_cost_usd,null);
 }
 assert.equal((await q[0].call('status')).combined_dispatched_today.flow_local_tickets,1);
 assert.equal((await q[1].call('status')).combined_dispatched_today.milli_usd,1250);
 assert.equal(s.calls.length,3);
 await Promise.all(q.map(a=>a.runNext()));assert.equal(s.calls.length,3);
 }finally{await Promise.all(q.map(a=>a.close()));await s.close();}
});
test('forged handoff identity or uncertain dispatch consumes claim and never replays',async()=>{
 for(const fault of ['forged','unknown']){
 const s=await setup();let q;try{
 s.fault(fault);q=await createCandidateQueue({...s.opts,provider:'gemini'});
 const it=item('gemini',fault),quote=await q.call('estimate_cost',{project_id:'demo',item:it});
 await q.call('generate_image',{quote_id:quote.quote_id,batch_request_id:'phase6a-fault-'+fault,confirmed:true});
 await q.runNext();assert.equal((await q.call('get_job_status',{request_id:it.request_id})).status,'outcome_unknown');
 assert.equal(await q.runNext(),false);assert.equal(s.calls.length,1);
 }finally{await q?.close();await s.close();}
 }
});
test('handoff reader refuses symlink and forged checksum; ignores untrusted cost',async()=>{
 const s=await setup();try{
 const e=envelope('gemini'),reply=await s.opts.transport.dispatch(e);
 const r=readHandoff(s.opts.handoffRoot,e,{...reply,meter:{...reply.meter,actual_cost_usd:0,estimated_usage_cost_usd:999}},{simulated:true});
 assert.equal(r.meter.actual_cost_usd,null);assert.notEqual(r.meter.estimated_usage_cost_usd,999);
 assert.throws(()=>readHandoff(s.opts.handoffRoot,e,{...reply,asset:{...reply.asset,sha256:'0'.repeat(64)}},{simulated:true}));
 const file=join(s.opts.handoffRoot,e.provider,e.request_id,reply.asset.file);await rm(file);await symlink('/etc/passwd',file);
 assert.throws(()=>readHandoff(s.opts.handoffRoot,e,reply,{simulated:true}));
 }finally{await s.close();}
});
