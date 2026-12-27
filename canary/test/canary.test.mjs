import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,readFileSync,readdirSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildRequest,runOne,nativeDispatcher} from '../transport.mjs';
import {assertStartup,TARGETS,APPROVAL,TOTAL_MILLI} from '../policy.mjs';
import {extractFinal,privateDirectory,guardWrite,reserveAttempt,storeOriginal,storeManifest} from '../storage.mjs';
const pin=provider=>({version:1,provider,ipv4:'8.8.8.8',created_ms:Date.now()});
const key='synthetic-test-credential-not-a-real-key';
const env={FELIC_CANARY_PROVIDER:'gemini',FELIC_CANARY_APPROVAL:APPROVAL,FELIC_CANARY_MODE:'guard',FELIC_PAID_ENABLED:'false',FELIC_LIVE_NETWORK:'canary-guard'};
const json=x=>Response.json(x);
// Synthetic PNG header fixture for exact dimension checks only, never deliver
// as an image. Real full-image decode is independently checked on Ubuntu.
function fakePng(width,height){
 const b=Buffer.alloc(32);Buffer.from([137,80,78,71,13,10,26,10]).copy(b);
 b.writeUInt32BE(13,8);b.write('IHDR',12);b.writeUInt32BE(width,16);b.writeUInt32BE(height,20);return b;
}
function data(provider,w=TARGETS[provider].width,h=TARGETS[provider].height){
 const b64=fakePng(w,h).toString('base64');
 return provider==='openai'?{data:[{b64_json:b64}],usage:{input_tokens:10,output_tokens:20,total_tokens:30,secret:key}}:{candidates:[{content:{parts:[{thought:true,inlineData:{mimeType:'image/png',data:b64}},{inlineData:{mimeType:'image/png',data:b64}}]}}],usageMetadata:{promptTokenCount:12,candidatesTokenCount:3780,thoughtsTokenCount:20,secret:key}};
}
test('fixed scope, exact POST destinations and request bodies, no credential in body or alternate URL',()=>{
 assert.equal(TARGETS.gemini.reservation_milli+TARGETS.openai.reservation_milli,TOTAL_MILLI);
 for(const provider of ['gemini','openai']){
  const t=TARGETS[provider],r=buildRequest(provider,pin(provider),key,new AbortController().signal);
  assert.equal(r.options.hostname,'8.8.8.8');assert.equal(r.options.servername,t.host);assert.equal(r.options.path,t.path);assert.equal(r.options.port,443);assert.equal(r.options.method,'POST');
  assert.equal(r.options.agent,false);assert.equal(r.options.rejectUnauthorized,true);assert.equal(r.options.family,4);
  assert.equal(r.options.headers['Accept-Encoding'],'identity');assert.equal(r.options.headers['Content-Length'],String(r.body.length));
  assert.equal(r.body.toString(),t.body);assert.ok(!r.body.toString().includes(key));assert.equal(r.options.headers[provider==='openai'?'Authorization':'x-goog-api-key'],provider==='openai'?'Bearer '+key:key);
  const body=JSON.parse(t.body);
  if(provider==='openai'){assert.equal(body.n,1);assert.equal(body.quality,'high');assert.equal(body.size,'3840x2160');assert.equal(body.model,'gpt-image-2.6-flare');}
  else{assert.deepEqual(body.generationConfig.imageConfig,{aspectRatio:'1:1',imageSize:'4K'});assert.deepEqual(body.generationConfig.responseModalities,['IMAGE']);assert.equal(body.contents[0].parts.length,1);}
  for(const bad of [{...pin(provider),ipv4:'127.0.0.1'},{...pin(provider),created_ms:Date.now()-9999999},{...pin(provider),provider:'invalid'}])assert.throws(()=>buildRequest(provider,bad,key,new AbortController().signal));
 }
 assert.throws(()=>buildRequest('other',pin('gemini'),key,new AbortController().signal));
});
test('startup gates disallow unapproved, incorrect mode, real provider keys and debug/proxy env',()=>{
 assert.deepEqual(assertStartup(env),{provider:'gemini',mode:'guard'});
 assert.deepEqual(assertStartup({...env,FELIC_CANARY_MODE:'live',FELIC_PAID_ENABLED:'true',FELIC_LIVE_NETWORK:'canary-paid'}),{provider:'gemini',mode:'live'});
 for(const bad of [{FELIC_CANARY_APPROVAL:'wrong'},{FELIC_PAID_ENABLED:'true'},{OPENAI_API_KEY:key},{NODE_DEBUG:'http'},{HTTPS_PROXY:'http://proxy.invalid'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'}])assert.throws(()=>assertStartup({...env,...bad}));
 assert.throws(()=>nativeDispatcher('gemini',pin('gemini'),key)); // no real guarded namespace
});
test('fixture one attempt per provider; final only, exact dimension and file hash, safe numeric usage',async()=>{
 for(const provider of ['gemini','openai']){
  let reserved=0,sent=0,saved=0;
  const r=await runOne({provider,reserve:()=>reserved++,dispatch:async()=>{assert.equal(reserved,1);sent++;return json(data(provider));},save:(asset,b)=>{saved++;assert.equal(asset.bytes,b.length);assert.equal(asset.native_dimension_match,true);},simulated:true});
  assert.equal(r.result,'ok');assert.equal(r.generation_attempts,1);assert.equal(sent,1);assert.equal(saved,1);assert.equal(r.paid_enabled,false);assert.equal(r.actual_cost_usd,null);assert.ok(!JSON.stringify(r).includes(key));
 }
});
test('wrong dimensions retained once, no success, no resize; multiples or missing image refused',async()=>{
 const provider='gemini';let saved=0;
 const r=await runOne({provider,reserve:()=>{},dispatch:async()=>json(data(provider,1024,1024)),save:(asset)=>{saved++;assert.equal(asset.native_dimension_match,false);}});
 assert.equal(r.result,'dimension_mismatch');assert.equal(saved,1);
 const x=data(provider);x.candidates[0].content.parts.push(x.candidates[0].content.parts[1]);assert.throws(()=>extractFinal(provider,x),/multiple_final_images/);
 assert.throws(()=>extractFinal('openai',{data:[]}),/no_final_image/);
 assert.throws(()=>extractFinal('openai',{data:[{b64_json:'wrong!'}]}),/invalid_response/);
});
test('redirect, auth, throttle, malformed/oversize and unknown outcome are terminal, no raw leak',async()=>{
 const responses=[new Response(key,{status:302,headers:{Location:'https://evil.invalid'}}),new Response(key,{status:401}),new Response(key,{status:429}),new Response(key,{status:500}),new Response(key,{status:200}),new Response('x'.repeat(100),{status:200,headers:{'Content-Type':'application/json','Content-Length':'100'}})];
 for(const res of responses){
  let sent=0;
  const r=await runOne({provider:'openai',reserve:()=>{},dispatch:async()=>{sent++;return res;},save:()=>assert.fail(),maxBytes:50});
  assert.equal(r.result,'blocked');assert.equal(r.generation_attempts,1);assert.equal(sent,1);assert.ok(!JSON.stringify(r).includes(key));
 }
 let sent=0;
 const r=await runOne({provider:'openai',reserve:()=>{},dispatch:async()=>{sent++;throw Error(key);},save:()=>assert.fail()});
 assert.equal(r.error,'transport_or_storage_unknown');assert.equal(sent,1);assert.ok(!JSON.stringify(r).includes(key));
});
test('timeout before headers and hanging body, no retry or delayed save',async()=>{
 for(const dispatch of [async()=>new Promise(()=>{}),async()=>new Response(new ReadableStream({pull(){return new Promise(()=>{});}}),{headers:{'Content-Type':'application/json'}})]){
  let sent=0;
  const r=await runOne({provider:'gemini',reserve:()=>{},dispatch:async(sig)=>{sent++;return dispatch(sig);},save:()=>assert.fail(),timeoutMs:20});
  assert.equal(r.error,'timeout');assert.equal(sent,1);
 }
});
test('owner-private output, guard write, durable exclusive attempt, no overwrite or symlink',async()=>{
 const root=mkdtempSync(join(tmpdir(),'felic-canary-test-')),p=join(root,'out'),s=join(root,'state');mkdirSync(p,{mode:0o700});mkdirSync(s,{mode:0o700});
 const out=privateDirectory(p),state=privateDirectory(s);
 try{
  guardWrite(out);assert.deepEqual(readdirSync(p),[]);
  const provider='openai',r=await runOne({provider,reserve:()=>reserveAttempt(state,provider),dispatch:async()=>json(data(provider)),save:(asset,bytes)=>storeOriginal(out,asset,bytes)});
  assert.equal(r.result,'ok');storeManifest(out,r);
  assert.equal(JSON.parse(readFileSync(join(s,'dispatch.marker'),'utf8')).reservation_milli_usd,1000);
  let sent=0;
  const repeat=await runOne({provider,reserve:()=>reserveAttempt(state,provider),dispatch:async()=>{sent++;return json(data(provider));},save:()=>assert.fail()});
  assert.equal(repeat.error,'attempt_already_reserved');assert.equal(repeat.generation_attempts,0);assert.equal(sent,0);
  assert.throws(()=>storeOriginal(out,r.asset,Buffer.from('replacement')));
  assert.deepEqual(readFileSync(join(p,'original-01.png')),fakePng(3840,2160));
  symlinkSync(p,join(root,'symlink'));assert.throws(()=>privateDirectory(join(root,'symlink')));
 }finally{out.close();state.close();rmSync(root,{recursive:true,force:true});}
});
