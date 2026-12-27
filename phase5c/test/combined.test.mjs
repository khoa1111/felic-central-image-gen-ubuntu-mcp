import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createCombinedPreviewQueue} from '../combined-queue.mjs';
import {MOCK_PNG} from '../../runtime/mock-provider.mjs';
const policy=JSON.parse(await readFile(new URL('../../phase5a.policy.example.json',import.meta.url),'utf8'));
const item=(provider,index,extra={})=>({request_id:'combined-preview-job-'+index,prompt:'Synthetic offline sphere fixture',approved_reservation_usd:.25,...(provider==='gemini'?{resolution:'4K',aspect_ratio:'21:9'}:{model:'gpt-image-2.6-flare',size:'3840x2160',quality:'max'}),...extra});
const quote=(app,items)=>app.call('estimate_batch_cost',{project_id:'demo',items});
const submit=(app,q,id)=>app.call('generate_batch',{quote_id:q.quote_id,batch_request_id:'combined-preview-batch-'+id,confirmed:true});
const status=(app,id)=>app.call('get_job_status',{request_id:'combined-preview-job-'+id});
async function setup({jobs=3,milli=750}={}){
 const dir=await mkdtemp(join(tmpdir(),'felic-combined-preview-')),refs=join(dir,'refs');
 await mkdir(join(refs,'demo'),{recursive:true});
 let day='2026-12-27';
 const options={dataRoot:join(dir,'data'),outputRoot:join(dir,'out'),hostOutputRoot:join(dir,'out'),referencesRoot:refs,projects:{demo:'demo'},policy:structuredClone(policy),totalPolicy:{approved_for_live:false,daily_max_jobs:jobs,daily_max_reservation_milli:milli},mode:'combined-budget-preview',paidEnabled:false,networkEnabled:false,clock:{day:()=>day,now:()=>Math.floor(Date.now()/1000)}};
 const g=await createCombinedPreviewQueue({...options,provider:'gemini'}),o=await createCombinedPreviewQueue({...options,provider:'openai'});
 return {g,o,options,setDay:x=>day=x,close:async()=>{await g.close();await o.close();await rm(dir,{recursive:true,force:true});}};
}
test('two connections share aggregate atomic batch admission, immutable IDs and no duplicate fixture dispatch',async()=>{
 const s=await setup();try{
 const {g,o}=s;
 const gq=await quote(g,[item('gemini','g1'),item('gemini','g2')]);
 const oq=await quote(o,[item('openai','o1'),item('openai','o2')]);
 const attempts=await Promise.allSettled([submit(g,gq,'g1'),submit(o,oq,'o1')]);
 assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(attempts.filter(x=>x.status==='rejected').length,1);
 const [winner,wq,wid,loser,lp,lid]=attempts[0].status==='fulfilled'?[g,gq,'g1',o,'openai','o3']:[o,oq,'o1',g,'gemini','g3'];
 assert.equal((await submit(winner,wq,wid)).counts.queued,2);
 const lq=await quote(loser,[item(lp,lid)]);
 await submit(loser,lq,'one');
 assert.equal((await g.call('status')).combined_admitted_today.n,3);
 assert.equal((await o.call('status')).combined_admitted_today.m,750);
 await assert.rejects(submit(loser,await quote(loser,[item(lp,'over')]),'over'),/admission limit/);
 await Promise.all([winner.runNext(),loser.runNext()]);
 await winner.runNext();
 assert.equal(await winner.runNext(),false);
 assert.equal(await loser.runNext(),false);
 const v=await status(loser,lid);
 assert.equal(v.status,'response_saved');
 assert.deepEqual(await readFile(v.assets[0].host_path),MOCK_PNG);
 assert.equal((await g.call('status')).combined_dispatched_today.n,3);
 assert.equal((await o.call('status')).paid_enabled,false);
 }finally{await s.close();}
});
test('cross-day dispatch cap includes earlier queued jobs across providers',async()=>{
 const s=await setup({jobs:2,milli:500});try{
 const {g,o}=s;
 await submit(g,await quote(g,[item('gemini','d1'),item('gemini','d2')]),'day1');
 s.setDay('2026-12-28');
 await submit(o,await quote(o,[item('openai','d3'),item('openai','d4')]),'day2');
 await g.runNext();await g.runNext();
 await o.runNext();await o.runNext();
 assert.equal((await status(o,'d3')).status,'dispatch_blocked');
 assert.equal((await status(o,'d4')).status,'dispatch_blocked');
 assert.equal(o.fixture.calls.length,0);
 assert.equal((await o.call('status')).combined_dispatched_today.m,500);
 }finally{await s.close();}
});
test('global request ID collision rolls back entire batch and cancellation keeps reservations',async()=>{
 const s=await setup({jobs:5,milli:1250});try{
 const {g,o}=s;
 const oq=await quote(o,[item('openai','new'),item('openai','same')]);
 await submit(g,await quote(g,[item('gemini','same')]),'same');
 await assert.rejects(submit(o,oq,'conflict'),/collision/);
 assert.equal((await o.call('status')).combined_admitted_today.n,1);
 await assert.rejects(status(o,'new'),/not found/);
 await o.call('cancel_batch',{batch_request_id:'combined-preview-batch-conflict'}).then(()=>assert.fail('unexpected batch'),()=>{});
 await g.call('cancel_batch',{batch_request_id:'combined-preview-batch-same'});
 assert.equal((await o.call('status')).combined_admitted_today.n,1);
 assert.equal(await g.runNext(),false);
 }finally{await s.close();}
});
test('interrupted claim counts toward shared quota, no replay and inconsistent policy refused',async()=>{
 const s=await setup({jobs:3,milli:750});let recovered;try{
 const {g,o,options}=s;
 await submit(g,await quote(g,[item('gemini','unknown')]),'unknown');
 g.DB.db.prepare("UPDATE p5_jobs SET status='running',dispatch_day=? WHERE id=?").run('2026-12-27','combined-preview-job-unknown');
 recovered=await createCombinedPreviewQueue({...options,provider:'gemini'});
 assert.equal((await status(recovered,'unknown')).status,'outcome_unknown');
 assert.equal(await recovered.runNext(),false);
 assert.equal(recovered.fixture.calls.length,0);
 assert.equal((await o.call('status')).combined_dispatched_today.n,1);
 await assert.rejects(createCombinedPreviewQueue({...options,provider:'gemini',totalPolicy:{...options.totalPolicy,daily_max_jobs:4}}),/policy changed/);
 await assert.rejects(createCombinedPreviewQueue({...options,provider:'gemini',paidEnabled:true}),/offline preview/);
 await assert.rejects(createCombinedPreviewQueue({...options,provider:'gemini',networkEnabled:true}),/offline preview/);
 }finally{if(recovered)await recovered.close();await s.close();}
});
