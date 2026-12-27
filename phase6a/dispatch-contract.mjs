// Live candidate dispatch boundary. No network in this module, only exact
// contract validation, bounded RO handoff reads, and metadata normalization.
import {createHash} from 'node:crypto';
import {openSync,closeSync,fstatSync,readSync,realpathSync,constants} from 'node:fs';
import {resolve} from 'node:path';
import {generationEnvelope,parseGeneration,usageEstimate} from '../phase5e/native-contract.mjs';
import {flowEnvelope,remoteFlowId,flowMeter,FLOW_WIDTH,FLOW_HEIGHT} from '../phase5f/flow-adapter.mjs';
import {imageInfo} from '../runtime/storage.mjs';
import {objectKeys,ID,requireIt} from '../production/catalog.mjs';
export const PROVIDERS=Object.freeze(['gemini','openai','flow']);
// Phase 6A is a build/integration checkpoint. No environment, config, API or
// ordinary function parameter can release real dispatch in this revision.
export const LIVE_RELEASED=false;
const sha=b=>createHash('sha256').update(b).digest('hex');
const validId=x=>typeof x==='string'&&ID.test(x);
const MAX=48_000_000;
const expected=Object.freeze({gemini:{width:4096,height:4096},openai:{width:3840,height:2160},flow:{width:FLOW_WIDTH,height:FLOW_HEIGHT}});
const allowedFiles=Object.freeze({gemini:{'original-01.png':'image/png','original-01.jpg':'image/jpeg','original-01.webp':'image/webp'},openai:{'original-01.png':'image/png'},flow:{'original-01.png':'image/png'}});
export function dispatchEnvelope(value){
 objectKeys(value,['provider','request_id','params','reservation']);
 const {provider,request_id,params,reservation}=value;
 requireIt(PROVIDERS.includes(provider)&&validId(request_id)&&Number.isSafeInteger(reservation)&&reservation>0,'invalid dispatch identity or reservation');
 if(provider==='flow'){
  requireIt(reservation===1,'Flow local ticket must be exactly one');flowEnvelope(request_id,params);
 }else{
  const t=generationEnvelope(provider,params);
  requireIt(reservation>=t.min_reservation_milli&&reservation<=1000000,'API reservation outside candidate scope');
 }
 return Object.freeze({provider,request_id,reservation,params:Object.freeze(structuredClone(params))});
}
export function expectedSize(provider){requireIt(PROVIDERS.includes(provider),'invalid provider');return expected[provider];}
export function normalizeApiResult(envelope,data){
 const e=dispatchEnvelope(envelope);requireIt(e.provider!=='flow','API result provider refused');
 const result=parseGeneration(e.provider,e.params,data), estimate=usageEstimate(e.provider,data);
 requireIt(Object.hasOwn(allowedFiles[e.provider],result.asset.file)&&allowedFiles[e.provider][result.asset.file]===result.asset.mime_type,'provider native file type outside tested scope');
 return {result,meter:{...estimate,usage_reservation_check:estimate.estimated_usage_cost_rounded_up_milli===null?'unknown':estimate.estimated_usage_cost_rounded_up_milli>e.reservation?'estimated_over_reservation':'within_local_reservation'}};
}
function assetCheck(provider,a){
 objectKeys(a,['file','mime_type','width','height','bytes','sha256','native_dimension_match']);
 const d=expectedSize(provider);
 requireIt(typeof a.file==='string'&&Object.hasOwn(allowedFiles[provider],a.file)&&allowedFiles[provider][a.file]===a.mime_type&&a.width===d.width&&a.height===d.height&&a.native_dimension_match===true&&Number.isSafeInteger(a.bytes)&&a.bytes>0&&a.bytes<=MAX&&typeof a.sha256==='string'&&/^[a-f0-9]{64}$/.test(a.sha256),'handoff metadata invalid');
}
export function handoffMetadata(envelope,result,meter,{simulated}){
 const e=dispatchEnvelope(envelope),a=result.asset;
 assetCheck(e.provider,a);
 requireIt(typeof simulated==='boolean'&&Buffer.isBuffer(result.bytes)&&result.bytes.length===a.bytes&&sha(result.bytes)===a.sha256,'handoff original invalid');
 if(e.provider==='flow'){
  requireIt(result.provider_job_id===remoteFlowId(e.request_id)&&typeof result.source_relative_path==='string'&&new RegExp('^'+remoteFlowId(e.request_id)+'/central-native-2k/native_2k/[A-Za-z0-9_-]{1,150}\\.png$').test(result.source_relative_path),'Flow source identity invalid');
 }
 // No arbitrary upstream body, URL, credential, or image bytes in this reply.
 // Reconstruct only allowed accounting fields. Actual costs are always unknown.
 const safeMeter=e.provider==='flow'?flowMeter():sanitizeMeter(meter,e);
 return {provider:e.provider,request_id:e.request_id,provider_request_id:e.provider==='flow'?result.provider_job_id:null,simulated,
  asset:{...a},...(e.provider==='flow'?{source_relative_path:result.source_relative_path}:{}),meter:safeMeter};
}
function sanitizeMeter(m,e){
 const u=m?.usage??{};
 const data=e.provider==='openai'?{usage:{input_tokens:u.input_tokens,output_tokens:u.output_tokens,total_tokens:u.total_tokens,input_tokens_details:{text_tokens:u.text_input_tokens,image_tokens:u.image_input_tokens}}}:{usageMetadata:{promptTokenCount:u.prompt_tokens,candidatesTokenCount:u.candidate_tokens,thoughtsTokenCount:u.thinking_tokens,totalTokenCount:u.total_tokens}};
 const est=usageEstimate(e.provider,data);
 // Recompute the conditional estimate from validated token counts; never
 // accept caller-provided estimates/actual costs or another currency.
 return {...est,usage_reservation_check:est.estimated_usage_cost_rounded_up_milli===null?'unknown':est.estimated_usage_cost_rounded_up_milli>e.reservation?'estimated_over_reservation':'within_local_reservation'};
}
export function readHandoff(root,envelope,reply,{simulated}){
 const e=dispatchEnvelope(envelope);
 objectKeys(reply,['provider','request_id','provider_request_id','simulated','asset','source_relative_path','meter']);
 requireIt(reply.provider===e.provider&&reply.request_id===e.request_id&&reply.simulated===simulated&&typeof simulated==='boolean','handoff identity or mode mismatch');
 assetCheck(e.provider,reply.asset);
 const a=reply.asset;
 requireIt(typeof root==='string'&&resolve(root)===root&&realpathSync(root)===root,'invalid read-only handoff root');
 const parts=[e.provider,e.request_id,a.file];let fd;
 try{
  fd=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  requireIt(realpathSync('/proc/self/fd/'+fd)===root,'handoff root changed');
  for(const p of parts.slice(0,-1)){
   const next=openSync('/proc/self/fd/'+fd+'/'+p,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
   closeSync(fd);fd=next;
  }
  const file=openSync('/proc/self/fd/'+fd+'/'+parts.at(-1),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  let b;
  try{
   const before=fstatSync(file);requireIt(before.isFile()&&before.nlink===1&&before.size===a.bytes,'handoff file invalid');
   b=Buffer.alloc(a.bytes);let n=0;
   while(n<b.length){const k=readSync(file,b,n,b.length-n,n);requireIt(k>0,'handoff truncated');n+=k;}
   const after=fstatSync(file);
   requireIt(after.size===before.size&&after.ino===before.ino&&after.mtimeMs===before.mtimeMs&&after.ctimeMs===before.ctimeMs&&sha(b)===a.sha256,'handoff changed or checksum mismatch');
   const info=imageInfo(b);requireIt(info.mime===a.mime_type&&info.width===a.width&&info.height===a.height,'handoff raster mismatch');
  }finally{closeSync(file);}
  const r={asset:{...a},bytes:b,...(e.provider==='flow'?{provider_job_id:reply.provider_request_id,source_relative_path:reply.source_relative_path}:{})};
  // Revalidate metadata and accounting, disregarding any forged cost fields.
  const checked=handoffMetadata(e,r,reply.meter,{simulated});
  requireIt(checked.provider_request_id===reply.provider_request_id,'provider request binding mismatch');
  return {result:r,meter:checked.meter};
 }finally{if(fd!==undefined)closeSync(fd);}
}
