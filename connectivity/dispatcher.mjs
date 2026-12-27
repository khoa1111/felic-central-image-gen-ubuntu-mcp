import {CATALOG,assertEndpoint,assertIntent,fail,safeFailure,safeStatus,MAX_METADATA_BYTES,TIMEOUT_MS} from './policy.mjs';
async function cancel(res){try{await res.body?.cancel();}catch{}}
async function boundedJson(res,limit,signal){
  if(!(res instanceof Response))fail('invalid_metadata');
  const type=res.headers.get('content-type')??'',length=res.headers.get('content-length');
  if(!/^application\/json(?:\s*;|$)/i.test(type)){await cancel(res);fail('invalid_metadata');}
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit)){await cancel(res);fail('response_too_large');}
  if(!res.body)fail('invalid_metadata');
  const reader=res.body.getReader(),chunks=[];let n=0;
  const abort=()=>{reader.cancel().catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  try{
    while(true){if(signal.aborted)fail('timeout');const {done,value}=await reader.read();if(signal.aborted)fail('timeout');if(done)break;
      n+=value.byteLength;if(n>limit){await reader.cancel();fail('response_too_large');}chunks.push(Buffer.from(value));}
    const text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,n));
    return JSON.parse(text);
  }catch(e){if(signal.aborted)fail('timeout');if(e?.code==='response_too_large')throw e;fail('invalid_metadata');}
  finally{signal.removeEventListener('abort',abort);reader.releaseLock();}
}
export function summarizeCatalog(provider,data){
  const expected=CATALOG[provider].models,list=provider==='openai'?data?.data:data?.models;
  if(!data||typeof data!=='object'||Array.isArray(data)||!Array.isArray(list)||list.length>10000)fail('invalid_metadata');
  if(provider==='openai'&&data.object!=='list')fail('invalid_metadata');
  // Unknown pagination means unmatched models are indeterminate, never unavailable.
  let complete=false;
  if(provider==='openai'){
    if(Object.hasOwn(data,'has_more')&&typeof data.has_more!=='boolean')fail('invalid_metadata');
    complete=data.has_more===false;
  }else{
    if(Object.hasOwn(data,'nextPageToken')&&typeof data.nextPageToken!=='string')fail('invalid_metadata');
    complete=!data.nextPageToken;
  }
  const ids=new Set();
  for(const model of list){
    const id=provider==='openai'?model?.id:model?.name;
    if(typeof id!=='string'||id.length>256)fail('invalid_metadata');
    if(provider==='openai'&&model.object!=='model')fail('invalid_metadata');
    if(provider==='gemini'&&!id.startsWith('models/'))fail('invalid_metadata');
    ids.add(provider==='gemini'?id.slice(7):id);
  }
  // Only return identifiers from our own immutable catalog; discard provider
  // descriptions, keys, account info, unknown IDs, headers and error bodies.
  return {catalog_page_complete:complete,models:expected.map(model=>({model,metadata_presence:ids.has(model)?'present':complete?'not_listed':'indeterminate'})),generation_entitlement_verified:false,price_verified:false};
}
export function createFixtureDispatcher({transport,timeoutMs=TIMEOUT_MS,maxBytes=MAX_METADATA_BYTES}){
  if(typeof transport!=='function'||!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>TIMEOUT_MS||!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX_METADATA_BYTES)fail('offline_locked');
  let inFlight=false;
  return Object.freeze({async dispatch(intent){
    let provider;try{provider=assertIntent(intent);}catch(e){return {...safeStatus(),result:'blocked',error:safeFailure(e)};}
    if(inFlight)return {...safeStatus(),provider,result:'blocked',error:'busy'};
    inFlight=true;
    const controller=new AbortController();
    let timer;
    try{
      const run=async()=>{
        const url=CATALOG[provider].url;assertEndpoint(provider,url,'GET');
        // Synthetic-only built-in markers, never actual provider keys.
        const headers=provider==='openai'?{Authorization:'Bearer fixture-only-openai',Accept:'application/json'}:{'x-goog-api-key':'fixture-only-gemini',Accept:'application/json'};
        const res=await transport(provider,url,{method:'GET',headers,redirect:'error',signal:controller.signal});
        if(controller.signal.aborted){if(res instanceof Response)await cancel(res);fail('timeout');}
        if(!(res instanceof Response))fail('invalid_metadata');
        if(res.status>=300&&res.status<400){await cancel(res);fail('redirect_refused');}
        if(res.status!==200){await cancel(res);fail([401,403].includes(res.status)?'provider_auth_failed':res.status===429?'provider_throttled':'provider_unavailable');}
        return summarizeCatalog(provider,await boundedJson(res,maxBytes,controller.signal));
      };
      const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('deadline'));},timeoutMs);});
      const result=await Promise.race([run(),deadline]);
      return {...safeStatus(),provider,result:'ok',...result};
    }catch(e){return {...safeStatus(),provider,result:'blocked',error:controller.signal.aborted?'timeout':safeFailure(e)};}
    finally{clearTimeout(timer);inFlight=false;}
  }});
}
export function syntheticTransport(provider,url,init){
  assertEndpoint(provider,url,init.method);
  if(init.body!==undefined||init.redirect!=='error'||init.signal.aborted)fail('scope_refused');
  if(provider==='openai'){
    if(init.headers.Authorization!=='Bearer fixture-only-openai'||Object.hasOwn(init.headers,'x-goog-api-key'))fail('scope_refused');
    return Response.json({object:'list',has_more:false,data:CATALOG.openai.models.map(id=>({object:'model',id}))});
  }
  if(init.headers['x-goog-api-key']!=='fixture-only-gemini'||Object.hasOwn(init.headers,'Authorization'))fail('scope_refused');
  return Response.json({models:CATALOG.gemini.models.map(id=>({name:'models/'+id}))});
}
