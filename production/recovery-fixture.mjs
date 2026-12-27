// Deterministic interruption fixture. Execute only as one-off staging worker while
// its normal worker is stopped, holding the same flock. No provider network.
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {createStagingQueue} from './queue.mjs';
import {day,now,requireIt} from './catalog.mjs';
const env=process.env;
requireIt(env.ROLE==='worker'&&env.FELIC_PHASE5B_RECOVERY_SEED==='authorized-fixture-only'&&env.FELIC_MODE==='production-staging'&&env.FELIC_PAID_ENABLED==='false'&&env.FELIC_LIVE_NETWORK==='false','recovery fixture offline gate');
requireIt(!env.OPENAI_API_KEY&&!env.GEMINI_API_KEY&&!env.GOOGLE_API_KEY,'real provider keys forbidden');
const projects=JSON.parse(readFileSync(env.FELIC_PHASE5A_REGISTRY_FILE,'utf8')),policy=JSON.parse(readFileSync(env.FELIC_PHASE5A_POLICY_FILE,'utf8'));
requireIt(JSON.stringify(projects)==='{"demo":"demo"}','recovery fixture requires dedicated demo registry');
const results=[];
for(const provider of ['gemini','openai']){
 const q=await createStagingQueue({provider,mode:'production-staging',paidEnabled:false,networkEnabled:false,recover:false,projects,policy,dataRoot:env.FELIC_DATA_ROOT||'/data',outputRoot:env.FELIC_OUTPUT_ROOT||'/outputs',hostOutputRoot:env.FELIC_HOST_OUTPUT_ROOT,referencesRoot:env.FELIC_REFERENCES_ROOT||'/references'});
 try{
   requireIt(q.DB.db.prepare("SELECT count(*) n FROM p5_jobs WHERE status IN ('queued','running')").get().n===0,'unexpected outstanding staging jobs; do not seed');
   const ref=(await q.call('stage_nas_references',{project_id:'demo',paths:['fixture.png']})).references[0];
   const prefix='phase5b1-recovery-'+randomUUID().replace(/-/g,''),batch=prefix+'-batch',claimed=prefix+'-claimed',queued=prefix+'-queued';
   const item=id=>({request_id:id,prompt:'Synthetic interruption/recovery fixture only',approved_reservation_usd:0.025,reference_ids:[ref.reference_id],...(provider==='gemini'?{resolution:'4K',aspect_ratio:'21:9'}:{model:'gpt-image-2.6-flare',size:'3840x2160',quality:'max'})});
   const quote=await q.call('estimate_batch_cost',{project_id:'demo',items:[item(claimed),item(queued)]});
   const admitted=await q.call('generate_batch',{quote_id:quote.quote_id,batch_request_id:batch,confirmed:true});
   requireIt(admitted.counts.queued===2&&q.fixture.calls.length===0,'unexpected fixture dispatch');
   // Deliberately simulate one already-claimed job; no actual provider dispatch
   // and no image output for this job. Startup must mark it outcome_unknown.
   const r=q.DB.db.prepare("UPDATE p5_jobs SET status='running',dispatch_day=?,started=? WHERE id=? AND batch_id=? AND status='queued'").run(day(),now(),claimed,batch);
   requireIt(r.changes===1,'unable to seed exactly one interrupted job');
   requireIt(q.fixture.calls.length===0,'unexpected fixture wire call');
   results.push({provider,batch_request_id:batch,claimed_request_id:claimed,queued_request_id:queued,simulated_claim:true,paid_enabled:false});
 }finally{await q.close();}
}
console.log(JSON.stringify({kind:'phase5b1-recovery-fixture',providers:results,paid_enabled:false,provider_calls:0}));
