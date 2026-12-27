// Synthetic 2x2 PNG fixture; not a paid or native 4K image. No network fallback.
export const MOCK_PNG=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgYPgPRmAKABf2A/1+6zfzAAAAAElFTkSuQmCC","base64");
const MODELS=["gpt-image-2.6-sunburst","gpt-image-2.6-flare","gpt-image-2.5-sunburst","gpt-image-2.5-flare"];
export function makeMockProvider(){let next=0;const uploads=new Map();const counter={generation:0,upload:0,models:0};let failure=null;return {counter,failNext(mode){failure=mode},fetch:async(url,opts={})=>{
 const u=new URL(String(url)); if(u.protocol!=='https:')throw Error('mock refuses non-HTTPS provider URL');
 if(u.hostname==='files.oaiusercontent.com')return new Response(MOCK_PNG,{headers:{'content-type':'image/png'}});
 if(u.origin==='https://api.openai.com'&&u.pathname==='/v1/models'){counter.models++;return Response.json({data:MODELS.map(id=>({id}))});}
 if(u.origin==='https://generativelanguage.googleapis.com'&&u.pathname==='/upload/v1beta/files'){const id='mock'+(++next);uploads.set(id,{mime:opts.headers['X-Goog-Upload-Header-Content-Type'],size:opts.headers['X-Goog-Upload-Header-Content-Length']});return new Response('',{headers:{'x-goog-upload-url':'https://generativelanguage.googleapis.com/upload/'+id}});}
 if(u.origin==='https://generativelanguage.googleapis.com'&&u.pathname.startsWith('/upload/mock')){const id=u.pathname.split('/').at(-1), v=uploads.get(id);if(!v)return Response.json({error:'unknown mock upload'},{status:404}); counter.upload++;return Response.json({file:{uri:'https://generativelanguage.googleapis.com/v1beta/files/'+id,state:'ACTIVE',mimeType:v.mime,sizeBytes:v.size,expirationTime:new Date(Date.now()+48*3600000).toISOString()}});}
 const openai=u.origin==='https://api.openai.com'&&/^\/v1\/images\/(generations|edits)$/.test(u.pathname);
 const gemini=u.origin==='https://generativelanguage.googleapis.com'&&u.pathname==='/v1beta/models/gemini-nano-banana-3:generateContent';
 if(!openai&&!gemini)throw Error('No network fallback in mock runtime');counter.generation++;if(failure){const f=failure;failure=null;if(f==='throw')throw Error('simulated uncertain outcome');if(f==='empty')return Response.json(openai?{data:[]}:{candidates:[]});return Response.json({error:'mock upstream error'},{status:429});}
 const b=MOCK_PNG.toString('base64');return openai?Response.json({data:[{b64_json:b}],usage:{simulated:true}},{headers:{'x-request-id':'mock-request-'+counter.generation}}):Response.json({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:b}}]}}]});
 }};}
