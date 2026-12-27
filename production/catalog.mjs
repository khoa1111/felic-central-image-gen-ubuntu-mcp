// Current provider contracts; account access, actual charges and image dimensions require Phase 5B verification.
export const OPENAI_MODELS=Object.freeze(['gpt-image-2.6-sunburst','gpt-image-2.6-flare','gpt-image-2.5-sunburst','gpt-image-2.5-flare']);
export const GEMINI_MODEL='gemini-nano-banana-3';
export const RATIOS=Object.freeze(['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9']);
export const RESOLUTIONS=Object.freeze(['1K','2K','4K']);
export const MIMES=Object.freeze(['image/png','image/jpeg','image/webp']);
export const MAX_REFERENCE_BYTES=20_000_000, MAX_TOTAL_REFERENCE_BYTES=80_000_000, MAX_REFS=14;
export const ID=/^[A-Za-z0-9_-]{12,100}$/, PROJECT=/^[A-Za-z0-9_-]{1,64}$/;
export const SHA=/^[a-f0-9]{64}$/;
export const now=()=>Math.floor(Date.now()/1000);
export const day=()=>new Date(Date.now()+7*3600000).toISOString().slice(0,10);
export function requireIt(ok,msg){if(!ok)throw Error(msg);}
export function objectKeys(value,allowed){requireIt(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>allowed.includes(k)),'unexpected input field');}
export function milli(usd){
  requireIt(typeof usd==='number'&&Number.isFinite(usd)&&usd>0&&usd<=1e6,'invalid reservation');
  const scaled=usd*1000, rounded=Math.round(scaled);
  requireIt(Math.abs(scaled-rounded)<1e-7&&Number.isSafeInteger(rounded)&&rounded>=1,'reservation must use positive USD increments of 0.001');
  return rounded;
}
export function parsePolicy(value,provider){
  objectKeys(value,['version','approved_for_live','providers']);
  requireIt(typeof value.version==='string'&&value.version.length<=100&&value.approved_for_live===false,'Phase 5A requires unapproved staging policy');
  objectKeys(value.providers,['gemini','openai']);
  const p=value.providers[provider];
  objectKeys(p,['daily_max_jobs','daily_max_reservation_usd','min_job_reservation_usd','max_job_reservation_usd','max_batch_jobs']);
  const {daily_max_jobs,max_batch_jobs}=p;
  requireIt(Number.isSafeInteger(daily_max_jobs)&&daily_max_jobs>0&&daily_max_jobs<=1000&&Number.isSafeInteger(max_batch_jobs)&&max_batch_jobs>0&&max_batch_jobs<=50&&max_batch_jobs<=daily_max_jobs,'invalid job limits');
  const daily=milli(p.daily_max_reservation_usd),min=milli(p.min_job_reservation_usd),max=milli(p.max_job_reservation_usd);
  requireIt(min<=max&&max<=daily,'invalid reservation limits');
  return Object.freeze({version:value.version,maxJobs:daily_max_jobs,maxBatch:max_batch_jobs,daily,min,max});
}
export function validSize(s){
  const m=typeof s==='string'&&/^(\d{3,4})x(\d{3,4})$/.exec(s);
  if(!m)return false;
  const w=Number(m[1]),h=Number(m[2]);
  return w%16===0&&h%16===0&&Math.max(w,h)<=3840&&Math.max(w,h)/Math.min(w,h)<=3&&w*h>=655360&&w*h<=8294400;
}
export function validateParams(provider,item,policy){
  const common=['request_id','prompt','reference_ids','previous_request_id','approved_reservation_usd'];
  objectKeys(item,[...common,...(provider==='openai'?['model','size','quality','complexity','background','output_format']:['model','resolution','aspect_ratio'])]);
  requireIt(typeof item.request_id==='string'&&ID.test(item.request_id),'invalid request ID');
  requireIt(typeof item.prompt==='string'&&!!item.prompt.trim()&&item.prompt.length<=(provider==='openai'?32000:4000),'invalid prompt');
  const reservation=milli(item.approved_reservation_usd);
  requireIt(reservation>=policy.min&&reservation<=policy.max,'reservation outside configured local per-job limits');
  const reference_ids=item.reference_ids??[];
  requireIt(Array.isArray(reference_ids)&&reference_ids.length<=MAX_REFS&&new Set(reference_ids).size===reference_ids.length&&reference_ids.every(x=>typeof x==='string'&&ID.test(x)),'invalid reference IDs');
  const previous_request_id=item.previous_request_id??null;
  requireIt(previous_request_id===null||(typeof previous_request_id==='string'&&ID.test(previous_request_id)&&reference_ids.length===0),'invalid previous request or mixed reference modes');
  if(provider==='gemini'){
    const model=item.model??GEMINI_MODEL;
    requireIt(model===GEMINI_MODEL&&RESOLUTIONS.includes(item.resolution)&&RATIOS.includes(item.aspect_ratio),'invalid Gemini model/resolution/aspect ratio (8K disabled)');
    return {id:item.request_id,reservation,reference_ids,previous_request_id,params:{model,prompt:item.prompt,resolution:item.resolution,aspect_ratio:item.aspect_ratio}};
  }
  const {model,size,quality}=item,complexity=item.complexity??'high',background=item.background??'opaque',output_format=item.output_format??'png';
  requireIt(OPENAI_MODELS.includes(model)&&validSize(size)&&['low','medium','high','xhigh','max'].includes(quality)&&['low','medium','high'].includes(complexity)&&['auto','opaque','transparent'].includes(background)&&['png','jpeg','webp'].includes(output_format)&&!(background==='transparent'&&output_format==='jpeg'),'invalid OpenAI model/size/quality/format');
  return {id:item.request_id,reservation,reference_ids,previous_request_id,params:{model,prompt:item.prompt,size,quality,complexity,background,output_format,n:1}};
}
