import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {createStagingApp} from '../mcp.mjs';
import {createStagingQueue} from '../queue.mjs';
import {createLiveHttpsDispatch,assertEndpoint,boundedResponse,makeProviderWire} from '../wire.mjs';
import {fixtureDispatch} from '../fixture-wire.mjs';
import {MOCK_PNG} from '../../runtime/mock-provider.mjs';
const policy=JSON.parse(await readFile(new URL('../../phase5a.policy.example.json',import.meta.url),'utf8'));
const hash=createHash('sha256').update(MOCK_PNG).digest('hex');
const copy=x=>structuredClone(x);
async function setup(provider,extra={}){
 const dir=await mkdtemp(join(tmpdir(),'felic-phase5a-')),root=join(dir,'refs'),output=join(dir,'out');
 await mkdir(join(root,'demo'),{recursive:true});await mkdir(join(root,'other'));await writeFile(join(root,'demo','a.png'),MOCK_PNG);await writeFile(join(root,'other','b.png'),MOCK_PNG);
 await symlink(join(root,'other','b.png'),join(root,'demo','escape.png'));await symlink(join(root,'other'),join(root,'demo','linkdir'));
 const options={provider,origin:provider==='gemini'?'http://127.0.0.1:18881':'http://127.0.0.1:18882',signingSecret:'s'.repeat(40),ownerCode:'o'.repeat(40),dataRoot:join(dir,'data'),outputRoot:output,hostOutputRoot:output,referencesRoot:root,projects:{demo:'demo',other:'other'},policy:copy(policy),mode:'production-staging',paidEnabled:false,networkEnabled:false,...extra};
 const app=await createStagingApp(options);return {app,options,dir,root,output,cleanup:async()=>{await app.close();await rm(dir,{recursive:true,force:true})}};
}
const item=(provider,index,extra={})=>({request_id:'phase5a-job-'+String(index).padStart(5,'0'),prompt:'Synthetic offline sphere fixture',approved_reservation_usd:.25,...(provider==='gemini'?{resolution:'4K',aspect_ratio:'21:9'}:{model:'gpt-image-2.6-flare',size:'3840x2160',quality:'max'}),...extra});
async function quote(app,items,project='demo'){return app.call('estimate_batch_cost',{project_id:project,items});}
async function submit(app,q,id='phase5a-batch-001',name='generate_batch',confirmed=true){return app.call(name,{quote_id:q.quote_id,batch_request_id:id,confirmed});}
async function stage(app,project='demo',path='a.png'){return (await app.call('stage_nas_references',{project_id:project,paths:[path]})).references[0];}
async function oauth(app,options){
 const origin=options.origin,verifier='v'.repeat(50),challenge=createHash('sha256').update(verifier).digest('base64url'),redirect='http://127.0.0.1:9876/callback';
 assert.equal((await app.fetch(new Request(origin+'/mcp',{method:'POST',body:'{}'}))).status,401);
 const form={redirect_uri:redirect,client_id:'felic-chatgpt',response_type:'code',code_challenge_method:'S256',code_challenge:challenge,state:'phase5a-test',owner:options.ownerCode};
 const r=await app.fetch(new Request(origin+'/authorize',{method:'POST',headers:{Origin:origin},body:new URLSearchParams(form)}));
 assert.equal(r.status,303);const dest=new URL(r.headers.get('location'));assert.equal(dest.searchParams.get('state'),'phase5a-test');
 const tokenRequest=()=>new Request(origin+'/token',{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:'felic-chatgpt',redirect_uri:redirect,code:dest.searchParams.get('code'),code_verifier:verifier})});
 const t=await app.fetch(tokenRequest());assert.equal(t.status,200);const token=(await t.json()).access_token;assert.equal((await app.fetch(tokenRequest())).status,400);
 return async(method,params)=>{const r=await app.fetch(new Request(origin+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}));assert.equal(r.status,200);return (await r.json()).result;};
}
for(const provider of ['gemini','openai'])test(provider+': OAuth/MCP, offline lock, NAS snapshots, immutable quote, wire request, original bytes and contact sheet',async()=>{
 const s=await setup(provider);try{
  const {app,options}=s,rpc=await oauth(app,options);
  const tools=(await rpc('tools/list',{})).tools;assert.equal(tools.length,16);assert.equal(new Set(tools.map(t=>t.name)).size,16);
  const result=await rpc('tools/call',{name:'status',arguments:{}});const status=JSON.parse(result.content[0].text);assert.equal(status.paid_enabled,false);assert.equal(status.production_network_enabled,false);assert.equal(status.api_key_configured,false);
  assert.equal((await app.fetch(new Request(options.origin+'/source/not-a-real-file'))).status,404);
  assert.deepEqual((await app.call('list_project_assets',{project_id:'demo'})).entries,[{name:'a.png',type:'image'}]);
  for(const path of ['../other/b.png','escape.png','linkdir/b.png','/etc/passwd'])await assert.rejects(stage(app,'demo',path));
  const ref=await stage(app);assert.equal(ref.sha256,hash);assert.equal(ref.cache_hit,false);const cached=await stage(app);assert.equal(cached.cache_hit,true);assert.equal(cached.reference_id,ref.reference_id);
  await assert.rejects(quote(app,[item(provider,1,{reference_ids:[ref.reference_id]})],'other'),/another project/);
  const q=await quote(app,[item(provider,1,{reference_ids:[ref.reference_id]}),item(provider,2,{reference_ids:[ref.reference_id]})]);assert.equal(q.estimated_actual_cost_usd,null);assert.equal(q.reservation_usd,.5);assert.equal(app.fixture.calls.length,0);
  await assert.rejects(submit(app,q,'phase5a-batch-001','generate_batch',false),/confirmation/);
  const initial=await submit(app,q);assert.equal(initial.counts.queued,2);assert.equal((await submit(app,q)).counts.queued,2);assert.equal(app.fixture.calls.length,0);
  await Promise.all([app.runNext(),app.runNext()]);await app.runNext();
  const result2=await app.call('get_batch_manifest',{batch_request_id:'phase5a-batch-001'});assert.equal(result2.counts.response_saved,2);assert.equal(result2.jobs.every(j=>j.contains_image===true&&j.native_output_verified===false),true);
  for(const j of result2.jobs){assert.deepEqual(await readFile(j.assets[0].host_path),MOCK_PNG);assert.equal(j.assets[0].sha256,hash);assert.equal(j.assets[0].width,2);assert.equal(j.assets[0].actual_cost_usd,undefined);}
  assert.equal(JSON.parse(await readFile(result2.manifest_path,'utf8')).total,2);const sheet=await app.call('create_contact_sheet',{batch_request_id:'phase5a-batch-001'});assert.equal(sheet.assets_included,2);assert.ok((await readFile(sheet.preview_path)).length>100);
  if(provider==='openai'){assert.equal(app.fixture.calls.filter(x=>x.operation==='edit').length,2);assert.ok(app.fixture.calls.every(x=>x.images===1));}
  else{assert.equal(app.fixture.calls.filter(x=>x.operation==='upload_finish').length,1);assert.equal(app.fixture.calls.filter(x=>x.operation==='generate').length,2);}
  const prev=await app.call('estimate_cost',{project_id:'demo',item:item(provider,3,{previous_request_id:item(provider,1).request_id})});
  await assert.rejects(submit(app,prev,'phase5a-prev-001','generate_image'),/incompatible/);
  await submit(app,prev,'phase5a-prev-001','edit_previous_image');await app.runNext();
  assert.equal((await app.call('get_job_status',{request_id:item(provider,3).request_id})).status,'response_saved');
 }finally{await s.cleanup();}
});
for(const provider of ['gemini','openai'])test(provider+': admission collision rollback, cancel queued, ambiguous outcomes never replay',async()=>{
 const s=await setup(provider);try{const {app}=s;
  const q1=await quote(app,[item(provider,2)]),q2=await quote(app,[item(provider,1),item(provider,2)]);
  await submit(app,q1,'phase5a-batch-002');await assert.rejects(submit(app,q2,'phase5a-batch-003'),/collision/);
  assert.equal(app.DB.db.prepare('SELECT count(*) n FROM p5_jobs').get().n,1);
  app.fixture.failNext('throw');await app.runNext();const broken=await app.call('get_job_status',{request_id:item(provider,2).request_id});assert.equal(broken.status,'outcome_unknown');
  assert.equal(await app.runNext(),false);
  const q3=await quote(app,[item(provider,1),item(provider,3)]);await submit(app,q3,'phase5a-batch-004');
  const cancelled=await app.call('cancel_batch',{batch_request_id:'phase5a-batch-004'});assert.equal(cancelled.counts.cancelled,2);assert.equal(await app.runNext(),false);
  assert.equal(app.fixture.calls.filter(x=>x.operation==='generate').length,1);
 }finally{await s.cleanup();}
});
test('daily dispatch limit independent of admission day and cancelled reservations counted',async()=>{
 const p=copy(policy);p.providers.gemini.daily_max_jobs=2;p.providers.gemini.max_batch_jobs=2;p.providers.gemini.daily_max_reservation_usd=.5;p.providers.gemini.max_job_reservation_usd=.5;
 let d='2026-12-27';const clock={day:()=>d,now:()=>Math.floor(Date.now()/1000)};
 const s=await setup('gemini',{policy:p,clock});try{const {app}=s;
  await submit(app,await quote(app,[item('gemini',1),item('gemini',2)]),'phase5a-day-001');
  await assert.rejects(submit(app,await quote(app,[item('gemini',3)]),'phase5a-day-002'),/admission limit/);
  d='2026-12-28';await submit(app,await quote(app,[item('gemini',3),item('gemini',4)]),'phase5a-day-003');
  for(let i=0;i<4;i++)await app.runNext();
  assert.equal((await app.call('get_batch_status',{batch_request_id:'phase5a-day-001'})).counts.response_saved,2);
  assert.equal((await app.call('get_batch_status',{batch_request_id:'phase5a-day-003'})).counts.dispatch_blocked,2);
  assert.equal(app.fixture.calls.filter(x=>x.operation==='generate').length,2);
 }finally{await s.cleanup();}
});
test('offline gate, unauthorized live policy, disallowed model/size and wire endpoint/redirect/response caps',async()=>{
 assert.throws(()=>createLiveHttpsDispatch(),/locked/);
 assert.throws(()=>assertEndpoint('openai','https://evil.invalid/v1/images/generations','POST','generate'));
 assert.throws(()=>assertEndpoint('gemini','https://generativelanguage.googleapis.com.evil.invalid/upload/v1beta/files?upload_id=x','POST','upload_finish'));
 assert.throws(()=>assertEndpoint('gemini','https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=x&evil=y','POST','upload_finish'));
 await assert.rejects(boundedResponse(new Response('abc',{headers:{'content-length':'3'}}),2),/size limit/);
 const s=await setup('openai');try{
   await assert.rejects(createStagingQueue({...s.options,paidEnabled:true}),/offline staging/);
   await assert.rejects(createStagingQueue({...s.options,networkEnabled:true}),/offline staging/);
   await assert.rejects(createStagingQueue({...s.options,policy:{...policy,approved_for_live:true}}),/unapproved/);
   await assert.rejects(quote(s.app,[item('openai',1,{size:'4096x4096'})]),/invalid OpenAI/);
   await assert.rejects(quote(s.app,[item('openai',1,{approved_reservation_usd:.0001})]),/increments/);
   const f=fixtureDispatch(),wire=makeProviderWire({provider:'openai',dispatch:f.dispatch,apiKey:'offline-test'});
   f.failNext('redirect');await assert.rejects(wire.generate({model:'gpt-image-2.6-flare',prompt:'fixture',size:'3840x2160',quality:'max',complexity:'high',background:'opaque',output_format:'png',n:1}),/redirect refused/);
   const q=await quote(s.app,[item('openai',1)]);await submit(s.app,q);
   s.app.fixture.failNext('empty');await s.app.runNext();const j=await s.app.call('get_job_status',{request_id:item('openai',1).request_id});assert.equal(j.status,'no_image');assert.equal(j.contains_image,false);
 }finally{await s.cleanup();}
});
test('recovery records previously claimed job as unknown, resumes only queued work',async()=>{
 const s=await setup('gemini');let app=s.app;try{
  await submit(app,await quote(app,[item('gemini',1),item('gemini',2)]));
  app.DB.db.prepare("UPDATE p5_jobs SET status='running',dispatch_day='2026-12-27' WHERE id=?").run(item('gemini',1).request_id);
  await app.close();app=await createStagingApp(s.options);
  assert.equal((await app.call('get_job_status',{request_id:item('gemini',1).request_id})).status,'outcome_unknown');
  await app.runNext();assert.equal((await app.call('get_job_status',{request_id:item('gemini',2).request_id})).status,'response_saved');
  assert.equal(app.fixture.calls.filter(x=>x.operation==='generate').length,1);
 }finally{await app.close();await rm(s.dir,{recursive:true,force:true});}
});
test('Gemini upload capability URL blocked before bytes leave application fixture',async()=>{
 const calls=[],wire=makeProviderWire({provider:'gemini',apiKey:'offline-test',dispatch:async(url,init)=>{calls.push({url,method:init.method});return new Response('',{headers:{'x-goog-upload-url':'https://evil.invalid/upload/v1beta/files?upload_id=attack'}});}});
 await assert.rejects(wire.generate({model:'gemini-nano-banana-3',prompt:'test',resolution:'4K',aspect_ratio:'21:9'},[{bytes:MOCK_PNG,mime:'image/png',sha256:hash}]),/endpoint refused/);
 assert.equal(calls.length,1);
});
test('provider 429 and malformed image output are terminal and never replayed',async()=>{
 const s=await setup('openai');try{
   const {app}=s;await submit(app,await quote(app,[item('openai',1),item('openai',2)]));
   app.fixture.failNext('429');await app.runNext();
   app.fixture.failNext('bad');await app.runNext();
   assert.equal((await app.call('get_job_status',{request_id:item('openai',1).request_id})).status,'upstream_error');
   assert.equal((await app.call('get_job_status',{request_id:item('openai',2).request_id})).status,'outcome_unknown');
   assert.equal(await app.runNext(),false);assert.equal(app.fixture.calls.length,2);
 }finally{await s.cleanup();}
});
test('staged snapshot mutation is blocked at dispatch without provider traffic',async()=>{
 const s=await setup('gemini');try{
  const r=await stage(s.app),q=await quote(s.app,[item('gemini',1,{reference_ids:[r.reference_id]})]);await submit(s.app,q);
  await writeFile(join(s.options.dataRoot,'gemini','refs',r.sha256),Buffer.from('tampered'));
  await s.app.runNext();const j=await s.app.call('get_job_status',{request_id:item('gemini',1).request_id});assert.equal(j.status,'reference_blocked');assert.equal(s.app.fixture.calls.length,0);
 }finally{await s.cleanup();}
});
test('quote bound to policy fingerprint; changed policy stops submission and dispatch',async()=>{
 const s=await setup('openai');let app=s.app;try{
   const q=await quote(app,[item('openai',1)]),q2=await quote(app,[item('openai',2)]);
   await submit(app,q,'phase5a-policy-001');await app.close();
   const p=copy(s.options.policy);p.version='phase5a-fixture-new-policy';app=await createStagingApp({...s.options,policy:p});
   await assert.rejects(submit(app,q2,'phase5a-policy-002'),/policy changed/);
   await app.runNext();assert.equal((await app.call('get_job_status',{request_id:item('openai',1).request_id})).status,'dispatch_blocked');assert.equal(app.fixture.calls.length,0);
 }finally{await app.close();await rm(s.dir,{recursive:true,force:true});}
});
test('OpenAI fixture preserves JPEG/WebP output formats without recompression',async()=>{
 const s=await setup('openai');try{
  await submit(s.app,await quote(s.app,[item('openai',1,{output_format:'jpeg'}),item('openai',2,{output_format:'webp'})]));
  await s.app.runNext();await s.app.runNext();
  const b=await s.app.call('get_batch_manifest',{batch_request_id:'phase5a-batch-001'});
  assert.deepEqual(b.jobs.map(x=>x.assets[0].mime_type),['image/jpeg','image/webp']);
  for(const j of b.jobs){
    const raw=JSON.parse(await readFile(join(s.options.dataRoot,'openai','raw',j.request_id+'.json'),'utf8'));
    assert.deepEqual(await readFile(j.assets[0].host_path),Buffer.from(raw.data[0].b64_json,'base64'));
  }
 }finally{await s.cleanup();}
});
test('Gemini thought images remain only in private raw response, not final NAS output',async()=>{
 const s=await setup('gemini');try{
  await submit(s.app,await quote(s.app,[item('gemini',1)]));
  s.app.fixture.failNext('thought');await s.app.runNext();
  const j=await s.app.call('get_job_status',{request_id:item('gemini',1).request_id});
  assert.equal(j.status,'response_saved');assert.equal(j.assets.length,1);
  assert.deepEqual(await readFile(j.assets[0].host_path),MOCK_PNG);
  const raw=JSON.parse(await readFile(join(s.options.dataRoot,'gemini','raw',j.request_id+'.json'),'utf8'));
  assert.equal(raw.candidates[0].content.parts.length,2);
 }finally{await s.cleanup();}
});
