import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile,chmod,writeFile,readdir,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createNativePreviewQueue} from '../queue.mjs';
import {generationEnvelope,usageEstimate} from '../native-contract.mjs';
import {syntheticPNG} from '../fixture.mjs';
import {ensurePrivateDir} from '../native-storage.mjs';
const policy=JSON.parse(await readFile(new URL('../../phase5a.policy.example.json',import.meta.url),'utf8'));
const item=(p,id,extra={})=>({request_id:'native-preview-job-'+id,prompt:'an original synthetic test',approved_reservation_usd:p==='gemini'?.25:1,...(p==='gemini'?{resolution:'4K',aspect_ratio:'1:1'}:{model:'gpt-image-2.6-flare',size:'3840x2160',quality:'high',complexity:'low'}),...extra});
const quote=(q,items)=>q.call('estimate_batch_cost',{project_id:'demo',items});
const submit=(q,v,id)=>q.call('generate_batch',{quote_id:v.quote_id,batch_request_id:'native-preview-batch-'+id,confirmed:true});
const status=(q,id)=>q.call('get_job_status',{request_id:'native-preview-job-'+id});
async function setup({milli=2500,jobs=6}={}){
 const dir=await mkdtemp(join(tmpdir(),'felic-native-preview-'));
 let day='2026-12-28';
 const options={dataRoot:join(dir,'data'),outputRoot:join(dir,'out'),hostOutputRoot:join(dir,'out'),referencesRoot:join(dir,'unused'),projects:{demo:'demo'},policy:structuredClone(policy),totalPolicy:{approved_for_live:false,daily_max_jobs:jobs,daily_max_reservation_milli:milli},mode:'native-contract-preview',paidEnabled:false,networkEnabled:false,clock:{day:()=>day,now:()=>Math.floor(Date.now()/1000)}};
 const g=await createNativePreviewQueue({...options,provider:'gemini'}),o=await createNativePreviewQueue({...options,provider:'openai'});
 return {g,o,options,dir,setDay:d=>day=d,close:async()=>{await g.close();await o.close();await rm(dir,{recursive:true,force:true});}};
}
test('exact generation envelopes, no additional route or field, measured public estimate conditional',()=>{
 const g={model:'gemini-nano-banana-3',prompt:'x',resolution:'4K',aspect_ratio:'1:1'},o={model:'gpt-image-2.6-flare',prompt:'y',size:'3840x2160',quality:'high',complexity:'low',background:'opaque',output_format:'png',n:1};
 assert.equal(generationEnvelope('gemini',g).path,'/v1beta/models/gemini-nano-banana-3:generateContent');
 assert.deepEqual(generationEnvelope('gemini',g).body,{contents:[{parts:[{text:'x'}]}],generationConfig:{responseModalities:['IMAGE'],imageConfig:{aspectRatio:'1:1',imageSize:'4K'}}});
 assert.equal(generationEnvelope('openai',o).path,'/v1/images/generations');
 assert.deepEqual(generationEnvelope('openai',o).body,o);
 for(const params of [{...o,quality:'max'},{...o,model:'gpt-image-2.6-sunburst'},{...o,n:2},{...o,url:'https://example.invalid'}])assert.throws(()=>generationEnvelope('openai',params));
 assert.throws(()=>generationEnvelope('gemini',{...g,aspect_ratio:'21:9'}));
 const a=usageEstimate('gemini',{usageMetadata:{promptTokenCount:31,candidatesTokenCount:3780,thoughtsTokenCount:755,totalTokenCount:4566}});
 const b=usageEstimate('openai',{usage:{input_tokens:36,output_tokens:3337,total_tokens:3373,input_tokens_details:{text_tokens:36,image_tokens:0}}});
 assert.equal(a.estimated_usage_cost_usd,.119109);assert.equal(b.estimated_usage_cost_usd,.10029);
 assert.equal(a.actual_cost_usd,null);assert.equal(b.billing_status,'unreconciled');
 assert.equal(usageEstimate('gemini',{usageMetadata:{promptTokenCount:31,candidatesTokenCount:3780,totalTokenCount:3811}}).estimated_usage_cost_usd,null);
 assert.equal(usageEstimate('openai',{usage:{input_tokens:36,output_tokens:3337,total_tokens:0,input_tokens_details:{text_tokens:36,image_tokens:0}}}).estimated_usage_cost_usd,null);
});
test('both providers save exclusive native-size synthetic originals, full decode, metadata only, reservations remain',async()=>{
 const s=await setup({milli:1250,jobs:2});try{
 for(const [p,q] of [['gemini',s.g],['openai',s.o]])await submit(q,await quote(q,[item(p,p)]),p);
 await Promise.all([s.g.runNext(),s.o.runNext()]);
 for(const [p,q,w,h] of [['gemini',s.g,4096,4096],['openai',s.o,3840,2160]]){
   const v=await status(q,p);
   assert.equal(v.status,'response_saved');assert.equal(v.simulated,true);assert.equal(v.paid_enabled,false);
   assert.equal(v.native_output_verified,true);assert.equal(v.provider_native_generation_verified,false);assert.equal(v.full_decode_verified,true);
   assert.equal(v.assets[0].width,w);assert.equal(v.assets[0].height,h);
   assert.deepEqual(await readFile(v.assets[0].host_path),syntheticPNG(w,h));
   assert.ok(!JSON.stringify(v).includes('base64'));assert.equal(v.actual_cost_usd,null);
   assert.equal(v.usage_reservation_check,'within_local_reservation');assert.equal(q.fixture.calls.length,1);
   assert.equal(await q.runNext(),false);
 }
 assert.equal((await s.g.call('status')).combined_dispatched_today.m,1250);
 await assert.rejects(submit(s.g,await quote(s.g,[item('gemini','over')]),'over'),/admission limit/);
 }finally{await s.close();}
});
test('low reserve, refs, edit, unaccepted model and size, paid/egress switches rejected',async()=>{
 const s=await setup();try{
 for(const extra of [{approved_reservation_usd:.005},{reference_ids:['reference-fixture-01']},{previous_request_id:'previous-fixture-01'},{aspect_ratio:'21:9'},{resolution:'2K'}])await assert.rejects(quote(s.g,[item('gemini','reject',extra)]));
 await assert.rejects(quote(s.o,[item('openai','reject',{quality:'max'})]));
 await assert.rejects(s.g.call('stage_nas_references',{}));
 await assert.rejects(createNativePreviewQueue({...s.options,provider:'gemini',paidEnabled:true}));
 await assert.rejects(createNativePreviewQueue({...s.options,provider:'gemini',networkEnabled:true}));
 assert.equal(s.g.fixture.calls.length,0);
 }finally{await s.close();}
});
test('wrong native size, multiple images, corrupt native header and transport interruption cannot succeed or retry',async()=>{
 const s=await setup();try{
 for(const kind of ['dimensions','multiple','decode','transport']){
   await submit(s.g,await quote(s.g,[item('gemini',kind)]),kind);
   s.g.fixture.failNext(kind);await s.g.runNext();
   assert.equal((await status(s.g,kind)).status,'outcome_unknown');
   assert.equal(await s.g.runNext(),false);
 }
 assert.equal(s.g.fixture.calls.length,4);
 assert.equal((await s.g.call('status')).combined_dispatched_today.m,1000);
 }finally{await s.close();}
});
test('missing usage remains unknown, not zero and never billed or refunded',async()=>{
 const s=await setup();try{
 await submit(s.g,await quote(s.g,[item('gemini','usage')]),'usage');
 s.g.fixture.failNext('usage');await s.g.runNext();
 const v=await status(s.g,'usage');assert.equal(v.status,'response_saved');assert.equal(v.actual_cost_usd,null);assert.equal(v.estimated_usage_cost_usd,null);assert.equal(v.usage_reservation_check,'unknown');
 assert.equal((await s.g.call('status')).combined_dispatched_today.m,250);
 }finally{await s.close();}
});
test('preexisting output folder blocks before dispatch; altered saved original is never silently trusted',async()=>{
 const s=await setup();try{
 const q=await quote(s.g,[item('gemini','exists')]);await submit(s.g,q,'exists');
 const path=join(s.options.outputRoot,'demo','gemini','native-preview-batch-exists','native-preview-job-exists');
 await mkdir(path,{recursive:true,mode:0o700});await writeFile(join(path,'sentinel'),'do not replace');
 await s.g.runNext();assert.equal((await status(s.g,'exists')).status,'dispatch_blocked');assert.equal(s.g.fixture.calls.length,0);assert.equal(await readFile(join(path,'sentinel'),'utf8'),'do not replace');
 await submit(s.g,await quote(s.g,[item('gemini','tamper')]),'tamper');await s.g.runNext();
 const v=await status(s.g,'tamper');await writeFile(v.assets[0].host_path,'altered');
 await assert.rejects(status(s.g,'tamper'),/checksum mismatch/);
 }finally{await s.close();}
});
test('combined transaction prevents simultaneous oversubscription across providers',async()=>{
 const s=await setup({milli:1100,jobs:4});try{
 const g=await quote(s.g,[item('gemini','race')]),o=await quote(s.o,[item('openai','race-o')]);
 const result=await Promise.allSettled([submit(s.g,g,'race-g'),submit(s.o,o,'race-o')]);
 assert.equal(result.filter(r=>r.status==='fulfilled').length,1);
 assert.ok((await s.g.call('status')).combined_admitted_today.m<=1100);
 }finally{await s.close();}
});
test('SGID correction only newly-created private child; existing shared mode rejected without change',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'felic-native-sgid-'));try{
 await chmod(dir,0o2770);
 const child=ensurePrivateDir(join(dir,'child'));assert.equal((await stat(child)).mode&0o7777,0o700);assert.equal((await stat(dir)).mode&0o7777,0o2770);
 const other=join(dir,'other');await mkdir(other,{mode:0o770});const before=(await stat(other)).mode;
 assert.throws(()=>ensurePrivateDir(other));assert.equal((await stat(other)).mode,before);
 }finally{await rm(dir,{recursive:true,force:true});}
});
