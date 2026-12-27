import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker from './worker.mjs';
const base='https://mcp.example.com';
const redirect='https://chatgpt.com/connector_platform_oauth_redirect';
function fixture(){
 const db=new DatabaseSync(':memory:');db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
 const objects=new Map();const env={OWNER_ACCESS_CODE:'test-owner-password-not-for-deployment-123456',SIGNING_SECRET:'test-signing-secret-not-for-deployment-123456',GEMINI_API_KEY:'mock-key',MAX_IMAGE_SIZE:'4K',DAILY_OUTPUT_BUDGET_CENTS:'1',MAX_DAILY_IMAGES:'1',DB:{prepare(sql){let args=[];return {bind(...a){args=a;return this},async run(){const r=db.prepare(sql).run(...args);return {meta:{changes:r.changes}}},async first(){return db.prepare(sql).get(...args)||null}}}},IMAGES:{async put(k,v){objects.set(k,v)},async get(k){return objects.has(k)?{body:objects.get(k)}:null}}};return {env,objects};
}
const req=(p,opts={})=>new Request(base+p,opts);
const form=a=>new URLSearchParams(a);
async function login(env,redirectUri=redirect){
 const verifier='x'.repeat(43),challenge=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url');
 const params={redirect_uri:redirectUri,client_id:'felic-chatgpt',response_type:'code',code_challenge_method:'S256',code_challenge:challenge,resource:base+'/mcp',state:'random-state'};
 const r=await worker.fetch(req('/authorize',{method:'POST',headers:{Origin:base},body:form({...params,owner:env.OWNER_ACCESS_CODE})}),env);
 assert.equal(r.status,303);
 const code=new URL(r.headers.get('location')).searchParams.get('code');const body={grant_type:'authorization_code',client_id:params.client_id,redirect_uri:redirectUri,resource:params.resource,code,code_verifier:verifier};
 const token=await worker.fetch(req('/token',{method:'POST',body:form(body)}),env);assert.equal(token.status,200);const a=await token.json();
 const replay=await worker.fetch(req('/token',{method:'POST',body:form(body)}),env);assert.equal(replay.status,400);
 return a.access_token;
}
function rpc(env,token,method,params={}){return worker.fetch(req('/mcp',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})}),env)}
test('OAuth, discovery, no local daily caps, private output and no duplicate submission',async()=>{
 const {env,objects}=fixture();
 assert.equal((await worker.fetch(req('/mcp',{method:'POST'}),env)).status,401);
 assert.equal((await worker.fetch(req('/register',{method:'POST',body:JSON.stringify({redirect_uris:['https://evil.example/']}),headers:{'Content-Type':'application/json'}}),env)).status,400);
 const token=await login(env);
 assert.equal((await (await rpc(env,token,'initialize',{protocolVersion:'2025-11-25'})).json()).result.serverInfo.name,'felic-gemini-mcp');
 assert.equal((await (await rpc(env,token,'tools/list')).json()).result.tools.length,8);
 const old=globalThis.fetch;let calls=0;globalThis.fetch=async(url,opts)=>{calls++;assert.match(url,/gemini-nano-banana-3:generateContent/);assert.equal(JSON.parse(opts.body).generationConfig.imageConfig.imageSize,'4K');return new Response(JSON.stringify({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'aGVsbG8='}}]}}]}),{headers:{'Content-Type':'application/json'}})};
 try{
 const args={prompt:'Test image',resolution:'4K',aspect_ratio:'16:9',request_id:'unique-test-0001'};
 const send=async(a)=>JSON.parse((await (await rpc(env,token,'tools/call',{name:'generate_image',arguments:a})).json()).result.content[0].text);
 assert.equal((await send({...args,resolution:'8K'})).error,'Invalid input or resolution above configured cap');
 const saved=await send(args);assert.equal(saved.status,'response_saved');assert.equal(calls,1);assert.equal(objects.size,1);
 assert.equal((await send(args)).status,'response_saved');assert.equal(calls,1);
 for(let i=2;i<=25;i++){assert.equal((await send({...args,request_id:'unique-test-'+String(i).padStart(4,'0')})).status,'response_saved');}
 assert.equal(calls,25);assert.equal(objects.size,25);assert.equal((await send(args)).status,'response_saved');assert.equal(calls,25);
 const model=JSON.parse((await (await rpc(env,token,'tools/call',{name:'list_models',arguments:{}})).json()).result.content[0].text);assert.deepEqual(model.local_daily_limits,{max_images:null,max_budget_usd:null});
 const viewer=await worker.fetch(new Request(saved.viewer_url),env);assert.equal(viewer.status,200);assert.match(await viewer.text(),/Download original image/);
 assert.equal((await worker.fetch(req('/raw/unique-test-0001'),env)).status,403);
 const rawUrl=saved.viewer_url.replace('/view/','/raw/');assert.equal((await worker.fetch(new Request(rawUrl),env)).status,200);
 }finally{globalThis.fetch=old;}
});

test('reference edit, multi-reference, prior image and blocked arbitrary URLs',async()=>{
 const {env,objects}=fixture();env.MAX_DAILY_IMAGES='20';const token=await login(env);
 const ref={download_url:'https://files.oaiusercontent.com/example?sig=mock',file_id:'file_mock',mime_type:'image/png'};
 const png=Uint8Array.from([137,80,78,71,13,10,26,10,1,2]); const data=Buffer.from(png).toString('base64');
 const saved=JSON.stringify({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data}}]}}]});
 objects.set('results/earlier-test-0001.json',new TextEncoder().encode(saved));
 const old=globalThis.fetch;let calls=0,inputs=[],uploads=0;
 globalThis.fetch=async(url,opts)=>{if(url.startsWith('https://files.oaiusercontent.com/'))return new Response(png);if(url.endsWith('/upload/v1beta/files'))return new Response('',{headers:{'x-goog-upload-url':'https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id=mock'}});if(url.includes('upload_id=mock')){uploads++;assert.deepEqual(opts.body,png);return Response.json({file:{uri:'https://generativelanguage.googleapis.com/v1beta/files/mock'+uploads,state:'ACTIVE',mimeType:'image/png',sizeBytes:String(png.length)}});}calls++;assert.match(url,/generativelanguage.googleapis.com/);inputs.push(JSON.parse(opts.body).contents[0].parts);return new Response(saved);};
 try{
 const args={prompt:'Change background to blue',resolution:'4K',aspect_ratio:'1:1',request_id:'new-edit-test-0001'};
 const call=async(name,a)=>JSON.parse((await (await rpc(env,token,'tools/call',{name,arguments:a})).json()).result.content[0].text);
 const blocked=await call('edit_image',{...args,image:{...ref,download_url:'https://evil.example/x'}});assert.match(blocked.error,/approved upload host/);assert.equal(calls,0);
 assert.equal((await call('edit_image',{...args,image:ref})).status,'response_saved');assert.equal(inputs[0][0].fileData.fileUri,'https://generativelanguage.googleapis.com/v1beta/files/mock1');assert.equal(inputs[0][1].text,args.prompt);
 assert.equal((await call('edit_previous_image',{...args,request_id:'new-edit-test-0002',previous_request_id:'earlier-test-0001'})).status,'response_saved');assert.equal(inputs[1][0].fileData.fileUri,'https://generativelanguage.googleapis.com/v1beta/files/mock2');
 assert.equal((await call('generate_with_reference',{...args,request_id:'new-edit-test-0003',images:[ref,ref],previous_request_ids:['earlier-test-0001']})).status,'response_saved');assert.equal(inputs[2].length,4);
 assert.equal((await call('generate_with_reference',{...args,request_id:'new-edit-test-0004',images:[ref,ref,ref,ref,ref]})).error,'Upload references in batches of 1–4 with upload_references, then use reference_ids');assert.equal(calls,3);
 assert.equal((await call('edit_image',{...args,image:ref})).status,'response_saved');assert.equal(calls,3);
 }finally{globalThis.fetch=old;}
});

test('Native client OAuth loopback callback and PKCE',async()=>{
 const {env}=fixture();
 for(const uri of ['http://127.0.0.1:43123/callback','http://localhost:43124/callback/abc_123','http://[::1]:43125/callback','http://127.0.0.1/callback']){
  const registration=await worker.fetch(req('/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({redirect_uris:[uri]})}),env);
  assert.equal(registration.status,201,uri);const access=await login(env,uri);
  assert.equal((await rpc(env,access,'tools/list')).status,200);
 }
 for(const uri of ['http://127.0.0.1.evil.example:43123/callback','http://192.168.1.1/callback','http://localhost:43123/evil','http://localhost:43123/callback?evil=1','http://user@localhost:43123/callback','https://evil.example/callback']){
  const registration=await worker.fetch(req('/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({redirect_uris:[uri]})}),env);
  assert.equal(registration.status,400,uri);
 }
});

test('OAuth browser form retains same-origin Origin and rejects cross-origin submission',async()=>{
 const {env}=fixture();
 const verifier='w'.repeat(43),challenge=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url');
 const params={redirect_uri:redirect,client_id:'felic-chatgpt',response_type:'code',code_challenge_method:'S256',code_challenge:challenge,resource:base+'/mcp',state:'browser-state'};
 const page=await worker.fetch(req('/authorize?'+form(params)),env);
 assert.equal(page.status,200);assert.equal(page.headers.get('Referrer-Policy'),'same-origin');
 assert.match(await page.text(),/name="owner"/);
 for(const origin of ['null','https://evil.example']) {
  const x=await worker.fetch(req('/authorize',{method:'POST',headers:{Origin:origin},body:form({...params,owner:env.OWNER_ACCESS_CODE})}),env);assert.equal(x.status,403);
 }
 const bad=await worker.fetch(req('/authorize',{method:'POST',headers:{Origin:base},body:form({...params,owner:'incorrect-password'})}),env);assert.equal(bad.status,403);
 const ok=await worker.fetch(req('/authorize',{method:'POST',headers:{Origin:base},body:form({...params,owner:env.OWNER_ACCESS_CODE})}),env);assert.equal(ok.status,303);
});

test('OAuth form CSP permits only self plus the validated callback origin',async()=>{
 const {env}=fixture();const verifier='q'.repeat(43),challenge=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))).toString('base64url');
 for(const uri of [redirect,'http://127.0.0.1:43123/callback/test_123','http://localhost:43124/callback']){
 const params={redirect_uri:uri,client_id:'felic-chatgpt',response_type:'code',code_challenge_method:'S256',code_challenge:challenge,resource:base+'/mcp',state:'browser-state'};
 const page=await worker.fetch(req('/authorize?'+form(params)),env);assert.equal(page.status,200);
 const policy=page.headers.get('Content-Security-Policy').split(';').map(x=>x.trim()).find(x=>x.startsWith('form-action'));
 assert.equal(policy,"form-action 'self' "+new URL(uri).origin);
 const ok=await worker.fetch(req('/authorize',{method:'POST',headers:{Origin:base},body:form({...params,owner:env.OWNER_ACCESS_CODE})}),env);assert.equal(ok.status,303);assert.equal(new URL(ok.headers.get('Location')).origin,new URL(uri).origin);assert.equal(ok.headers.get('Cache-Control'),'no-store');
 }
 const invalid=await worker.fetch(req('/authorize?'+form({redirect_uri:'https://evil.example/callback',client_id:'felic-chatgpt',response_type:'code',code_challenge_method:'S256',code_challenge:challenge,resource:base+'/mcp',state:'bad'})),env);assert.equal(invalid.status,400);assert.ok(!invalid.headers.get('Content-Security-Policy').includes('evil.example'));
});

test('20 MB uploads, reusable references, 14-count and 80 MB aggregate limits',async()=>{
 const {env}=fixture();env.MAX_DAILY_IMAGES='20';const access=await login(env);const old=globalThis.fetch,oldFixed=globalThis.FixedLengthStream;
 globalThis.FixedLengthStream=class{constructor(length){let n=0;const t=new TransformStream({transform(chunk,c){n+=chunk.length;if(n>length)throw Error('overflow');c.enqueue(chunk);},flush(){assert.equal(n,length);}});this.readable=t.readable;this.writable=t.writable;}};
 let uploads=0,generated=0,bytes=0;const idSizes=new Map();let input;
 globalThis.fetch=async(url,opts)=>{if(url.startsWith('https://files.oaiusercontent.com/')){const n=Number(new URL(url).searchParams.get('n'));const chunk=new Uint8Array(n);chunk.set([137,80,78,71,13,10,26,10,1,2]);return new Response(chunk,{headers:{'content-length':String(n)}});}if(url.endsWith('/upload/v1beta/files')){const n=Number(opts.headers['X-Goog-Upload-Header-Content-Length']);const id=String(++uploads);idSizes.set(id,n);return new Response('',{headers:{'x-goog-upload-url':'https://generativelanguage.googleapis.com/upload/v1beta/files?upload_id='+id}});}if(url.includes('upload_id=')){let size=0;for await(const c of opts.body)size+=c.byteLength;const id=new URL(url).searchParams.get('upload_id');assert.equal(size,idSizes.get(id));bytes+=size;return Response.json({file:{uri:'https://generativelanguage.googleapis.com/v1beta/files/mock'+id,mimeType:'image/png',state:'ACTIVE',sizeBytes:String(size)}});}
 generated++;input=JSON.parse(opts.body);return Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'iVBORw0KGgo='}}]}}]});};
 const file=n=>({download_url:'https://files.oaiusercontent.com/ref?n='+n,file_id:'mock',mime_type:'image/png'});
 const call=async(name,a)=>JSON.parse((await (await rpc(env,access,'tools/call',{name,arguments:a})).json()).result.content[0].text);
 try{
 const model=await call('list_models',{});assert.equal(model.reference_limits.max_images,14);assert.equal(model.reference_limits.max_file_bytes,20000000);assert.equal(model.reference_limits.max_total_bytes,80000000);
 assert.match((await call('upload_references',{images:[file(20000001)]})).error,/exceeds/);assert.equal(uploads,0);
 const large=await call('upload_references',{images:[file(20000000),file(20000000),file(20000000)]});assert.equal(large.references.length,3);assert.equal(bytes,60000000);assert.equal(generated,0);
 const other=[];for(let i=0;i<11;i+=4){const r=await call('upload_references',{images:Array.from({length:Math.min(4,11-i)},()=>file(1000000))});other.push(...r.references);}
 const refs=[...large.references,...other].map(x=>x.reference_id);assert.equal(refs.length,14);assert.equal(bytes,71000000);
 const args={prompt:'Combined references',resolution:'4K',aspect_ratio:'16:9',request_id:'large-reference-test1'};
 assert.match((await call('generate_with_reference',{...args,reference_ids:[...refs,refs[0]]})).error,/1–14/);
 assert.match((await call('generate_with_reference',{...args,reference_ids:[refs[0],refs[0],refs[0],refs[0],refs[0]]})).error,/80 MB/);
 assert.match((await call('generate_with_reference',{...args,reference_ids:[refs[0]+'x']})).error,/invalid or expired/);assert.equal(generated,0);
 const r=await call('generate_with_reference',{...args,reference_ids:refs});assert.equal(r.status,'response_saved');assert.equal(input.contents[0].parts.length,15);assert.ok(input.contents[0].parts.slice(0,14).every(p=>p.fileData&&!p.inlineData));assert.equal(generated,1);assert.equal(uploads,14);
 const second=await call('generate_with_reference',{...args,request_id:'large-reference-test2',reference_ids:refs});assert.equal(second.status,'response_saved');assert.equal(uploads,14);assert.equal(generated,2);
 assert.equal((await call('estimate_cost',{resolution:'4K',reference_count:14})).reference_count,14);
 }finally{globalThis.fetch=old;if(oldFixed===undefined)delete globalThis.FixedLengthStream;else globalThis.FixedLengthStream=oldFixed;}
});
