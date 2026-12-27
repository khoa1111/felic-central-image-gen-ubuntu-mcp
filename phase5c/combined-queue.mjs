// Phase 5C isolated offline preview. Derived from the accepted Phase 5A queue.
// Do not point this at either accepted stack's data directory. No live transport.
import { randomUUID,createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { CombinedPreviewStorage } from './storage-serial.mjs';
import { makeProviderWire,ProviderFailure } from '../production/wire.mjs';
import { fixtureDispatch } from '../production/fixture-wire.mjs';
import { estimatePublishedCost,PUBLIC_RATE_VERSION } from './pricing.mjs';
import { OPENAI_MODELS,GEMINI_MODEL,RATIOS,RESOLUTIONS,ID,MAX_REFERENCE_BYTES,MAX_TOTAL_REFERENCE_BYTES,requireIt,objectKeys,now,day,parsePolicy,validateParams } from '../production/catalog.mjs';

const TTL=47*3600;
const safeId=x=>typeof x==='string'&&ID.test(x);
const fields=(args,keys)=>objectKeys(args,keys);
const base={simulated:true,paid_enabled:false,mode:'combined-budget-preview',transport:'offline-fixture'};
const schema=`
CREATE TABLE IF NOT EXISTS p5_oauth_codes(hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, client TEXT NOT NULL, redirect TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS p5_quotes(id TEXT PRIMARY KEY, project TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, policy TEXT NOT NULL, reservation INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS p5_batches(id TEXT PRIMARY KEY, quote_id TEXT NOT NULL UNIQUE REFERENCES p5_quotes(id),project TEXT NOT NULL,admitted_day TEXT NOT NULL,reservation INTEGER NOT NULL,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS p5_jobs(id TEXT PRIMARY KEY,batch_id TEXT NOT NULL REFERENCES p5_batches(id),seq INTEGER NOT NULL,body TEXT NOT NULL,reservation INTEGER NOT NULL,admitted_day TEXT NOT NULL,dispatch_day TEXT,status TEXT NOT NULL,created INTEGER NOT NULL,started INTEGER,finished INTEGER,provider_request_id TEXT,error TEXT);
CREATE INDEX IF NOT EXISTS p5_job_admission ON p5_jobs(admitted_day);
CREATE INDEX IF NOT EXISTS p5_job_dispatch ON p5_jobs(dispatch_day);
CREATE INDEX IF NOT EXISTS p5_batch_jobs ON p5_jobs(batch_id,seq);
CREATE TABLE IF NOT EXISTS p5_refs(id TEXT PRIMARY KEY,project TEXT NOT NULL,sha256 TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,expires INTEGER NOT NULL,UNIQUE(project,sha256));
CREATE TABLE IF NOT EXISTS p5_gemini_cache(sha256 TEXT PRIMARY KEY,body TEXT NOT NULL);
`;
const policyHash=p=>createHash('sha256').update(JSON.stringify(p)).digest('hex');
const str={type:'string'},num={type:'number',exclusiveMinimum:0},id={type:'string',pattern:'^[A-Za-z0-9_-]{12,100}$'},project={type:'string',pattern:'^[A-Za-z0-9_-]{1,64}$'};
const tool=(name,description,properties={},required=[],readOnlyHint=true)=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint,destructiveHint:false,idempotentHint:true}});
function toolSet(provider){
 const item={type:'object',additionalProperties:false,properties:{request_id:id,prompt:{type:'string',minLength:1,maxLength:provider==='openai'?32000:4000},reference_ids:{type:'array',items:id,maxItems:14},previous_request_id:id,approved_reservation_usd:num,...(provider==='openai'?{model:{type:'string',enum:OPENAI_MODELS},size:str,quality:{type:'string',enum:['low','medium','high','xhigh','max']},complexity:{type:'string',enum:['low','medium','high']},background:{type:'string',enum:['auto','opaque','transparent']},output_format:{type:'string',enum:['png','jpeg','webp']}}:{model:{type:'string',enum:[GEMINI_MODEL]},resolution:{type:'string',enum:RESOLUTIONS},aspect_ratio:{type:'string',enum:RATIOS}})},required:['request_id','prompt','approved_reservation_usd',...(provider==='openai'?['model','size','quality']:['resolution','aspect_ratio'])]};
 const submit={quote_id:id,batch_request_id:id,confirmed:{type:'boolean',const:true}};
 const byBatch={batch_request_id:id};
 return [
  tool('status','Read actual Phase 5C offline combined budget preview status. No real provider keys or network.'),
  tool('list_models','Read documented model catalog, not generation entitlement or account prices.'),
  tool('estimate_published_cost','Forecast-only public Standard price; no quote, provider call or payment authorization.',{provider:{type:'string',const:provider},model:{type:'string',enum:provider==='gemini'?[GEMINI_MODEL]:OPENAI_MODELS},text_input_tokens:{type:'integer',minimum:0},image_input_tokens:{type:'integer',minimum:0},...(provider==='gemini'?{resolution:{type:'string',enum:RESOLUTIONS},text_and_thinking_output_tokens:{type:'integer',minimum:0}}:{image_output_tokens:{type:'integer',minimum:1}})},['provider','model','text_input_tokens','image_input_tokens',...(provider==='gemini'?['resolution','text_and_thinking_output_tokens']:['image_output_tokens'])],true),
  tool('list_projects','List administrator-registered project IDs.'),
  tool('list_project_assets','List bounded local reference directory metadata.',{project_id:project,subdir:str},['project_id']),
  tool('stage_nas_references','Create local content-addressed reference snapshots; no upstream uploads.',{project_id:project,paths:{type:'array',items:str,minItems:1,maxItems:4}},['project_id','paths'],false),
  tool('estimate_cost','Make a local immutable single-job quote; local reservation only, not actual cost.',{project_id:project,item},['project_id','item'],false),
  tool('estimate_batch_cost','Make immutable batch quote; local reservation only, not actual cost.',{project_id:project,items:{type:'array',items:item,minItems:1,maxItems:50}},['project_id','items'],false),
  ...['generate_image','generate_with_reference','edit_previous_image','generate_batch'].map(name=>tool(name,'Submit immutable approved offline fixture quote. No paid calls. Never automatically retry uncertain outcomes.',submit,['quote_id','batch_request_id','confirmed'],false)),
  tool('get_job_status','Read metadata and local file path for one request; no image bytes.',{request_id:id},['request_id']),
  tool('get_batch_status','Read aggregate and per-job metadata; no image bytes.',byBatch,['batch_request_id']),
  tool('get_batch_manifest','Persist local batch manifest and return metadata and file paths.',byBatch,['batch_request_id'],false),
  tool('cancel_batch','Cancel not-yet-claimed jobs. Reservations remain conservatively counted.',byBatch,['batch_request_id'],false),
  tool('create_contact_sheet','Create a local JPEG contact sheet from verified originals and return only its path.',byBatch,['batch_request_id'],false)
 ];
}
export async function createCombinedPreviewQueue({provider,dataRoot,outputRoot,hostOutputRoot,referencesRoot,projects,policy:rawPolicy,totalPolicy,mode,paidEnabled,networkEnabled,recover=true,clock={now,day}}){
 requireIt(mode==='combined-budget-preview'&&paidEnabled===false&&networkEnabled===false,'Phase 5C requires offline preview, paid disabled, live network disabled');
 requireIt(['gemini','openai'].includes(provider),'invalid provider');
 const policy=parsePolicy(rawPolicy,provider);
 const policies={gemini:parsePolicy(rawPolicy,'gemini'),openai:parsePolicy(rawPolicy,'openai')};
 objectKeys(totalPolicy,['approved_for_live','daily_max_jobs','daily_max_reservation_milli']);
 requireIt(totalPolicy.approved_for_live===false&&Number.isSafeInteger(totalPolicy.daily_max_jobs)&&totalPolicy.daily_max_jobs>0&&totalPolicy.daily_max_jobs<=2000&&Number.isSafeInteger(totalPolicy.daily_max_reservation_milli)&&totalPolicy.daily_max_reservation_milli>0&&totalPolicy.daily_max_reservation_milli<=1000000000,'invalid combined offline policy');
 const total=Object.freeze({jobs:totalPolicy.daily_max_jobs,milli:totalPolicy.daily_max_reservation_milli});
 const policyVersion=policyHash({mode:'combined-budget-preview',policies,total});

 const ts=()=>clock.now(),date=()=>clock.day();
 const storage=new CombinedPreviewStorage({dataRoot:join(dataRoot,provider),outputRoot,hostOutputRoot,referencesRoot,provider,projects});await storage.init();
 // One SQLite file on local SSD, WAL, FULL synchronous. A writer lock covers
 // per-provider and aggregate counters, quote consumption, batch and claim.
 // Known provider names only; SQL rewriting applies to static table names,
 // never request data or user-provided SQL.
 const shared=new DatabaseSync(join(dataRoot,'phase5c-combined-preview.sqlite'));
 const prefix=(sql,p)=>sql.replace(/\bp5_/g,'p5c_'+p+'_');
 try{
   shared.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
   for(const p of ['gemini','openai'])shared.exec(prefix(schema,p));
   shared.exec('CREATE TABLE IF NOT EXISTS p5c_policy (singleton INTEGER PRIMARY KEY CHECK(singleton=1), fingerprint TEXT NOT NULL)');
   shared.prepare('INSERT OR IGNORE INTO p5c_policy VALUES(1,?)').run(policyVersion);
   requireIt(shared.prepare('SELECT fingerprint FROM p5c_policy WHERE singleton=1').get().fingerprint===policyVersion,'combined preview policy changed; use new isolated database');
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
 const globalId=(type,id)=>{requireIt(['jobs','batches'].includes(type),'invalid ID scope');return ['gemini','openai'].some(p=>shared.prepare('SELECT id FROM p5c_'+p+'_'+type+' WHERE id=?').get(id));};

 if(recover)db.prepare("UPDATE p5_jobs SET status='outcome_unknown',error='interrupted_after_claim',finished=? WHERE status='running'").run(ts());
 // No injection or env knob in the app: it can only instantiate this no-socket fixture.
 const fixture=fixtureDispatch();
 const cache={get:async hash=>{const r=db.prepare('SELECT body FROM p5_gemini_cache WHERE sha256=?').get(hash);return r?JSON.parse(r.body):null;},set:async(hash,value)=>db.prepare('INSERT OR REPLACE INTO p5_gemini_cache VALUES(?,?)').run(hash,JSON.stringify(value))};
 const wire=makeProviderWire({provider,dispatch:fixture.dispatch,apiKey:'phase5a-offline-not-a-key',cache});
 const stats=(column,d)=>{requireIt(['admitted_day','dispatch_day'].includes(column),'invalid quota column');return db.prepare('SELECT count(*) n,COALESCE(sum(reservation),0) m FROM p5_jobs WHERE '+column+'=?').get(d);};
 const limit=(stats,number,reservation)=>stats.n+number<=policy.maxJobs&&stats.m+reservation<=policy.daily;
 const globalStats=(column,d)=>{
   requireIt(['admitted_day','dispatch_day'].includes(column),'invalid quota column');
   requireIt(typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d,'invalid quota day');
   return shared.prepare('SELECT count(*) n,COALESCE(sum(reservation),0) m FROM (SELECT reservation FROM p5c_gemini_jobs WHERE '+column+'=? UNION ALL SELECT reservation FROM p5c_openai_jobs WHERE '+column+'=?)').get(d,d);
 };
 const totalLimit=(stats,number,reservation)=>stats.n+number<=total.jobs&&stats.m+reservation<=total.milli;

 const quoteExists=id=>db.prepare('SELECT * FROM p5_quotes WHERE id=?').get(id);
 function transaction(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
 async function stage(a){
   fields(a,['project_id','paths']);storage.project(a.project_id);
   requireIt(Array.isArray(a.paths)&&a.paths.length>=1&&a.paths.length<=4&&new Set(a.paths).size===a.paths.length,'stage 1–4 distinct reference paths');
   const prepared=[];let total=0;
   for(const path of a.paths){const bytes=await storage.readReference(a.project_id,path,Math.min(MAX_REFERENCE_BYTES,MAX_TOTAL_REFERENCE_BYTES-total));total+=bytes.length;prepared.push({...await storage.snapshot(bytes),source_relative_path:path});}
   const refs=transaction(()=>prepared.map(r=>{
     let row=db.prepare('SELECT * FROM p5_refs WHERE project=? AND sha256=?').get(a.project_id,r.sha256);
     if(!row){row={id:randomUUID(),project:a.project_id,sha256:r.sha256,mime:r.mime,size:r.size,expires:ts()+TTL};db.prepare('INSERT INTO p5_refs VALUES(?,?,?,?,?,?)').run(row.id,row.project,row.sha256,row.mime,row.size,row.expires);}
     else if(row.expires<=ts()+600){row={...row,id:randomUUID(),expires:ts()+TTL};db.prepare('UPDATE p5_refs SET id=?,expires=? WHERE project=? AND sha256=?').run(row.id,row.expires,row.project,row.sha256);}
     return {reference_id:row.id,source_relative_path:r.source_relative_path,sha256:r.sha256,mime_type:r.mime,bytes:r.size,cache_hit:r.cache_hit,expires_at:new Date(row.expires*1000).toISOString()};
   }));
   return {...base,references:refs};
 }
 async function resolveItem(project,item){
   const x=validateParams(provider,item,policy);const refs=[];let total=0;
   if(x.previous_request_id){
     const row=db.prepare('SELECT j.*,b.project FROM p5_jobs j JOIN p5_batches b ON b.id=j.batch_id WHERE j.id=?').get(x.previous_request_id);
     requireIt(row?.project===project&&row.status==='response_saved','previous original unavailable in this project');
     refs.push({...await storage.original(project,row.batch_id,row.id),expires:ts()+TTL});
   }else for(const id of x.reference_ids){
     const r=db.prepare('SELECT * FROM p5_refs WHERE id=? AND project=?').get(id,project);
     requireIt(r&&r.expires>ts()+600,'reference missing, expired or from another project');
     await storage.load(r);refs.push({sha256:r.sha256,mime:r.mime,size:r.size,expires:r.expires});
   }
   for(const ref of refs){total+=ref.size;requireIt(total<=MAX_TOTAL_REFERENCE_BYTES,'aggregate references exceed limit');}
   return {id:x.id,reservation:x.reservation,params:x.params,refs,operation:x.previous_request_id?'edit_previous_image':refs.length?'generate_with_reference':'generate_image'};
 }
 async function quote(a,single=false){
   fields(a,single?['project_id','item']:['project_id','items']);storage.project(a.project_id);
   const items=single?[a.item]:a.items;requireIt(Array.isArray(items)&&items.length>0&&items.length<=policy.maxBatch,'invalid batch size');
   const ids=new Set(),body=[];let reservation=0;
   for(const item of items){requireIt(item&&safeId(item.request_id)&&!ids.has(item.request_id)&&!globalId('jobs',item.request_id),'duplicate or invalid request ID');ids.add(item.request_id);const x=await resolveItem(a.project_id,item);reservation+=x.reservation;body.push(x);}
   requireIt(limit({n:0,m:0},body.length,reservation)&&totalLimit({n:0,m:0},body.length,reservation),'batch exceeds configured daily limits');
   const kind=single?body[0].operation:'generate_batch',quote_id=randomUUID(),expires=ts()+900;
   db.prepare('INSERT INTO p5_quotes VALUES(?,?,?,?,?,?,?)').run(quote_id,a.project_id,kind,JSON.stringify(body),policyVersion,reservation,expires);
   return {...base,quote_id,project_id:a.project_id,provider,kind,jobs:body.length,reservation_usd:reservation/1000,estimated_actual_cost_usd:null,price_verified:false,expires_at:new Date(expires*1000).toISOString(),items:body.map(x=>({request_id:x.id,model:x.params.model,size:x.params.size??x.params.resolution,quality:x.params.quality??null,reference_count:x.refs.length,reservation_usd:x.reservation/1000})),note:'Local fixture reservation only; not a provider price or hard billing cap. Live transport is locked.'};
 }
 function batchRow(id){requireIt(safeId(id),'invalid batch ID');const b=db.prepare('SELECT * FROM p5_batches WHERE id=?').get(id);requireIt(b,'batch not found');return b;}
 async function summary(id,assets=false){
   const b=batchRow(id),rows=db.prepare('SELECT * FROM p5_jobs WHERE batch_id=? ORDER BY seq').all(id),counts={},jobs=[];
   for(const j of rows){
     counts[j.status]=(counts[j.status]??0)+1;const body=JSON.parse(j.body),entry={request_id:j.id,status:j.status,model:body.params.model,requested_size:body.params.size??body.params.resolution,reservation_usd:j.reservation/1000,actual_cost_usd:null,provider_request_id:j.provider_request_id??null,error:j.error??null};
     if(assets&&['response_saved','no_image'].includes(j.status)){const m=await storage.manifest(b.project,b.id,j.id);entry.assets=m.assets;entry.contains_image=m.contains_image;entry.native_output_verified=false;}
     jobs.push(entry);
   }
   return {...base,provider,project_id:b.project,batch_request_id:id,total:rows.length,counts,complete:!(counts.queued||counts.running),reservation_usd:b.reservation/1000,jobs};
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
   const body=JSON.parse(j.body);let refs=[],requestId=null;
   try{for(const r of body.refs){requireIt(r.expires>ts(),'reference expired at dispatch');refs.push(await storage.load(r));}}
   catch{finish(j.id,'reference_blocked','reference_expired_or_changed');return;}
   try{
     const result=await wire.generate(body.params,refs);requestId=result.requestId;
     const m=await storage.save(j.project,j.batch_id,j.id,result,body.params);
     finish(j.id,m.contains_image?'response_saved':'no_image',m.contains_image?null:'provider_returned_no_final_image',requestId);
   }catch(e){
     if(e instanceof ProviderFailure)finish(j.id,'upstream_error','provider_http_'+e.status,e.requestId);
     else finish(j.id,'outcome_unknown','transport_or_storage_interrupted_no_retry',requestId);
   }
 }
 async function runNext(){if(closed)return false;if(active)return active;const j=claim();if(!j)return false;active=execute(j).then(()=>true).catch(()=>{if(!j.blocked)finish(j.id,'outcome_unknown','worker_interrupted_no_retry');return true;}).finally(()=>{active=null;});return active;}
 const tools=toolSet(provider);
 const byBatch=a=>{fields(a,['batch_request_id']);return a.batch_request_id;};
 async function call(name,a={}){
   switch(name){
    case 'status':fields(a,[]);return {...base,provider,api_key_configured:false,production_network_enabled:false,live_transport_released:false,policy_version:policy.version,price_verified:false,public_rate_version:PUBLIC_RATE_VERSION,daily_max_jobs:policy.maxJobs,daily_max_reservation_usd:policy.daily/1000,combined_daily_max_jobs:total.jobs,combined_daily_max_reservation_usd:total.milli/1000,combined_admitted_today:globalStats('admitted_day',date()),combined_dispatched_today:globalStats('dispatch_day',date()),admitted_today:{jobs:stats('admitted_day',date()).n,reservation_usd:stats('admitted_day',date()).m/1000},dispatched_today:{jobs:stats('dispatch_day',date()).n,reservation_usd:stats('dispatch_day',date()).m/1000}};
    case 'estimate_published_cost':requireIt(a.provider===provider,'cross-provider price request refused');return estimatePublishedCost(a);
    case 'list_models':fields(a,[]);return {...base,provider,account_access_verified:false,price_verified:false,models:provider==='openai'?OPENAI_MODELS:[GEMINI_MODEL],...(provider==='openai'?{max_edge:3840,max_pixels:8294400,quality:['low','medium','high','xhigh','max']}:{resolutions:RESOLUTIONS,aspect_ratios:RATIOS,max_references:14})};
    case 'list_projects':fields(a,[]);return {projects:[...storage.projects.keys()]};
    case 'list_project_assets':fields(a,['project_id','subdir']);return {project_id:a.project_id,...await storage.list(a.project_id,a.subdir??'')};
    case 'stage_nas_references':return stage(a);
    case 'estimate_cost':return quote(a,true);
    case 'estimate_batch_cost':return quote(a,false);
    case 'generate_image':case 'generate_with_reference':case 'edit_previous_image':case 'generate_batch':return submit(a,name);
    case 'get_job_status':{
      fields(a,['request_id']);requireIt(safeId(a.request_id),'invalid request ID');
      const row=db.prepare('SELECT batch_id FROM p5_jobs WHERE id=?').get(a.request_id);requireIt(row,'job not found');const b=await summary(row.batch_id,true);return {...base,project_id:b.project_id,batch_request_id:b.batch_request_id,...b.jobs.find(j=>j.request_id===a.request_id)};
    }
    case 'get_batch_status':return summary(byBatch(a));
    case 'get_batch_manifest':{const b=await summary(byBatch(a),true);return {...b,...await storage.batchManifest(b.project_id,b.batch_request_id,b)};}
    case 'cancel_batch':{const id=byBatch(a);batchRow(id);const r=db.prepare("UPDATE p5_jobs SET status='cancelled',finished=?,error='cancelled_before_claim' WHERE batch_id=? AND status='queued'").run(ts(),id);return {...await summary(id),cancelled_now:r.changes};}
    case 'create_contact_sheet':{const b=await summary(byBatch(a),true);return storage.contactSheet(b.project_id,b.batch_request_id,b.jobs.filter(j=>j.status==='response_saved'));}
    default:throw Error('unknown or unavailable Phase 5C preview tool');
   }
 }
 return {DB,tools,call,runNext,fixture,storage,async close(){closed=true;if(active)await active;DB.close();}};
}
