// Provider-request serialization and validation, independent from network access.
import { OPENAI_MODELS,GEMINI_MODEL,MAX_REFERENCE_BYTES,MAX_TOTAL_REFERENCE_BYTES,MAX_REFS,MIMES,requireIt,now,validateParams,objectKeys } from './catalog.mjs';
import { imageInfo } from '../runtime/storage.mjs';
import { createHash } from 'node:crypto';
const OPENAI='https://api.openai.com', GOOGLE='https://generativelanguage.googleapis.com';
const MAX_JSON=64_000_000, MAX_META=1_000_000;
const GEMINI_UPLOAD_PATH='/upload/v1beta/files';
const sha=b=>createHash('sha256').update(b).digest('hex');
export const LIVE_TRANSPORT_RELEASED=false; // deliberately code-locked; Phase 5B requires review and a new release.
export function assertEndpoint(provider,url,method,operation){
  let u;try{u=new URL(url);}catch{throw Error('invalid provider endpoint');}
  requireIt(typeof url==='string'&&u.href===url&&u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash,'noncanonical provider endpoint');
  if(provider==='openai'){
    requireIt(u.origin===OPENAI&&method==='POST'&&!u.search&&((operation==='generate'&&u.pathname==='/v1/images/generations')||(operation==='edit'&&u.pathname==='/v1/images/edits')),'OpenAI endpoint refused');
  }else if(provider==='gemini'){
    const upload=u.pathname===GEMINI_UPLOAD_PATH&&u.searchParams.has('upload_id')&&u.searchParams.getAll('upload_id').length===1&&u.searchParams.getAll('upload_protocol').length<=1&&(!u.searchParams.has('upload_protocol')||u.searchParams.get('upload_protocol')==='resumable')&&[...u.searchParams.keys()].every(k=>['upload_id','upload_protocol'].includes(k))&&u.searchParams.get('upload_id').length<=2048;
    requireIt(u.origin===GOOGLE&&method==='POST'&&((operation==='upload_start'&&u.pathname===GEMINI_UPLOAD_PATH&&!u.search)||(operation==='upload_finish'&&upload)||(operation==='generate'&&u.pathname==='/v1beta/models/'+GEMINI_MODEL+':generateContent'&&!u.search)),'Gemini endpoint refused');
  }else throw Error('provider not allowed');
  return u;
}
export async function boundedResponse(res,limit){
  requireIt(res instanceof Response,'invalid provider response');
  const h=res.headers.get('content-length');
  if(h!==null&&(!/^\d+$/.test(h)||Number(h)>limit)){await res.body?.cancel();throw Error('provider response over size limit');}
  requireIt(res.body,'provider response has no body');
  const reader=res.body.getReader();let n=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>limit){await reader.cancel();throw Error('provider response over size limit');}chunks.push(Buffer.from(value));}return Buffer.concat(chunks,n);}
  finally{reader.releaseLock();}
}
async function jsonResponse(res,limit){
  const bytes=await boundedResponse(res,limit);
  let data;try{data=JSON.parse(bytes.toString('utf8'));}catch{throw Error('provider response not valid JSON');}
  requireIt(data&&typeof data==='object'&&!Array.isArray(data),'provider JSON shape invalid');
  return {bytes,data};
}
export class ProviderFailure extends Error{
  constructor(status,requestId=null){super('provider HTTP '+status);this.status=status;this.requestId=requestId;}
}
function requestId(res){const id=res.headers.get('x-request-id');return id&&/^[A-Za-z0-9_.:-]{1,200}$/.test(id)?id:null;}
function validateRefs(refs){
  requireIt(Array.isArray(refs)&&refs.length<=MAX_REFS,'too many references');
  let total=0;
  for(const r of refs){requireIt(Buffer.isBuffer(r.bytes)&&r.bytes.length>0&&r.bytes.length<=MAX_REFERENCE_BYTES&&MIMES.includes(r.mime)&&imageInfo(r.bytes).mime===r.mime&&sha(r.bytes)===r.sha256,'reference changed or invalid');total+=r.bytes.length;}
  requireIt(total<=MAX_TOTAL_REFERENCE_BYTES,'reference aggregate exceeds limit');
}
function geminiFile(f,mime,size){
  requireIt(f&&f.state==='ACTIVE'&&f.mimeType===mime&&Number(f.sizeBytes)===size&&typeof f.uri==='string','Gemini file not active or mismatched');
  const u=new URL(f.uri);
  requireIt(u.origin===GOOGLE&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&/^\/v1beta\/files\/[A-Za-z0-9_-]{1,128}$/.test(u.pathname),'Gemini file URI refused');
  const expiry=Math.floor(Date.parse(f.expirationTime)/1000);
  requireIt(Number.isSafeInteger(expiry)&&expiry>now()+600,'Gemini file expiry unavailable or too soon');
  return {uri:u.href,mime,size,exp:Math.min(expiry-600,now()+47*3600)};
}
// This function is NOT usable in Phase 5A; no env setting can unlock it.
export function createLiveHttpsDispatch(){
  requireIt(LIVE_TRANSPORT_RELEASED,'Phase 5A live HTTPS transport locked; separate reviewed release required');
  return async(url,init)=>globalThis.fetch(url,{...init,redirect:'error'});
}
export function makeProviderWire({provider,dispatch,apiKey,cache={get:async()=>null,set:async()=>{}},timeoutMs=300_000}){
  requireIt(['openai','gemini'].includes(provider)&&typeof dispatch==='function'&&typeof apiKey==='string'&&apiKey.length>0,'invalid provider wire config');
  requireIt(Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=600_000,'invalid timeout');
  async function send(operation,url,init,limit=MAX_JSON){
    assertEndpoint(provider,url,'POST',operation);
    const res=await dispatch(url,{...init,method:'POST',redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
    requireIt(res instanceof Response,'invalid provider response');
    if(res.status>=300&&res.status<400){await res.body?.cancel();throw Error('provider redirect refused');}
    if(!res.ok){const id=requestId(res);await res.body?.cancel();throw new ProviderFailure(res.status,id);}
    if(operation==='upload_start')return res;
    return {...await jsonResponse(res,limit),requestId:requestId(res)};
  }
  const headers={'Content-Type':'application/json',...(provider==='openai'?{Authorization:'Bearer '+apiKey}:{'x-goog-api-key':apiKey})};
  async function upload(ref){
    const cached=await cache.get(ref.sha256);
    if(cached&&cached.exp>now()+600){
      // Never trust persisted cache to introduce arbitrary provider endpoints.
      const u=new URL(cached.uri);
      if(u.origin===GOOGLE&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&/^\/v1beta\/files\/[A-Za-z0-9_-]{1,128}$/.test(u.pathname)&&cached.mime===ref.mime&&cached.size===ref.bytes.length)return cached;
    }
    const start=await send('upload_start',GOOGLE+GEMINI_UPLOAD_PATH,{headers:{...headers,'X-Goog-Upload-Protocol':'resumable','X-Goog-Upload-Command':'start','X-Goog-Upload-Header-Content-Length':String(ref.bytes.length),'X-Goog-Upload-Header-Content-Type':ref.mime},body:JSON.stringify({file:{display_name:'felic-'+ref.sha256.slice(0,16)}})});
    const url=start.headers.get('x-goog-upload-url');await start.body?.cancel();
    // Upload capability is provider supplied, but URL is still tightly allowlisted; don't attach API key to it.
    assertEndpoint('gemini',url,'POST','upload_finish');
    const {data}=await send('upload_finish',url,{headers:{'Content-Length':String(ref.bytes.length),'X-Goog-Upload-Offset':'0','X-Goog-Upload-Command':'upload, finalize'},body:ref.bytes},MAX_META);
    const f=geminiFile(data.file,ref.mime,ref.bytes.length);await cache.set(ref.sha256,f);return f;
  }
  return Object.freeze({async generate(params,refs=[]){
    validateRefs(refs);
    const keys=provider==='openai'?['model','prompt','size','quality','complexity','background','output_format','n']:['model','prompt','resolution','aspect_ratio'];
    objectKeys(params,keys);
    const checked={...params};delete checked.n;
    validateParams(provider,{...checked,request_id:'wire-validate-001',approved_reservation_usd:0.005},{min:1,max:1000});
    if(provider==='openai'){
      requireIt(OPENAI_MODELS.includes(params.model)&&params.n===1,'unsupported OpenAI request');
      if(!refs.length)return send('generate',OPENAI+'/v1/images/generations',{headers,body:JSON.stringify(params)});
      // Direct binary multipart. No local /source URL or public reference server.
      const form=new FormData();for(const [k,v] of Object.entries(params))form.append(k,String(v));
      // Multipart API example uses image[]; provider receives bytes, not URL.
      for(const r of refs)form.append('image[]',new Blob([r.bytes],{type:r.mime}),r.sha256.slice(0,16)+'.'+imageInfo(r.bytes).ext);
      return send('edit',OPENAI+'/v1/images/edits',{headers:{Authorization:'Bearer '+apiKey},body:form});
    }
    requireIt(params.model===GEMINI_MODEL,'unsupported Gemini request');
    const files=[];for(const ref of refs)files.push(await upload(ref));
    return send('generate',GOOGLE+'/v1beta/models/'+GEMINI_MODEL+':generateContent',{headers,body:JSON.stringify({contents:[{parts:[...files.map(f=>({fileData:{mimeType:f.mime,fileUri:f.uri}})),{text:params.prompt}]}],generationConfig:{responseModalities:['IMAGE'],imageConfig:{aspectRatio:params.aspect_ratio,imageSize:params.resolution}}})});
  }});
}
