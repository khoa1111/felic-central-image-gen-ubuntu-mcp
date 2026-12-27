// Flow bridge contract based on the owner-approved successful Flow test.
// No HTTP client, gflow subprocess, secrets or paid switch: the caller supplies
// the *internal* trusted tool transport and read-only original reader. The
// deployed preview uses only synthetic functions, never the existing MCP.
import {createHash} from 'node:crypto';
import {openSync,closeSync,readSync,fstatSync,realpathSync,constants} from 'node:fs';
import {resolve} from 'node:path';
import {imageInfo} from '../runtime/storage.mjs';
import {ID,objectKeys,requireIt} from '../production/catalog.mjs';

export const FLOW_MODEL='nano3';
export const FLOW_WIDTH=3061,FLOW_HEIGHT=1312;
const MAX_BYTES=48_000_000,MAX_POLL=60,WAIT_MS=5000;
const hash=b=>createHash('sha256').update(b).digest('hex');
const safeId=id=>typeof id==='string'&&ID.test(id);
export const remoteFlowId=id=>{requireIt(safeId(id),'invalid Flow request id');return 'felic-central-flow-v1-'+hash(Buffer.from(id));};
const fileName=/^[A-Za-z0-9_-]{1,150}\.png$/;
export function flowEnvelope(id,params){
 requireIt(safeId(id),'invalid Flow request id');
 objectKeys(params,['model','prompt','resolution','aspect_ratio','upscale_4k']);
 requireIt(params.model===FLOW_MODEL&&params.resolution==='2k'&&params.aspect_ratio==='21:9'&&params.upscale_4k===false,'Flow tested scope only: Nano Banana 3 native 2K 21:9 without upscale');
 requireIt(typeof params.prompt==='string'&&params.prompt.trim()&&params.prompt.length<=4000,'invalid Flow prompt');
 // Use a deterministic, globally unique request id and safe constant name.
 return {request_id:remoteFlowId(id),name:'central-native-2k',prompt:params.prompt,aspect:'21:9',upscale_4k:false};
}
export function validateFlowItem(item){
 objectKeys(item,['request_id','prompt','model','resolution','aspect_ratio','upscale_4k','approved_flow_local_tickets']);
 requireIt(item.approved_flow_local_tickets===1,'one explicit local Flow generation ticket required (not a provider credit)');
 const params={model:item.model??FLOW_MODEL,prompt:item.prompt,resolution:item.resolution,aspect_ratio:item.aspect_ratio,upscale_4k:item.upscale_4k??false};
 flowEnvelope(item.request_id,params);return {id:item.request_id,reservation:1,params,refs:[],operation:'generate_image'};
}
function checkJob(job,id){
 requireIt(job&&typeof job==='object'&&job.job_id===id&&job.requested===1&&Array.isArray(job.results)&&job.results.length<=1,'unexpected Flow job identity or count');
 return job;
}
function fileParts(id,file){
 requireIt(typeof file==='string'&&file.length<=400&&!file.includes('\\'),'invalid Flow relative path');
 const p=file.split('/');
 requireIt(p.length===4&&p[0]===id&&p[1]==='central-native-2k'&&p[2]==='native_2k'&&fileName.test(p[3]),'Flow original outside expected job path');
 return p;
}
// Read-only file descriptor walk: mount a dedicated, administrator-selected
// Flow outputs root RO at a future release; never use result.output_directory.
export function readFlowOriginal(root,id,file,expectedBytes){
 requireIt(safeId(id)&&typeof root==='string'&&resolve(root)===root&&realpathSync(root)===root,'invalid Flow read root');
 requireIt(Number.isSafeInteger(expectedBytes)&&expectedBytes>0&&expectedBytes<=MAX_BYTES,'invalid Flow byte size');
 const p=fileParts(id,file);let fd;
 try{
  fd=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  requireIt(realpathSync('/proc/self/fd/'+fd)===root,'Flow mount root changed');
  for(const part of p.slice(0,-1)){
   const next=openSync('/proc/self/fd/'+fd+'/'+part,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
   closeSync(fd);fd=next;
  }
  const f=openSync('/proc/self/fd/'+fd+'/'+p.at(-1),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
   const st=fstatSync(f);
   requireIt(st.isFile()&&st.nlink===1&&st.size===expectedBytes&&st.size<=MAX_BYTES,'Flow file type or size mismatch');
   const buf=Buffer.alloc(expectedBytes);let offset=0;
   while(offset<buf.length){const n=readSync(f,buf,offset,buf.length-offset,offset);requireIt(n>0,'Flow file truncated');offset+=n;}
   const after=fstatSync(f);
   requireIt(after.size===st.size&&after.ino===st.ino&&after.mtimeMs===st.mtimeMs&&after.ctimeMs===st.ctimeMs,'Flow file changed during read');
   return buf;
  }finally{closeSync(f);}
 }finally{if(fd!==undefined)closeSync(fd);}
}
export function flowMeter(){
 return {pricing_basis:'flow_credits_unverified',actual_flow_credits:null,estimated_actual_cost_usd:null,actual_cost_usd:null,estimated_usage_cost_usd:null,billing_status:'unreconciled',flow_credit_price_verified:false,hard_billing_cap:false,usage_reservation_check:'unknown'};
}
// Only an internal worker can call this bridge contract. No retry of generate
// on ambiguous timeout/refusal, and no automatic repeat after a crash.
// Transport must implement a bounded submit/status/metadata call before live use.
// A successful result is returned as original bytes for the existing full decoder
// and exclusive storage pipeline. Never return a signed download URL.
export async function runFlowBridge({id,params,client,readOriginal,wait=ms=>new Promise(r=>setTimeout(r,ms)),maxPoll=MAX_POLL,callTimeoutMs=30000}){
 const request=flowEnvelope(id,params),rid=request.request_id;
 requireIt(client&&typeof client.generate==='function'&&typeof client.status==='function'&&typeof client.original==='function'&&typeof readOriginal==='function'&&typeof wait==='function','invalid internal Flow transport');
 requireIt(Number.isSafeInteger(maxPoll)&&maxPoll>=1&&maxPoll<=MAX_POLL,'invalid Flow poll bound');
 requireIt(Number.isSafeInteger(callTimeoutMs)&&callTimeoutMs>=1&&callTimeoutMs<=30000,'invalid Flow call deadline');
 const deadline=performance.now()+360000;
 async function bounded(fn){
   const remaining=Math.min(callTimeoutMs,Math.floor(deadline-performance.now()));
   requireIt(remaining>0,'Flow completion deadline exceeded; do not redispatch');
   let timer;
   try{return await Promise.race([Promise.resolve().then(fn),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Flow call outcome uncertain; do not redispatch')),remaining);})]);}
   finally{clearTimeout(timer);}
 }
 // EXACTLY ONE generation call; no catch/retry loop around it.
 let job=checkJob(await bounded(()=>client.generate(request)),rid);
 for(let n=0;job.status==='queued'||job.status==='running';n++){
   requireIt(n<maxPoll,'Flow completion uncertain; do not redispatch');
   await bounded(()=>wait(WAIT_MS));job=checkJob(await bounded(()=>client.status({job_id:rid})),rid);
 }
 requireIt(job.status==='completed'&&job.results.length===1,'Flow did not complete one native generation; do not redispatch');
 const r=job.results[0],a=r?.native;
 requireIt(r.name===request.name&&r.status==='native_saved'&&r.model===FLOW_MODEL&&r.requested_resolution==='2k'&&r.native_verified===true&&r.upscale_status==='not_requested_or_disabled','Flow result outside approved scope');
 requireIt(a&&a.width===FLOW_WIDTH&&a.height===FLOW_HEIGHT&&a.format==='PNG'&&Number.isSafeInteger(a.bytes)&&a.bytes>0&&a.bytes<=MAX_BYTES,'Flow native dimension, format or size mismatch');
 fileParts(rid,a.file);
 const m=await bounded(()=>client.original({file:a.file}));
 requireIt(m&&m.file===a.file&&m.width===a.width&&m.height===a.height&&m.bytes===a.bytes&&m.format==='PNG'&&typeof m.sha256==='string'&&/^[a-f0-9]{64}$/.test(m.sha256),'Flow original metadata mismatch');
 // Ignore m.url entirely. No browser, no public download.
 const bytes=await bounded(()=>readOriginal(rid,a.file,a.bytes));
 requireIt(Buffer.isBuffer(bytes)&&bytes.length===a.bytes&&hash(bytes)===m.sha256,'Flow original SHA-256 mismatch');
 const info=imageInfo(bytes);
 requireIt(info.mime==='image/png'&&info.width===FLOW_WIDTH&&info.height===FLOW_HEIGHT,'Flow original raster header mismatch');
 return {bytes,asset:{file:'original-01.png',mime_type:'image/png',width:info.width,height:info.height,bytes:bytes.length,sha256:m.sha256,native_dimension_match:true},provider_job_id:rid,source_relative_path:a.file};
}
