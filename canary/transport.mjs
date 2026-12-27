// Fixed one-shot generation endpoints only. No redirect/fallback, upload,
// proxy, URL/header/body supplied by an MCP caller, or automatic retry.
import https from 'node:https';
import {rootCertificates,checkServerIdentity} from 'node:tls';
import {Readable} from 'node:stream';
import {target,checkedPin,guardedStartup,pinFor,reportBase,MAX_RESPONSE_BYTES,TIMEOUT_MS,fail,safeError} from './policy.mjs';
import {extractFinal} from './storage.mjs';
export function buildRequest(provider,pin,credential,signal){
 const t=target(provider),ip=checkedPin(pin,provider).ipv4;
 if(typeof credential!=='string'||! /^[!-~]{16,2048}$/.test(credential)||!(signal instanceof AbortSignal))fail('credential_unavailable');
 const body=Buffer.from(t.body);
 const headers={Host:t.host,Accept:'application/json','Accept-Encoding':'identity','Content-Type':'application/json','Content-Length':String(body.length),...(provider==='openai'?{Authorization:'Bearer '+credential}:{'x-goog-api-key':credential})};
 return {options:{protocol:'https:',hostname:ip,family:4,port:443,path:t.path,method:'POST',servername:t.host,rejectUnauthorized:true,checkServerIdentity:(_host,cert)=>checkServerIdentity(t.host,cert),minVersion:'TLSv1.2',ca:rootCertificates,agent:false,headers,signal,maxHeaderSize:16384},body};
}
function httpsOnce({options,body}){
 return new Promise((resolve,reject)=>{
  const req=https.request(options,res=>{
   try{
    const h=new Headers();
    for(const [k,v] of Object.entries(res.headers))if(v!==undefined)h.set(k,Array.isArray(v)?v.join(', '):v);
    const status=res.statusCode;
    if([204,205,304].includes(status)){res.destroy();resolve(new Response(null,{status,headers:h}));}
    else resolve(new Response(Readable.toWeb(res),{status,headers:h}));
   }catch{res.destroy();reject(new Error('response unavailable'));}
  });
  req.on('error',()=>reject(new Error('transport failed')));
  req.end(body);
 });
}
export function nativeDispatcher(provider,pin,credential){
 const scope=guardedStartup(process.env),actual=pinFor(provider),given=checkedPin(pin,provider);
 if(scope.provider!==provider||scope.mode!=='live'||actual.ipv4!==given.ipv4||actual.created_ms!==given.created_ms)fail('startup_locked');
 let used=false;
 return async signal=>{
  if(used)fail('scope_refused');
  used=true;
  // Recheck scope and mounted pin; never trust caller options.
  const s=guardedStartup(process.env),p=pinFor(provider);
  if(s.provider!==provider||s.mode!=='live'||p.ipv4!==actual.ipv4||p.created_ms!==actual.created_ms)fail('startup_locked');
  return httpsOnce(buildRequest(provider,p,credential,signal));
 };
}
async function discard(res){try{await res.body?.cancel();}catch{}}
async function bodyJson(res,signal,limit){
 if(!(res instanceof Response))fail('invalid_response');
 if(res.status>=300&&res.status<400){await discard(res);fail('redirect_refused');}
 if(res.status!==200){await discard(res);fail([401,403].includes(res.status)?'provider_auth_failed':res.status===429?'provider_throttled':'provider_rejected');}
 const type=res.headers.get('content-type')??'',encoding=res.headers.get('content-encoding'),n=res.headers.get('content-length');
 if(!/^application\/json(?:\s*;|$)/i.test(type)||(encoding&&encoding.toLowerCase()!=='identity')||!res.body){await discard(res);fail('invalid_response');}
 if(n!==null&&(!/^\d+$/.test(n)||Number(n)>limit)){await discard(res);fail('response_too_large');}
 const r=res.body.getReader(),chunks=[];let bytes=0;
 const abort=()=>r.cancel().catch(()=>{});
 signal.addEventListener('abort',abort,{once:true});
 try{
  for(;;){
   if(signal.aborted)fail('timeout');
   const {value,done}=await r.read();if(signal.aborted)fail('timeout');if(done)break;
   bytes+=value.byteLength;
   if(bytes>limit){await r.cancel();fail('response_too_large');}
   chunks.push(Buffer.from(value));
  }
  let data;try{data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,bytes)));}catch{fail('invalid_response');}
  if(!data||typeof data!=='object'||Array.isArray(data))fail('invalid_response');
  return data;
 }finally{signal.removeEventListener('abort',abort);r.releaseLock();}
}
function usage(provider,data){
 const safe=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000?n:null;
 if(provider==='openai'){
  const u=data.usage??{},d=u.input_tokens_details??{};
  return {input_tokens:safe(u.input_tokens),output_tokens:safe(u.output_tokens),total_tokens:safe(u.total_tokens),text_input_tokens:safe(d.text_tokens),image_input_tokens:safe(d.image_tokens)};
 }
 const u=data.usageMetadata??{};
 return {prompt_tokens:safe(u.promptTokenCount),candidate_tokens:safe(u.candidatesTokenCount),thinking_tokens:safe(u.thoughtsTokenCount),total_tokens:safe(u.totalTokenCount)};
}
// Test harness injects a synthetic transport and persistence callbacks. Production
// main uses only nativeDispatcher plus a persistent exclusive attempt record.
export async function runOne({provider,dispatch,reserve,save,simulated=true,timeoutMs=TIMEOUT_MS,maxBytes=MAX_RESPONSE_BYTES}){
 const base=reportBase(provider,simulated);
 let timer,attempts=0,httpStatus=null,asset=null,measuredUsage=null;
 if(typeof dispatch!=='function'||typeof reserve!=='function'||typeof save!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>TIMEOUT_MS||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX_RESPONSE_BYTES)return {...base,result:'blocked',error:'scope_refused',generation_attempts:0};
 const control=new AbortController();
 try{
  await reserve(); // before any possible provider attempt, conservative on crash
  const run=async()=>{
   attempts=1;
   const res=await dispatch(control.signal);
   if(control.signal.aborted){if(res instanceof Response)await discard(res);fail('timeout');}
   if(res instanceof Response)httpStatus=res.status;
   const data=await bodyJson(res,control.signal,maxBytes);
   measuredUsage=usage(provider,data);
   const result=extractFinal(provider,data);
   if(control.signal.aborted)fail('timeout');
   await save(result.asset,result.bytes);
   asset=result.asset;
   return {...base,result:asset.native_dimension_match?'ok':'dimension_mismatch',generation_attempts:attempts,http_status:httpStatus,asset,usage:measuredUsage};
  };
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{control.abort();reject(new Error('deadline'));},timeoutMs);});
  return await Promise.race([run(),deadline]);
 }catch(e){
  return {...base,result:'blocked',error:control.signal.aborted?'timeout':safeError(e),generation_attempts:attempts,http_status:httpStatus,asset,usage:measuredUsage};
 }finally{clearTimeout(timer);}
}
