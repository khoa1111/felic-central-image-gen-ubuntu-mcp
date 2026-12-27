import {createServer} from 'node:http';
import {CATALOG,providerKnown,safeStatus,safeFailure,ERROR_CODES,fail} from './policy.mjs';
import {verifyBearer} from './secrets.mjs';
import {createFixtureDispatcher,syntheticTransport} from './dispatcher.mjs';
const MAX_PEER_BYTES=16384, PEER_TIMEOUT_MS=22000;
const STATUS={not_authorized:401,scope_refused:403,provider_auth_failed:502,provider_throttled:429,provider_unavailable:502,redirect_refused:502,invalid_metadata:502,response_too_large:502,timeout:504,transport_failed:502,busy:429,rate_limited:429,offline_locked:503,not_found:404};
export const blocked=(error,provider)=>({...safeStatus(),...(providerKnown(provider)?{provider}:{}),result:'blocked',error:ERROR_CODES.includes(error)?error:'transport_failed'});
function send(res,obj){const status=obj.result==='blocked'?(STATUS[obj.error]??500):200;res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff','connection':'close'});res.end(JSON.stringify(obj));}
const safeModelStates=['present','not_listed','indeterminate'];
export function sanitizePeer(provider,body){
  // Reconstruct finite fields on each hop. Unrecognized/malformed output never
  // exits as raw provider/internal error, tokens, or arbitrary model IDs.
  if(!providerKnown(provider)||!body||body.provider!==provider||body.mode!==safeStatus().mode||body.simulated!==true||body.paid_enabled!==false||body.live_network!==false||body.credential_configured!==false||body.metadata_live_released!==false||body.paid_released!==false)return blocked('invalid_metadata',provider);
  if(body.result==='blocked')return blocked(ERROR_CODES.includes(body.error)?body.error:'invalid_metadata',provider);
  if(body.result!=='ok'||typeof body.catalog_page_complete!=='boolean'||!Array.isArray(body.models)||body.models.length!==CATALOG[provider].models.length)return blocked('invalid_metadata',provider);
  const models=[];
  for(const name of CATALOG[provider].models){
    const match=body.models.filter(x=>x?.model===name);
    if(match.length!==1||!safeModelStates.includes(match[0].metadata_presence))return blocked('invalid_metadata',provider);
    models.push({model:name,metadata_presence:match[0].metadata_presence});
  }
  return {...safeStatus(),provider,result:'ok',catalog_page_complete:body.catalog_page_complete,models};
}
export function makeRateGate({max=6,windowMs=60000,clock=()=>performance.now()}={}){
  if(!Number.isSafeInteger(max)||max<1||max>6||!Number.isSafeInteger(windowMs)||windowMs<1)fail('offline_locked');
  const calls=[];let busy=false;
  return Object.freeze({async run(task,provider){
    const t=clock();while(calls.length&&t-calls[0]>=windowMs)calls.shift();
    if(busy)return blocked('busy',provider);
    if(calls.length>=max)return blocked('rate_limited',provider);
    calls.push(t);busy=true;
    try{return await task();}catch(e){return blocked(safeFailure(e),provider);}finally{busy=false;}
  }});
}
function validNoBody(req){return !Object.hasOwn(req.headers,'transfer-encoding')&&(!Object.hasOwn(req.headers,'content-length')||req.headers['content-length']==='0');}
function bearer(req){return req.headersDistinct?.authorization?.length===1?req.headers.authorization:undefined;}
function routeProvider(path){return path==='/catalog/openai'?'openai':path==='/catalog/gemini'?'gemini':null;}
export async function peerCall(base,provider,auth){
  if(!providerKnown(provider)||typeof auth!=='string'||!/^Bearer [a-f0-9]{64}$/.test(auth))return blocked('not_authorized',provider);
  const signal=AbortSignal.timeout(PEER_TIMEOUT_MS);
  try{
    const r=await fetch(base+'/catalog/'+provider,{method:'POST',headers:{Authorization:auth,Accept:'application/json'},redirect:'error',signal});
    if(!r.body||!/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')??'')){await r.body?.cancel();return blocked('invalid_metadata',provider);}
    const reader=r.body.getReader();let length=0;const chunks=[];
    try{
      while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>MAX_PEER_BYTES){await reader.cancel();return blocked('response_too_large',provider);}chunks.push(Buffer.from(value));}
    }finally{reader.releaseLock();}
    const v=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,length)));
    return sanitizePeer(provider,v);
  }catch{return blocked(signal.aborted?'timeout':'transport_failed',provider);}
}
export function makeServer({role,operatorToken,internalToken,callWorker,callDispatcher,dispatcher=createFixtureDispatcher({transport:syntheticTransport}),gate=makeRateGate()}){
  if(!['openai','gemini','worker','dispatcher'].includes(role))fail('offline_locked');
  const gateway=providerKnown(role);
  if(gateway&&typeof callWorker!=='function'||role==='worker'&&(typeof callDispatcher!=='function'||!verifyBearer('Bearer '+operatorToken,operatorToken)||!verifyBearer('Bearer '+internalToken,internalToken)||operatorToken===internalToken)||role==='dispatcher'&&!verifyBearer('Bearer '+internalToken,internalToken))fail('offline_locked');
  const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000,keepAliveTimeout:1000},async(req,res)=>{
    try{
      if(!validNoBody(req))return send(res,blocked('scope_refused'));
      if(req.method==='GET'&&req.url==='/health')return send(res,{...safeStatus(),service:role,result:'ok'});
      // This is deliberately a diagnostic API, NOT an active MCP connector.
      // No generation, edit, quote, references, proxy, arbitrary URL or upload.
      if(req.method!=='POST')return send(res,blocked('scope_refused'));
      if(gateway){
        if(req.url!=='/diagnostics/catalog')return send(res,blocked('scope_refused',role));
        const auth=bearer(req);
        if(typeof auth!=='string'||!/^Bearer [a-f0-9]{64}$/.test(auth))return send(res,blocked('not_authorized',role));
        return send(res,sanitizePeer(role,await gate.run(()=>callWorker(role,auth),role)));
      }
      const p=routeProvider(req.url);
      if(!p)return send(res,blocked('scope_refused'));
      if(role==='worker'){
        if(!verifyBearer(bearer(req),operatorToken))return send(res,blocked('not_authorized',p));
        return send(res,sanitizePeer(p,await gate.run(()=>callDispatcher(p,'Bearer '+internalToken),p)));
      }
      if(!verifyBearer(bearer(req),internalToken))return send(res,blocked('not_authorized',p));
      return send(res,sanitizePeer(p,await gate.run(()=>dispatcher.dispatch({provider:p,operation:'list_models'}),p)));
    }catch{if(!res.headersSent)send(res,blocked('transport_failed'));else res.destroy();}
  });
  server.maxConnections=32;
  server.on('clientError',(_err,socket)=>socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n'));
  server.on('checkContinue',(_req,res)=>send(res,blocked('scope_refused')));
  server.on('upgrade',(_req,socket)=>socket.destroy());
  return server;
}
