// Phase 5F three-provider offline queue. Fork of accepted Phase 5E, separate ledger.
// Do not point this at either accepted stack's data directory. No live transport.
import { randomUUID,createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { NativePreviewStorage } from './native-storage.mjs';
import { generationEnvelope,assertGenerationScope,usageEstimate,parseGeneration } from '../phase5e/native-contract.mjs';
import { createNativeFixture } from '../phase5e/fixture.mjs';
import { createFlowFixture } from './flow-fixture.mjs';
import { flowEnvelope,validateFlowItem,flowMeter,FLOW_MODEL } from './flow-adapter.mjs';
import { estimatePublishedCost,PUBLIC_RATE_VERSION } from '../phase5c/pricing.mjs';
import { OPENAI_MODELS,GEMINI_MODEL,RATIOS,RESOLUTIONS,ID,requireIt,objectKeys,now,day,parsePolicy,validateParams } from '../production/catalog.mjs';

const PROVIDERS=Object.freeze(['gemini','openai','flow']);
const reservationFields=(provider,n)=>provider==='flow'?{reservation_usd:null,flow_local_tickets:n,actual_flow_credits:null}:{reservation_usd:n/1000,flow_local_tickets:0};
const safeId=x=>typeof x==='string'&&ID.test(x);
const fields=(args,keys)=>objectKeys(args,keys);
const base={simulated:true,paid_enabled:false,mode:'three-provider-preview',transport:'three-provider-offline-fixture'};
const schema=`
CREATE TABLE IF NOT EXISTS p5_oauth_codes(hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, client TEXT NOT NULL, redirect TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS p5_quotes(id TEXT PRIMARY KEY, project TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, policy TEXT NOT NULL, reservation INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS p5_batches(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL UNIQUE REFERENCES p5_quotes(id),project TEXT NOT NULL,admitted_day TEXT NOT NULL,reservation INTEGER NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS p5_jobs(id TEXT PRIMARY KEY,batch_id TEXT NOT NULL REFERENCES p5_batches(id),seq INTEGER NOT NULL,body TEXT NOT NULL,reservation INTEGER NOT NULL,admitted_day TEXT NOT NULL,dispatch_day TEXT,status TEXT NOT NULL,created INTEGER NOT NULL,started INTEGER,finished INTEGER,provider_request_id TEXT,error TEXT);
CREATE INDEX IF NOT EXISTS p5_job_admission ON p5_jobs(admitted_day);
CREATE INDEX IF NOT EXISTS p5_job_dispatch ON p5_jobs(dispatch_day);
CREATE INDEX IF NOT EXISTS p5_batch_jobs ON p5_jobs(batch_id,seq);
CREATE TABLE IF NOT EXISTS p5_meter(job_id TEXT PRIMARY KEY REFERENCES p5_jobs(id),body TEXT NOT NULL);
`;
const policyHash=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
const str={type:'string'},num={type:'number',exclusiveMinimum:0},id={type:'string',pattern:'^[A-Za-z0-9_-]{12,100}$'},project={type:'string',pattern:'^[A-Za-z0-9_-]{1,64}$'};
const tool=(name,description,properties={},required=[],readOnlyHint=true)=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint,destructiveHint:false,idempotentHint:true}});
function toolSet(provider){
 const apiItem={type:'object',additionalProperties:false,properties:{request_id:id,prompt:{type:'string',minLength:1,maxLength:provider==='openai'?32000:4000},approved_reservation_usd:num,...(provider==='openai'?{model:{type:'string',enum:['gpt-image-2.6-flare']},size:{type:'string',const:'3840x2160'},quality:{type:'string',const:'high'},complexity:{type:'string',const:'low'},background:{type:'string',const:'opaque'},output_format:{type:'string',const:'png'}}:{model:{type:'string',enum:[GEMINI_MODEL]},resolution:{type:'string',const:'4K'},aspect_ratio:{type:'string',const:'1:1'}})},required:['request_id','prompt','approved_reservation_usd',...(provider==='openai'?['model','size','quality','complexity']:['resolution','aspect_ratio'])]};
 const item=provider==='flow'?{type:'object',additionalProperties:false,properties:{request_id:id,prompt:{type:'string',minLength:1,maxLength:4000},model:{const:FLOW_MODEL},resolution:{const:'2k'},aspect_ratio:{const:'21:9'},upscale_4k:{const:false},approved_flow_local_tickets:{type:'integer',const:1}},required:['request_id','prompt','resolution','aspect_ratio','approved_flow_local_tickets']}:apiItem;
 const submit={quote_id:id,batch_request_id:id,confirmed:{type:'boolean',const:true}};
 const byBatch={batch_request_id:id};
 return [
  tool('status','Read Phase 5F native-size offline fixture status. No real provider keys or network.'),
  tool('list_models','Read documented model catalog, not generation entitlement or account prices.'),
  ...(provider==='flow'?[]:[tool('estimate_published_cost','Forecast-only public Standard price; no quote, provider call or payment authorization.',{provider:{type:'string',const:provider},model:{type:'string',enum:provider==='gemini'?[GEMINI_MODEL]:OPENAI_MODELS},text_input_tokens:{type:'integer',minimum:0},image_input_tokens:{type:'integer',minimum:0},...(provider==='gemini'?{resolution:{type:'string',enum:RESOLUTIONS},text_and_thinking_output_tokens:{type:'integer',minimum:0}}:{image_output_tokens:{type:'integer',minimum:1}})},['provider','model','text_input_tokens','image_input_tokens',...(provider==='gemini'?['resolution','text_and_thinking_output_tokens']:['image_output_tokens'])],true)]),
  tool('list_projects','List administrator-registered project IDs.'),
  tool('estimate_cost','Make a local immutable single-job quote; USD reservation or Flow local ticket, not actual cost.',{project_id:project,item},['project_id','item'],false),
  tool('estimate_batch_cost','Make immutable batch quote; local reservation only, not actual cost.',{project_id:project,items:{type:'array',items:item,minItems:1,maxItems:50}},['project_id','items'],false),
  ...['generate_image','generate_batch'].map(name=>tool(name,'Submit immutable approved offline fixture quote. No paid calls. Never automatically retry uncertain outcomes.',submit,['quote_id','batch_request_id','confirmed'],false)),
  tool('get_job_status','Read metadata and local file path for one request; no image bytes.',{request_id:id},['request_id']),
  tool('get_batch_status','Read aggregate and per-job metadata; no image bytes.',byBatch,['batch_request_id']),
  tool('get_batch_manifest','Persist local batch manifest and return metadata and file paths.',byBatch,['batch_request_id'],false),
  tool('cancel_batch','Cancel not-yet-claimed jobs. Reservations remain conservatively counted.',byBatch,['batch_request_id'],false),
  tool('create_contact_sheet','Create a local JPEG contact sheet from verified originals and return only its path.',byBatch,['batch_request_id'],false)
 ];
}
export async function createThreeProviderQueue({provider,dataRoot,outputRoot,hostOutputRoot,referencesRoot,projects,policy:rawPolicy,totalPolicy,mode,paidEnabled,networkEnabled,recover=true,clock={now,day}}){
 requireIt(mode==='three-provider-preview'&&paidEnabled===false&&networkEnabled===false,'Phase 5F requires offline preview, paid disabled, live network disabled');
 requireIt(PROVIDERS.includes(provider),'invalid provider');
 objectKeys(rawPolicy,['version','approved_for_live','providers']);
 objectKeys(rawPolicy.providers,PROVIDERS);
 const apiPolicy={version:rawPolicy.version,approved_for_live:rawPolicy.approved_for_live,providers:{gemini:rawPolicy.providers.gemini,openai:rawPolicy.providers.openai}};
 const f=rawPolicy.providers.flow;objectKeys(f,['daily_max_jobs','daily_max_local_tickets','max_batch_jobs']);
 requireIt(Number.isSafeInteger(f.daily_max_jobs)&&f.daily_max_jobs>=1&&f.daily_max_jobs<=1000&&Number.isSafeInteger(f.daily_max_local_tickets)&&f.daily_max_local_tickets>=1&&f.daily_max_local_tickets<=1000&&Number.isSafeInteger(f.max_batch_jobs)&&f.max_batch_jobs>=1&&f.max_batch_jobs<=12&&f.max_batch_jobs<=f.daily_max_jobs&&f.max_batch_jobs<=f.daily_max_local_tickets,'invalid Flow ticket policy');
 const policies={gemini:parsePolicy(apiPolicy,'gemini'),openai:parsePolicy(apiPolicy,'openai'),flow:{version:rawPolicy.version,maxJobs:f.daily_max_jobs,maxBatch:f.max_batch_jobs,daily:f.daily_max_local_tickets,min:1,max:1}};
 const policy=policies[provider];
 objectKeys(totalPolicy,['approved_for_live','daily_max_jobs','daily_max_reservation_milli','daily_max_flow_local_tickets']);
 requireIt(totalPolicy.approved_for_live===false&&Number.isSafeInteger(totalPolicy.daily_max_jobs)&&totalPolicy.daily_max_jobs>0&&totalPolicy.daily_max_jobs<=2000&&Number.isSafeInteger(totalPolicy.daily_max_reservation_milli)&&totalPolicy.daily_max_reservation_milli>0&&totalPolicy.daily_max_reservation_milli<=1000000000&&Number.isSafeInteger(totalPolicy.daily_max_flow_local_tickets)&&totalPolicy.daily_max_flow_local_tickets>=1&&totalPolicy.daily_max_flow_local_tickets<=1000,'invalid combined offline policy');
 const total=Object.freeze({jobs:totalPolicy.daily_max_jobs,milli:totalPolicy.daily_max_reservation_milli,tickets:totalPolicy.daily_max_flow_local_tickets});
 const policyVersion=policyHash({mode:'three-provider-preview',policies,total});

 const ts=()=>clock.now(),date=()=>clock.day();
 const storage=new NativePreviewStorage({dataRoot:join(dataRoot,provider),outputRoot,hostOutputRoot,referencesRoot,provider,projects});await storage.init();
 // One SQLite file on local SSD, WAL, FULL synchronous. A writer lock covers
 // per-provider and aggregate counters, quote consumption, batch and claim.
 // Known provider names only; SQL rewriting applies to static table names,
 // never request data or user-provided SQL.
 const shared=new DatabaseSync(join(dataRoot,'phase5f-three-provider-preview.sqlite'));
 const prefix=(sql,p)=>sql.replace(/\bp5_/g,'p5f_'+p+'_');
 try{
   shared.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
   for(const p of PROVIDERS)shared.exec(prefix(schema,p));
   shared.exec('CREATE TABLE IF NOT EXISTS p5f_policy (singleton INTEGER PRIMARY KEY CHECK(singleton=1), fingerprint TEXT NOT NULL)');
   shared.prepare('INSERT OR IGNORE INTO p5f_policy VALUES(1,?)').run(policyVersion);
   requireIt(shared.prepare('SELECT fingerprint FROM p5f_policy WHERE singleton=1').get().fingerprint===policyVersion,'combined preview policy changed; use new isolated database');
   shared.exec('COMMIT');
 }catch(e){try{shared.exec('ROLLBACK');}catch{}shared.close();throw e;}
 const db={prepare:sql=>shared.prepare(prefix(sql,provider)),exec:sql=>shared.exec(prefix(sql,provider))};
 // OAuth adapter exposes only the two exact authorization-code statements
 // (not any legacy generation tables, legacy tools, or provider credentials).
 const DB={db,close:()=>shared.close(),prepare(sql){
   const statements={
     'INSERT INTO codes VALUES (?,?,?,?,?)':'INSERT INTO p5_oauth_codes VALUES (?,?,?,?,?)',
     'DELETE FROM codes WHERE hash=? AND challenge=? AND client=? AND redirect=? AND expires>? RETURNING hash':'DELETE FROM p5_oauth_codes WHERE hash=? AND challenge=? AND client=? AND redirect=? AND expires>? RETURNING hash'
   };
   requireIt(Object.hasOwn(statements,sql),'legacy OAuth SQL refused');
   const statement=db.prepare(statements[sql]);
   return {bind(...args){return {async run(){const r=statement.run(...args);return {success:true,meta:{changes:r.changes}};},async first(){return statement.get(...args)??null;}};}};
 }};
 const globalId=(type,id)=>{requireIt(['jobs','batches'].includes(type),'invalid ID scope');return PROVIDERS.some(p=>shared.prepare('SELECT id FROM p5f_'+p+'_'+type+' WHERE id=?').get(id));};

 if(recover)db.prepare("UPDATE p5_jobs SET status='outcome_unknown',error='interrupted_after_claim',finished=? WHERE status='running'").run(ts());
 // No injection or env knob in the app: it can only instantiate this no-socket fixture.
 const fixture=provider==='flow'?createFlowFixture():createNativeFixture(provider);
 const stats=(column,d)=>{requireIt(['admitted_day','dispatch_day'].includes(column),'invalid quota column');return db.prepare('SELECT count(*) n,COALESCE(sum(reservation),0) m FROM p5_jobs WHERE '+column+'=?').get(d);};
 const limit=(stats,number,reservation)=>stats.n+number<=policy.maxJobs&&stats.m+reservation<=policy.daily;
 const globalStats=(column,d)=>{
   requireIt(['admitted_day','dispatch_day'].includes(column),'invalid quota column');
   requireIt(typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d,'invalid quota day');
   // Money and Flow tickets never added to one another. One transaction
   // still counts all three providers toward the common job count.
   const q=PROVIDERS.map(p=>"SELECT reservation,'"+p+"' provider FROM p5f_"+p+'_jobs WHERE '+column+'=?').join(' UNION ALL ');
   return shared.prepare("SELECT count(*) n,COALESCE(sum(CASE WHEN provider<>'flow' THEN reservation ELSE 0 END),0) m,COALESCE(sum(CASE WHEN provider='flow' THEN reservation ELSE 0 END),0) flow_local_tickets FROM ("+q+')').get(d,d,d);
 };
 const totalLimit=(stats,number,reservation)=>stats.n+number<=total.jobs&&stats.m+(provider==='flow'?0:reservation)<=total.milli&&(stats.flow_local_tickets??0)+(provider==='flow'?reservation:0)<=total.tickets;

 const quoteExists=id=>db.prepare('SELECT * FROM p5_quotes WHERE id=?').get(id);
 function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
 async function resolveItem(project,item){
   storage.project(project);if(provider==='flow')return validateFlowItem(item);assertGenerationScope(provider,item);
   const x=validateParams(provider,item,policy),envelope=generationEnvelope(provider,x.params);
   requireIt(x.reservation>=envelope.min_reservation_milli,'reservation below conservative canary-scope fixture floor');
   return {id:x.id,reservation:x.reservation,params:x.params,refs:[],operation:'generate_image'};
 }
 async function quote(a,single=false){
   fields(a,single?['project_id','item']:['project_id','items']);storage.project(a.project_id);
   const items=single?[a.item]:a.items;requireIt(Array.isArray(items)&&items.length>0&&items.length<=policy.maxBatch,'invalid batch size');
   const ids=new Set(),body=[];let reservation=0;
   for(const item of items){requireIt(item&&safeId(item.request_id)&&!ids.has(item.request_id)&&!globalId('jobs',item.request_id),'duplicate or invalid request ID');ids.add(item.request_id);const x=await resolveItem(a.project_id,item);reservation+=x.reservation;body.push(x);}
   requireIt(limit({n:0,m:0},body.length,reservation)&&totalLimit({n:0,m:0},body.length,reservation),'batch exceeds configured daily limits');
   const kind=single?body[0].operation:'generate_batch',quote_id=randomUUID(),expires=ts()+900;
   db.prepare('INSERT INTO p5_quotes VALUES(?,?,?,?,?,?,?)').run(quote_id,a.project_id,kind,JSON.stringify(body),policyVersion,reservation,expires);
   return {...base,quote_id,project_id:a.project_id,provider,kind,jobs:body.length,...reservationFields(provider,reservation),estimated_actual_cost_usd:null,price_verified:false,expires_at:new Date(expires*1000).toISOString(),items:body.map(x=>({request_id:x.id,model:x.params.model,size:x.params.size??x.params.resolution,quality:x.params.quality??null,reference_count:x.refs.length,...reservationFields(provider,x.reservation)})),note:provider==='flow'?'Local generation tickets only; not Google Flow credits or USD. Live transport locked.':'Local fixture reservation only; not a provider price or hard billing cap. Live transport locked.'};
 }
 function batchRow(id){requireIt(safeId(id),'invalid batch ID');const b=db.prepare('SELECT * FROM p5_batches WHERE id=?').get(id);requireIt(b,'batch not found');return b;}
 async function summary(id,assets=false){
   const b=batchRow(id),rows=db.prepare('SELECT * FROM p5_jobs WHERE batch_id=? ORDER BY seq').all(id),counts={},jobs=[];
   for(const j of rows){
     counts[j.status]=(counts[j.status]??0)+1;const body=JSON.parse(j.body),entry={request_id:j.id,status:j.status,model:body.params.model,requested_size:body.params.size??body.params.resolution,...reservationFields(provider,j.reservation),actual_cost_usd:null,provider_request_id:j.provider_request_id??null,error:j.error??null};
     if(assets&&j.status==='response_saved'){const m=await storage.manifest(b.project,b.id,j.id);entry.assets=m.assets;entry.contains_image=m.contains_image;entry.native_output_verified=m.native_output_verified;entry.provider_native_generation_verified=false;entry.full_decode_verified=m.full_decode_verified;}
     const meter=db.prepare('SELECT body FROM p5_meter WHERE job_id=?').get(j.id);
     if(meter)Object.assign(entry,JSON.parse(meter.body));
     jobs.push(entry);
   }
   return {...base,provider,project_id:b.project,batch_request_id:id,total:rows.length,counts,complete:!(counts.queued||counts.running),...reservationFields(provider,b.reservation),jobs};
 }
 async function submit(a,name){
   fields(a,['quote_id','batch_request_id','confirmed']);requireIt(safeId(a.quote_id)&&safeId(a.batch_request_id)&&a.confirmed===true,'stable IDs and explicit confirmation required');
   transaction(()=>{
     const existing=db.prepare('SELECT * FROM p5_batches WHERE id=?').get(a.batch_request_id);
     if(existing){const q=quoteExists(existing.quote_id);requireIt(existing.quote_id===a.quote_id&&q.kind===name,'batch ID already bound to different quote or operation');return;}
     requireIt(!globalId('batches',a.batch_request_id),'batch ID already used by other provider');
     const q=quoteExists(a.quote_id);requireIt(q&&q.expires>ts()&&q.kind===name&&q.policy===policyVersion,'quote expired, unknown, incompatible or policy changed');
     requireIt(!db.prepare('SELECT id FROM p5_batches WHERE quote_id=?').get(q.id),'quote already used');
     const items=JSON.parse(q.body),d=date();requireIt(limit(stats('admitted_day',d),items.length,q.reservation)&&totalLimit(globalStats('admitted_day',d),items.length,q.reservation),'daily combined or provider admission limit; nothing submitted');
     db.prepare('INSERT INTO p5_batches VALUES(?,?,?,?,?,?)').run(a.batch_request_id,q.id,q.project,d,q.reservation,ts());
     for(const [seq,x] of items.entries()){
       requireIt(!globalId('jobs',x.id),'request ID collision; no batch submitted');
       db.prepare("INSERT INTO p5_jobs(id,batch_id,seq,body,reservation,admitted_day,status,created) VALUES(?,?,?,?,?,?,'queued',?)").run(x.id,a.batch_request_id,seq+1,JSON.stringify(x),x.reservation,d,ts());
     }
   });
   return summary(a.batch_request_id);
 }
 function claim(){
   return transaction(()=>{
     const j=db.prepare("SELECT j.*,b.project,q.policy FROM p5_jobs j JOIN p5_batches b ON b.id=j.batch_id JOIN p5_quotes q ON q.id=b.quote_id WHERE j.status='queued' ORDER BY j.created,j.rowid LIMIT 1").get();
     if(!j)return null;
     const d=date();
     if(j.policy!==policyVersion||!limit(stats('dispatch_day',d),1,j.reservation)||!totalLimit(globalStats('dispatch_day',d),1,j.reservation)){
       db.prepare("UPDATE p5_jobs SET status='dispatch_blocked',error='policy_or_combined_daily_dispatch_limit',finished=? WHERE id=? AND status='queued'").run(ts(),j.id);return {blocked:true};
     }
     const r=db.prepare("UPDATE p5_jobs SET status='running',dispatch_day=?,started=? WHERE id=? AND status='queued'").run(d,ts(),j.id);
     return r.changes?j:null;
   });
 }
 const finish=(id,status,error=null,requestId=null)=>db.prepare('UPDATE p5_jobs SET status=?,error=?,provider_request_id=?,finished=? WHERE id=? AND status=\'running\'').run(status,error,requestId,ts(),id);
 let active=null,closed=false;
 async function execute(j){
   if(j.blocked)return;
   const body=JSON.parse(j.body);
   // All validation and a fresh exclusive output directory before dispatch.
   // The durable running claim is already committed with FULL synchronous.
   try{if(provider==='flow')flowEnvelope(j.id,body.params);else generationEnvelope(provider,body.params);requireIt(body.refs.length===0,'references locked');storage.prepare(j.project,j.batch_id,j.id);}
   catch{finish(j.id,'dispatch_blocked','native_scope_or_output_unavailable');return;}
   try{
     if(provider==='flow'){
       // The ticket has been durably counted at claim. Unknown real credits
       // remain unknown even if bridge or decoder fails.
       const meter=flowMeter();
       db.prepare('INSERT INTO p5_meter VALUES(?,?)').run(j.id,JSON.stringify(meter));
       const result=await fixture.generate(body.params,j.id);
       await storage.saveNative(j.project,j.batch_id,j.id,result,body.params,meter);
       finish(j.id,'response_saved',null,result.provider_job_id);
     }else{
       const data=await fixture.generate(body.params);
       const estimate=usageEstimate(provider,data);
       const meter={...estimate,usage_reservation_check:estimate.estimated_usage_cost_rounded_up_milli===null?'unknown':estimate.estimated_usage_cost_rounded_up_milli>j.reservation?'estimated_over_reservation':'within_local_reservation'};
       db.prepare('INSERT INTO p5_meter VALUES(?,?)').run(j.id,JSON.stringify(meter));
       const result=parseGeneration(provider,body.params,data);
       await storage.saveNative(j.project,j.batch_id,j.id,result,body.params,meter);
       finish(j.id,'response_saved');
     }
   }catch{finish(j.id,'outcome_unknown','native_transport_decode_or_storage_unknown_no_retry');}
 }
 async function runNext(){if(closed)return false;if(active)return active;const j=claim();if(!j)return false;active=execute(j).then(()=>true).catch(()=>{if(!j.blocked)finish(j.id,'outcome_unknown','worker_interrupted_no_retry');return true;}).finally(()=>{active=null;});return active;}
 const tools=toolSet(provider);
 const byBatch=a=>{fields(a,['batch_request_id']);return a.batch_request_id;};
 async function call(name,a={}){
   switch(name){
    case 'status':fields(a,[]);return {...base,provider,api_key_configured:false,production_network_enabled:false,live_transport_released:false,policy_version:policy.version,price_verified:false,public_rate_version:PUBLIC_RATE_VERSION,daily_max_jobs:policy.maxJobs,daily_max_reservation_usd:provider==='flow'?null:policy.daily/1000,daily_max_flow_local_tickets:provider==='flow'?policy.daily:null,combined_daily_max_jobs:total.jobs,combined_daily_max_reservation_usd:total.milli/1000,combined_daily_max_flow_local_tickets:total.tickets,combined_admitted_today:{...globalStats('admitted_day',date()),milli_usd:globalStats('admitted_day',date()).m},combined_dispatched_today:{...globalStats('dispatch_day',date()),milli_usd:globalStats('dispatch_day',date()).m},admitted_today:{jobs:stats('admitted_day',date()).n,...reservationFields(provider,stats('admitted_day',date()).m)},dispatched_today:{jobs:stats('dispatch_day',date()).n,...reservationFields(provider,stats('dispatch_day',date()).m)}};
    case 'estimate_published_cost':requireIt(provider!=='flow'&&a.provider===provider,'cross-provider price request refused');return estimatePublishedCost(a);
    case 'list_models':fields(a,[]);return {...base,provider,account_access_verified:false,price_verified:false,models:provider==='flow'?[FLOW_MODEL]:provider==='openai'?['gpt-image-2.6-flare']:[GEMINI_MODEL],...(provider==='openai'?{sizes:['3840x2160'],quality:['high'],complexity:['low']}:provider==='flow'?{resolutions:['2k'],aspect_ratios:['21:9'],upscale_4k:false}:{resolutions:['4K'],aspect_ratios:['1:1']}),max_references:0};
    case 'list_projects':fields(a,[]);return {projects:[...storage.projects.keys()]};
    case 'estimate_cost':return quote(a,true);
    case 'estimate_batch_cost':return quote(a,false);
    case 'generate_image':case 'generate_batch':return submit(a,name);
    case 'get_job_status':{
      fields(a,['request_id']);requireIt(safeId(a.request_id),'invalid request ID');
      const row=db.prepare('SELECT batch_id FROM p5_jobs WHERE id=?').get(a.request_id);requireIt(row,'job not found');const b=await summary(row.batch_id,true);return {...base,project_id:b.project_id,batch_request_id:b.batch_request_id,...b.jobs.find(j=>j.request_id===a.request_id)};
    }
    case 'get_batch_status':return summary(byBatch(a));
    case 'get_batch_manifest':{const b=await summary(byBatch(a),true);return {...b,...await storage.batchManifest(b.project_id,b.batch_request_id,b)};}
    case 'cancel_batch':{const id=byBatch(a);batchRow(id);const r=db.prepare("UPDATE p5_jobs SET status='cancelled',finished=?,error='cancelled_before_claim' WHERE batch_id=? AND status='queued'").run(ts(),id);return {...await summary(id),cancelled_now:r.changes};}
    case 'create_contact_sheet':{const b=await summary(byBatch(a),true);return storage.contactSheet(b.project_id,b.batch_request_id,b.jobs.filter(j=>j.status==='response_saved'));}
    default:throw Error('unknown or unavailable Phase 5F preview tool');
   }
 }
 return {DB,tools,call,runNext,fixture,storage,async close(){closed=true;if(active)await active;DB.close();}};
}
