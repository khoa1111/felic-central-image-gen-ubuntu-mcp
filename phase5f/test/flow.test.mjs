import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile,writeFile,symlink,link,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {createThreeProviderQueue} from '../queue.mjs';
import {flowEnvelope,remoteFlowId,runFlowBridge,readFlowOriginal,validateFlowItem,flowMeter} from '../flow-adapter.mjs';
import {syntheticPNG} from '../../phase5e/fixture.mjs';
const policy=JSON.parse(await readFile(new URL('../../phase5f.policy.example.json',import.meta.url),'utf8'));
const item=(p,id,extra={})=>({request_id:'three-provider-job-'+id,prompt:'fixture prompt',...(p==='flow'?{resolution:'2k',aspect_ratio:'21:9',approved_flow_local_tickets:1}:p==='gemini'?{resolution:'4K',aspect_ratio:'1:1',approved_reservation_usd:.25}:{model:'gpt-image-2.6-flare',size:'3840x2160',quality:'high',complexity:'low',approved_reservation_usd:1}),...extra});
const quote=(q,items)=>q.call('estimate_batch_cost',{project_id:'demo',items});
const submit=(q,v,id)=>q.call('generate_batch',{quote_id:v.quote_id,batch_request_id:'three-provider-batch-'+id,confirmed:true});
const status=(q,id)=>q.call('get_job_status',{request_id:'three-provider-job-'+id});
async function setup({milli=1250,jobs=6,tickets=2}={}){
 const dir=await mkdtemp(join(tmpdir(),'felic-three-provider-'));
 let day='2026-12-28';
 const options={dataRoot:join(dir,'data'),outputRoot:join(dir,'out'),hostOutputRoot:join(dir,'out'),referencesRoot:join(dir,'unused'),projects:{demo:'demo'},policy:structuredClone(policy),totalPolicy:{approved_for_live:false,daily_max_jobs:jobs,daily_max_reservation_milli:milli,daily_max_flow_local_tickets:tickets},mode:'three-provider-preview',paidEnabled:false,networkEnabled:false,clock:{day:()=>day,now:()=>Math.floor(Date.now()/1000)}};
 const g=await createThreeProviderQueue({...options,provider:'gemini'}),o=await createThreeProviderQueue({...options,provider:'openai'}),f=await createThreeProviderQueue({...options,provider:'flow'});
 return {g,o,f,options,dir,setDay:d=>day=d,close:async()=>{await g.close();await o.close();await f.close();await rm(dir,{recursive:true,force:true});}};
}
test('Flow request contract deterministic namespace, explicitly single native scope and no URL/credit guessing',()=>{
 const x=validateFlowItem(item('flow','contract')),q=flowEnvelope(x.id,x.params);
 assert.equal(q.request_id,remoteFlowId(x.id));assert.notEqual(q.request_id,x.id);assert.ok(q.request_id.length<=100);
 assert.deepEqual(q,{request_id:remoteFlowId(x.id),name:'central-native-2k',prompt:'fixture prompt',aspect:'21:9',upscale_4k:false});
 for(const e of [{approved_flow_local_tickets:0},{approved_flow_local_tickets:2},{approved_reservation_usd:0},{resolution:'4k'},{aspect_ratio:'1:1'},{upscale_4k:true},{model:'other'},{reference_ids:['test']},{file:'../x'},{url:'https://example.invalid'}])assert.throws(()=>validateFlowItem(item('flow','bad',e)));
 assert.equal(flowMeter().actual_flow_credits,null);assert.equal(flowMeter().actual_cost_usd,null);
});
test('three providers save originals; Flow tickets remain distinct from USD and combined job count',async()=>{
 const s=await setup({milli:1250,tickets:1,jobs:3});try{
 for(const [p,q] of [['gemini',s.g],['openai',s.o],['flow',s.f]])await submit(q,await quote(q,[item(p,p)]),p);
 const before=await s.f.call('status');assert.equal(before.combined_admitted_today.n,3);assert.equal(before.combined_admitted_today.milli_usd,1250);assert.equal(before.combined_admitted_today.flow_local_tickets,1);
 await Promise.all([s.g.runNext(),s.o.runNext(),s.f.runNext()]);
 for(const [p,q,w,h] of [['gemini',s.g,4096,4096],['openai',s.o,3840,2160],['flow',s.f,3061,1312]]){
   const v=await status(q,p);assert.equal(v.status,'response_saved');assert.equal(v.native_output_verified,true);assert.equal(v.provider_native_generation_verified,false);assert.equal(v.full_decode_verified,true);
   assert.equal(v.assets[0].width,w);assert.equal(v.assets[0].height,h);assert.deepEqual(await readFile(v.assets[0].host_path),syntheticPNG(w,h));assert.equal(v.actual_cost_usd,null);
 }
 const f=await status(s.f,'flow');assert.equal(f.provider_request_id,remoteFlowId(f.request_id));assert.equal(f.reservation_usd,null);assert.equal(f.flow_local_tickets,1);assert.equal(f.actual_flow_credits,null);assert.equal(s.f.fixture.calls.filter(x=>x.tool==='generate_image').length,1);
 assert.equal((await s.o.call('status')).combined_dispatched_today.flow_local_tickets,1);
 await assert.rejects(submit(s.f,await quote(s.f,[item('flow','over')]),'over'),/admission limit/);
 }finally{await s.close();}
});
test('USD exhausted does not consume Flow tickets, Flow exhausted does not consume USD',async()=>{
 const s=await setup({milli:1000,tickets:1,jobs:4});try{
 await submit(s.o,await quote(s.o,[item('openai','usd')]),'usd');
 await submit(s.f,await quote(s.f,[item('flow','ticket')]),'ticket');
 await assert.rejects(submit(s.f,await quote(s.f,[item('flow','ticket2')]),'ticket2'),/admission limit/);
 await assert.rejects(submit(s.g,await quote(s.g,[item('gemini','usd2')]),'usd2'),/admission limit/);
 const a=(await s.f.call('status')).combined_admitted_today;assert.equal(a.n,2);assert.equal(a.milli_usd,1000);assert.equal(a.flow_local_tickets,1);
 }finally{await s.close();}
});
test('global collisions across all three, atomic shared admission, cancellation remains counted',async()=>{
 const s=await setup({milli:1250,tickets:2,jobs:2});try{
 const fq=await quote(s.f,[item('flow','collide')]),gq=await quote(s.g,[item('gemini','collide')]);
 const result=await Promise.allSettled([submit(s.f,fq,'f'),submit(s.g,gq,'g')]);
 assert.equal(result.filter(r=>r.status==='fulfilled').length,1);
 const winner=result[0].status==='fulfilled'?s.f:s.g;const bid=result[0].status==='fulfilled'?'f':'g';
 await winner.call('cancel_batch',{batch_request_id:'three-provider-batch-'+bid});
 await submit(s.o,await quote(s.o,[item('openai','new')]),'o');
 await assert.rejects(submit(s.f,await quote(s.f,[item('flow','newer')]),'newer'),/admission limit/);
 assert.equal((await s.f.call('status')).combined_admitted_today.n,2);
 }finally{await s.close();}
});
test('blocked, ambiguous transport, poll timeout, path/hash/data failures never retry',async()=>{
 const s=await setup({milli:1250,tickets:6,jobs:8});try{
 for(const kind of ['transport','blocked','poll_timeout','path','hash','decode']){
   await submit(s.f,await quote(s.f,[item('flow',kind)]),kind);
   s.f.fixture.failNext(kind);await s.f.runNext();
   const a=await status(s.f,kind);assert.equal(a.status,'outcome_unknown');assert.equal(a.actual_flow_credits,null);assert.equal(a.flow_local_tickets,1);assert.equal(await s.f.runNext(),false);
 }
 assert.equal(s.f.fixture.calls.filter(c=>c.tool==='generate_image').length,6);
 assert.equal((await s.f.call('status')).combined_dispatched_today.flow_local_tickets,6);
 }finally{await s.close();}
});
test('Flow uncertainty from timed out submit never polls or redispatches',async()=>{
 const x=validateFlowItem(item('flow','timeout'));let sends=0,polls=0;
 await assert.rejects(runFlowBridge({id:x.id,params:x.params,client:{generate(){sends++;return new Promise(()=>{});},status(){polls++;},original(){throw Error('unexpected');}},readOriginal(){throw Error('unexpected');},wait:async()=>{},callTimeoutMs:10}),/uncertain/);
 assert.equal(sends,1);assert.equal(polls,0);
});
test('read-only Flow source path confinement: traversal, symlink/hardlink, wrong size rejected',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'felic-flow-ro-test-'));try{
 const rid=remoteFlowId('three-provider-job-source'),p=rid+'/central-native-2k/native_2k/orig.png',b=syntheticPNG(3061,1312),parent=join(dir,rid,'central-native-2k','native_2k');
 await mkdir(parent,{recursive:true});await writeFile(join(dir,p),b);assert.deepEqual(readFlowOriginal(dir,rid,p,b.length),b);
 assert.throws(()=>readFlowOriginal(dir,rid,p,b.length+1));assert.throws(()=>readFlowOriginal(dir,rid,'../orig.png',b.length));assert.throws(()=>readFlowOriginal(dir,rid,rid+'/central-native-2k/native_2k/../orig.png',b.length));
 await symlink('orig.png',join(parent,'link.png'));assert.throws(()=>readFlowOriginal(dir,rid,rid+'/central-native-2k/native_2k/link.png',b.length));
 await link(join(parent,'orig.png'),join(parent,'hard.png'));assert.throws(()=>readFlowOriginal(dir,rid,p,b.length));
 await rm(join(parent,'hard.png'));await rename(parent,parent+'-real');await symlink(parent+'-real',parent);assert.throws(()=>readFlowOriginal(dir,rid,p,b.length));
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('Flow no USD forecast or real credentials/egress in queue; low caps fail closed',async()=>{
 const s=await setup();try{
 assert.equal(s.f.tools.some(t=>t.name==='estimate_published_cost'),false);await assert.rejects(s.f.call('estimate_published_cost',{provider:'flow'}));
 await assert.rejects(createThreeProviderQueue({...s.options,provider:'flow',paidEnabled:true}));
 await assert.rejects(createThreeProviderQueue({...s.options,provider:'flow',networkEnabled:true}));
 await assert.rejects(createThreeProviderQueue({...s.options,provider:'flow',totalPolicy:{...s.options.totalPolicy,daily_max_flow_local_tickets:0}}));
 }finally{await s.close();}
});
