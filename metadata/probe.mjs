import https from 'node:https';
import {rootCertificates,checkServerIdentity} from 'node:tls';
import {Readable} from 'node:stream';
import {CATALOG,assertEndpoint,providerKnown,validatePins,flags,fail,safeError,MAX_METADATA_BYTES,TIMEOUT_MS} from './policy.mjs';
import {summarizeCatalog} from '../connectivity/dispatcher.mjs';
import {liveStartup,loadPin} from './guard.mjs';
// Exactly ONE call. No auto retry, pagination, upload, generation, arbitrary URL,
// proxy, caller headers, or body. Only known manifest fields leave the process.
async function discard(res){try{await res.body?.cancel();}catch{}}
async function readJson(res,limit,signal){
  if(!(res instanceof Response))fail('invalid_metadata');
  if(res.status>=300&&res.status<400){await discard(res);fail('redirect_refused');}
  if(res.status!==200){await discard(res);fail([401,403].includes(res.status)?'provider_auth_failed':res.status===429?'provider_throttled':'provider_unavailable');}
  const type=res.headers.get('content-type')??'',n=res.headers.get('content-length'),enc=res.headers.get('content-encoding');
  if(!/^application\/json(?:\s*;|$)/i.test(type)||enc&&enc.toLowerCase()!=='identity'||!res.body){await discard(res);fail('invalid_metadata');}
  if(n!==null&&(!/^\d+$/.test(n)||Number(n)>limit)){await discard(res);fail('response_too_large');}
  const reader=res.body.getReader(),chunks=[];let bytes=0;
  const abort=()=>reader.cancel().catch(()=>{});
  signal.addEventListener('abort',abort,{once:true});
  try{
    for(;;){
      if(signal.aborted)fail('timeout');
      const {value,done}=await reader.read();
      if(signal.aborted)fail('timeout');
      if(done)break;
      bytes+=value.byteLength;if(bytes>limit){await reader.cancel();fail('response_too_large');}
      chunks.push(Buffer.from(value));
    }
    try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,bytes)));}
    catch{fail('invalid_metadata');}
  }finally{signal.removeEventListener('abort',abort);reader.releaseLock();}
}
export function buildRequest(provider,pin,credential,signal){
  pin=validatePins(pin,provider);
  if(typeof credential!=='string'||credential.length<16||credential.length>2048||/[^\x21-\x7e]/.test(credential)||!(signal instanceof AbortSignal))fail('credential_unavailable');
  const url=assertEndpoint(provider,CATALOG[provider].url,'GET');
  const headers={Accept:'application/json','Accept-Encoding':'identity',Host:url.hostname,...(provider==='openai'?{Authorization:'Bearer '+credential}:{'x-goog-api-key':credential})};
  // Fixed vetted IPv4 address: no DNS lookup or alternate-address fallback
  // during the probe. TLS hostname verification/SNI remain provider FQDN.
  return {protocol:'https:',hostname:pin.ipv4,port:443,path:url.pathname,method:'GET',servername:url.hostname,rejectUnauthorized:true,checkServerIdentity:(_host,cert)=>checkServerIdentity(url.hostname,cert),minVersion:'TLSv1.2',ca:rootCertificates,agent:false,family:4,headers,signal,maxHeaderSize:16384};
}
function nativeHttps(options){
  return new Promise((resolve,reject)=>{
    const req=https.request(options,res=>{
      try{
        const headers=new Headers();
        for(const [k,v] of Object.entries(res.headers)){if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(', '):v);}
        const status=res.statusCode;if([204,205,304].includes(status)){res.destroy();resolve(new Response(null,{status,headers}));return;}
        resolve(new Response(Readable.toWeb(res),{status,headers}));
      }catch{res.destroy();reject(new Error('transport failed'));}
    });
    req.on('error',()=>reject(new Error('transport failed')));req.end();
  });
}
export function createNativeTransport(provider,pin,credential){
  // Independent activation gate, and the selected IP must equal the mounted
  // immutable pin used by the namespace guard. Rebuild the outbound options
  // rather than trusting the caller's transport options/headers.
  if(liveStartup(process.env)!==provider||process.env.FELIC_GUARD_ONLY!=='false')fail('startup_locked');
  const actual=loadPin(provider),given=validatePins(pin,provider);
  if(actual.ipv4!==given.ipv4||actual.created_ms!==given.created_ms)fail('pin_invalid');
  let used=false;
  return async request=>{
    if(used)fail('scope_refused');
    used=true;
    const options=buildRequest(provider,{version:1,...actual},credential,request?.signal);
    return nativeHttps(options);
  };
}
export async function runProbe({provider,pin,credential,transport,simulated=true,timeoutMs=TIMEOUT_MS,maxBytes=MAX_METADATA_BYTES}){
  if(!providerKnown(provider)||typeof transport!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>TIMEOUT_MS||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX_METADATA_BYTES)return {...flags(simulated),result:'blocked',error:'scope_refused',metadata_attempts:0};
  const controller=new AbortController();let timer,attempted=0;
  try{
    const request=buildRequest(provider,pin,credential,controller.signal);
    const doCall=async()=>{
      attempted=1;
      const res=await transport(request);
      if(controller.signal.aborted){if(res instanceof Response)await discard(res);fail('timeout');}
      const data=await readJson(res,maxBytes,controller.signal);
      try{return summarizeCatalog(provider,data);}catch{fail('invalid_metadata');}
    };
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('timeout'));},timeoutMs);});
    const result=await Promise.race([doCall(),deadline]);
    return {...flags(simulated),provider,result:'ok',metadata_attempts:attempted,credential_configured:!simulated,...result};
  }catch(e){return {...flags(simulated),provider,result:'blocked',metadata_attempts:attempted,credential_configured:!simulated,error:controller.signal.aborted?'timeout':safeError(e)};}
  finally{clearTimeout(timer);}
}
