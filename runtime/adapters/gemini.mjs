// Dependency-free MCP (stateless Streamable HTTP) for a single studio owner.
const encoder = new TextEncoder();
const rates = {'1K': 34,'2K': 51,'4K': 114,'8K': 341}; // rounded UP, milli-USD output only
const allowedSizes = Object.keys(rates);
const ratios = ['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9'];
const MAX_BYTES = 16 * 1024 * 1024;
const MAX_REF_BYTES = 20_000_000;
const MAX_TOTAL_REF_BYTES = 80_000_000;
const MAX_REFS = 14;
const MAX_UPLOAD_BATCH = 4;
const REF_TTL = 47 * 3600;
const GOOGLE = 'https://generativelanguage.googleapis.com';
const imageMimes = ['image/png','image/jpeg','image/webp'];
const fileSchema = {type:'object',properties:{download_url:{type:'string'},file_id:{type:'string'},mime_type:{type:'string'},file_name:{type:'string'}},required:['download_url','file_id'],additionalProperties:false};
const editProps = {prompt:{type:'string',maxLength:4000},resolution:{type:'string',enum:allowedSizes},aspect_ratio:{type:'string',enum:ratios},request_id:{type:'string',description:'Stable ID for one user-approved paid generation; do not retry with a new ID.'}};
const paidAnnotations={readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:true};
function validFileUrl(value){
 try {const u=new URL(value); const h=u.hostname.toLowerCase();
 return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&(
 h==='files.oaiusercontent.com'||h.endsWith('.oaiusercontent.com')||h.endsWith('.openaiusercontent.com')||
 /^(?:oai(?:s|sdmntpr|sdm|usercontent)[a-z0-9-]*|sdmntpr[a-z0-9-]*)\.blob\.core\.windows\.net$/.test(h)||
 /^(?:oai(?:s|sdmntpr|sdm|usercontent)[a-z0-9-]*|sdmntpr[a-z0-9-]*)[a-z0-9.-]*\.amazonaws\.com$/.test(h));}catch{return false;}
}
function imageMime(bytes){
 if(bytes.length>=8&&bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71&&bytes[4]===13&&bytes[5]===10&&bytes[6]===26&&bytes[7]===10)return 'image/png';
 if(bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';
 if(bytes.length>=12&&String.fromCharCode(...bytes.subarray(0,4))==='RIFF'&&String.fromCharCode(...bytes.subarray(8,12))==='WEBP')return 'image/webp';
 return null;
}
function standardBase64(bytes){if(typeof bytes.toBase64==='function')return bytes.toBase64();let binary='';for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(binary);}
async function boundedBytes(response,limit){
 const length=Number(response.headers.get('content-length')||0);if(length>limit){await response.body?.cancel();throw Error('Reference file exceeds configured size');}
 const reader=response.body.getReader();let chunks=[],bytes=0;for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>limit){await reader.cancel();throw Error('Reference file exceeds configured size');}chunks.push(value);}
 return new Uint8Array(await new Blob(chunks).arrayBuffer());
}
async function prepareUpload(response,file,limit){
 const header=response.headers.get('content-length'), length=header===null?NaN:Number(header);
 if(Number.isFinite(length)&&(!Number.isSafeInteger(length)||length<=0||length>limit)){await response.body?.cancel();throw Error('Reference file exceeds configured size or is empty');}
 // Fallback only when the source has no reliable length or runtime lacks FixedLengthStream.
 if(!Number.isFinite(length)||typeof FixedLengthStream==='undefined'||(response.headers.get('content-encoding')&&!/^identity$/i.test(response.headers.get('content-encoding')))){
  const bytes=await boundedBytes(response,limit),mime=imageMime(bytes);
  if(!mime||(file.mime_type&&file.mime_type!==mime))throw Error('Reference must be a valid PNG, JPEG or WebP image');
  return {body:bytes,size:bytes.length,mime};
 }
 const reader=response.body.getReader(),head=[],prefix=new Uint8Array(12);let filled=0;
 try{while(filled<12){const {done,value}=await reader.read();if(done)break;head.push(value);const n=Math.min(12-filled,value.length);prefix.set(value.subarray(0,n),filled);filled+=n;}
  const mime=imageMime(prefix.subarray(0,filled));if(!mime||(file.mime_type&&file.mime_type!==mime))throw Error('Reference must be a valid PNG, JPEG or WebP image');
  const source=new ReadableStream({async pull(c){try{if(head.length){c.enqueue(head.shift());return;}const next=await reader.read();if(next.done)c.close();else c.enqueue(next.value);}catch(e){c.error(e);}},cancel(reason){return reader.cancel(reason);}});
  return {source,size:length,mime};
 }catch(e){await reader.cancel();throw e;}
}
function validGeminiFileUri(uri){try{const u=new URL(uri);return u.origin===GOOGLE&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/v1(?:beta)?\/files\/[A-Za-z0-9_-]+$/.test(u.pathname);}catch{return false;}}
function validUploadUrl(uri){try{const u=new URL(uri);return u.origin===GOOGLE&&!u.username&&!u.password&&!u.hash&&u.pathname.startsWith('/upload/');}catch{return false;}}
async function uploadGemini(env,prepared){
 const {size,mime}=prepared;let started;
 try{
  started=await env.FETCH(GOOGLE+'/upload/v1beta/files',{method:'POST',headers:{'x-goog-api-key':env.GEMINI_API_KEY,'Content-Type':'application/json','X-Goog-Upload-Protocol':'resumable','X-Goog-Upload-Command':'start','X-Goog-Upload-Header-Content-Length':String(size),'X-Goog-Upload-Header-Content-Type':mime},body:JSON.stringify({file:{display_name:'felic-reference'}}),redirect:'error',signal:AbortSignal.timeout(20000)});
  const url=started.headers.get('x-goog-upload-url');await started.body?.cancel();if(!started.ok||!validUploadUrl(url))throw Error('Reference upload initialization failed');
  const signal=AbortSignal.timeout(60000);let body=prepared.body,pump;
  if(prepared.source){const fixed=new FixedLengthStream(size);body=fixed.readable;pump=prepared.source.pipeTo(fixed.writable,{signal});}
  const sending=env.FETCH(url,{method:'POST',headers:{'Content-Length':String(size),'X-Goog-Upload-Offset':'0','X-Goog-Upload-Command':'upload, finalize'},body,redirect:'error',signal});
  const [result]=await Promise.all([sending,pump||Promise.resolve()]);if(!result.ok){await result.body?.cancel();throw Error('Reference upload failed (HTTP '+result.status+')');}
  const data=await result.json(),f=data.file;
  if(!f||!validGeminiFileUri(f.uri)||(f.state&&f.state!=='ACTIVE')||(f.mimeType&&f.mimeType!==mime)||(f.sizeBytes!==undefined&&Number(f.sizeBytes)!==size))throw Error('Reference upload returned an invalid or not-ready file');
  const exp=Math.min(now()+REF_TTL,Number.isFinite(Date.parse(f.expirationTime))?Math.floor(Date.parse(f.expirationTime)/1000)-60:now()+REF_TTL);
  if(exp<=now())throw Error('Reference file expired');
  return {uri:f.uri,mime,size,exp};
 }catch(e){if(prepared.source&&!prepared.source.locked)try{await prepared.source.cancel();}catch{}throw e;}
}
async function uploadHostFile(env,file,limit){
 if(!file||typeof file.file_id!=='string'||!validFileUrl(file.download_url))throw Error('Reference must be a ChatGPT-provided file from an approved upload host');
 const r=await env.FETCH(file.download_url,{redirect:'error',signal:AbortSignal.timeout(30000)});
 if(!r.ok){await r.body?.cancel();throw Error('Reference file unavailable; reattach it');}
 return uploadGemini(env,await prepareUpload(r,file,limit));
}
async function uploadPrevious(env,id,limit){
 if(!validId(id))throw Error('Invalid previous image ID');
 const obj=await env.IMAGES.get('results/'+id+'.json');if(!obj)throw Error('Previous image expired or not found');
 if(obj.size>MAX_BYTES)throw Error('Previous image exceeds safe stored-response size');
 const raw=await boundedBytes(new Response(obj.body),MAX_BYTES);const j=JSON.parse(new TextDecoder().decode(raw));
 const d=j.candidates?.flatMap(c=>c.content?.parts||[]).map(p=>p.inlineData||p.inline_data).find(x=>x&&imageMimes.includes(x.mimeType||x.mime_type)&&typeof x.data==='string');
 if(!d)throw Error('Previous job contains no usable image');
 const n=Math.floor(d.data.length*3/4)-(d.data.endsWith('==')?2:d.data.endsWith('=')?1:0);if(n>limit)throw Error('Previous image exceeds reference size limit');
 const bytes=typeof Uint8Array.fromBase64==='function'?Uint8Array.fromBase64(d.data):Uint8Array.from(atob(d.data),c=>c.charCodeAt(0));
 const mime=imageMime(bytes);if(!mime||mime!==(d.mimeType||d.mime_type))throw Error('Previous image invalid');
 return uploadGemini(env,{body:bytes,mime,size:bytes.length});
}
async function referenceFromToken(env,origin,id){
 if(typeof id!=='string'||id.length>1500)throw Error('Reference ID is invalid or expired');
 const f=await verify(env,id);if(f?.kind!=='reference'||f.aud!==origin+'/mcp'||!validGeminiFileUri(f.uri)||!imageMimes.includes(f.mime)||!Number.isSafeInteger(f.size)||f.size<=0||f.size>MAX_REF_BYTES)throw Error('Reference ID is invalid or expired; reupload the image');
 return f;
}
async function referenceSet(env,origin,files,ids,refs){
 const staged=[];let total=0;
 function add(f){if(total+f.size>MAX_TOTAL_REF_BYTES)throw Error('Reference files exceed 80 MB total');total+=f.size;staged.push(f);}
 // Validate signed IDs first to refuse expired, forged or over-budget combinations before any uploads.
 const existing=[];for(const id of refs){const f=await referenceFromToken(env,origin,id);if(total+f.size>MAX_TOTAL_REF_BYTES)throw Error('Reference files exceed 80 MB total');total+=f.size;existing.push(f);}
 for(const file of files)add(await uploadHostFile(env,file,Math.min(MAX_REF_BYTES,MAX_TOTAL_REF_BYTES-total)));
 for(const id of ids)add(await uploadPrevious(env,id,Math.min(MAX_REF_BYTES,MAX_TOTAL_REF_BYTES-total)));
 return [...staged,...existing];
}
async function encodeReferences(env,origin,files){const result=[];for(const f of files)result.push({reference_id:await token(env,{kind:'reference',aud:origin+'/mcp',uri:f.uri,mime:f.mime,size:f.size,exp:f.exp}),bytes:f.size,mime_type:f.mime,expires_at:new Date(f.exp*1000).toISOString()});return result;}
const json = (data,status=200,headers={}) => new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...headers}});
const b64 = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const random = () => b64(crypto.getRandomValues(new Uint8Array(32)));
const digest = async s => b64(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(s))));
const now = () => Math.floor(Date.now()/1000);
const escape = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const html = (s,status=200,referrerPolicy='no-referrer',callbackOrigin='') => new Response(s,{status,headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':referrerPolicy,'X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src blob:; connect-src 'self'; form-action 'self'"+(callbackOrigin?' '+callbackOrigin:'')+"; frame-ancestors 'none'"}});
async function sign(env,s){const key=await crypto.subtle.importKey('raw',encoder.encode(env.SIGNING_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);return b64(new Uint8Array(await crypto.subtle.sign('HMAC',key,encoder.encode(s))));}
async function token(env,payload){const encoded=b64(encoder.encode(JSON.stringify(payload)));return encoded+'.'+await sign(env,encoded);}
async function verify(env,t){try{const [p,s,...rest]=t.split('.');if(rest.length||!p||!s)return null;const expected=await sign(env,p);let diff=expected.length^s.length;for(let i=0;i<expected.length;i++)diff|=expected.charCodeAt(i)^(s.charCodeAt(i)||0);if(diff)return null;const data=JSON.parse(atob(p.replace(/-/g,'+').replace(/_/g,'/')));return data.exp>now()?data:null;}catch{return null;}}
function allowedRedirect(s){try{const u=new URL(s);if(u.username||u.password||u.search||u.hash)return false;
 if(u.origin==='https://chatgpt.com')return u.pathname==='/connector_platform_oauth_redirect'||/^\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(u.pathname);
 // OAuth native clients use a loopback callback, optionally with a dynamic port and callback ID.
 return u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)&&/^\/callback(?:\/[A-Za-z0-9_-]+)?$/.test(u.pathname);
 }catch{return false;}}
const longSecret = s=>typeof s==='string'&&s.length>=32;
function challenged(origin){return json({error:'unauthorized'},401,{'WWW-Authenticate':`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="generate"`});}
const output = (data,isError=false)=>({content:[{type:'text',text:JSON.stringify(data)}],...(isError?{isError:true}:{})});
const tools = [
 {name:'status',description:'Read local mock runtime status; no paid calls.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}},
 {name:'list_models',description:'List the supported Gemini image model and enabled resolutions.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}},
 {name:'estimate_cost',description:'Estimate image output cost only, excludes input and reasoning.',inputSchema:{type:'object',properties:{resolution:{type:'string',enum:allowedSizes},reference_count:{type:'integer',minimum:0,maximum:MAX_REFS}},required:['resolution'],additionalProperties:false},annotations:{readOnlyHint:true}},
 {name:'generate_image',description:'Generate ONE image using paid Google Gemini API. Ask for user consent before spending. Returns private viewer link. Do not retry automatically if the outcome is unknown.',inputSchema:{type:'object',properties:{prompt:{type:'string',maxLength:4000},resolution:{type:'string',enum:allowedSizes},aspect_ratio:{type:'string',enum:ratios},request_id:{type:'string',description:'Stable unique ID for this user-approved generation; reuse for status checks and avoid duplicate spending.'}},required:['prompt','resolution','aspect_ratio','request_id'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:true}},
 {name:'edit_image',description:'Edit ONE uploaded reference image with a prompt. A paid generation; confirm cost before calling. Supports PNG/JPEG/WebP up to 20 MB per file. Returns one image. Do not repeat an ambiguous request.',inputSchema:{type:'object',properties:{...editProps,image:fileSchema},required:['prompt','resolution','aspect_ratio','request_id','image'],additionalProperties:false},annotations:paidAnnotations,_meta:{'openai/fileParams':['image']}},
 {name:'generate_with_reference',description:'Generate or edit ONE output using up to 14 references, 20 MB each and 80 MB total. For more than four new files, call upload_references in batches first, then pass signed reference_ids in desired order. Direct uploads/previous IDs max four combined. Confirm output and input cost before calling.',inputSchema:{type:'object',properties:{...editProps,images:{type:'array',items:fileSchema,maxItems:MAX_UPLOAD_BATCH},previous_request_ids:{type:'array',items:{type:'string'},maxItems:MAX_UPLOAD_BATCH},reference_ids:{type:'array',items:{type:'string'},maxItems:MAX_REFS}},required:['prompt','resolution','aspect_ratio','request_id'],additionalProperties:false},annotations:paidAnnotations,_meta:{'openai/fileParams':['images']}},
 {name:'edit_previous_image',description:'Edit ONE previously generated Felic image by its request ID, within seven-day output retention and 20 MB reference limit. Confirm estimated cost before calling.',inputSchema:{type:'object',properties:{...editProps,previous_request_id:{type:'string'}},required:['prompt','resolution','aspect_ratio','request_id','previous_request_id'],additionalProperties:false},annotations:paidAnnotations},
 {name:'upload_references',description:'Upload 1–4 new or prior reference images to Gemini Files API without generating an image. Up to 20 MB each; return signed reusable reference IDs valid up to 47 hours. Use batches of 1 for very large files and then call generate_with_reference with up to 14 IDs totaling at most 80 MB. No generation charge. Preserve desired order.',inputSchema:{type:'object',properties:{images:{type:'array',items:fileSchema,maxItems:MAX_UPLOAD_BATCH},previous_request_ids:{type:'array',items:{type:'string'},maxItems:MAX_UPLOAD_BATCH}},additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:false,openWorldHint:true},_meta:{'openai/fileParams':['images']}},
 {name:'get_job_status' ,description:'Get recorded status and a fresh private link for a prior request ID. Never resubmits a paid request.',inputSchema:{type:'object',properties:{request_id:{type:'string'},include_viewer:{type:'boolean',default:false}},required:['request_id'],additionalProperties:false},annotations:{readOnlyHint:true}}
];
const validId = s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{12,100}$/.test(s);
async function jobResult(env,origin,j,includeViewer=false){if(!j)return output({status:'not_found'},true);const data={status:j.status,request_id:j.id,resolution:j.size,simulated:true};if(j.status==='response_saved'){if(includeViewer){const t=await token(env,{kind:'view',id:j.id,aud:origin+'/mcp',exp:now()+3600});data.viewer_url=`${origin}/view/${j.id}?ticket=${t}`;}const manifest=await env.IMAGES.manifest(j.id);data.assets=manifest?.assets??[];data.contains_image=manifest?.contains_image===true;data.actual_dimensions=data.assets.map(x=>({width:x.width,height:x.height}));data.note='Mock original bytes saved locally; no paid call. Request include_viewer for a private viewer.';}if(j.error)data.error=j.error;return output(data);}
async function runTool(env,origin,name,a){
 if(env.EXTRA_TOOLS?.some(x=>x.name===name)){try{return output(await env.EXTRA_CALL(name,a));}catch(e){return output({error:e.message},true);}}
 if(name==='status')return output({hosting:'ubuntu-node-mock',paid_enabled:false,api_key_configured:false,mock_generation_enabled:env.FELIC_MOCK_MODE===true,storage:'private local files + NAS outputs',queue:'SQLite durable queue',simulated:true});
 if(name==='list_models')return output({model:'gemini-nano-banana-3',resolutions:allowedSizes.slice(0,allowedSizes.indexOf(env.MAX_IMAGE_SIZE||'4K')+1),aspect_ratios:ratios,simulated:true,local_daily_limits:{max_images:env.GEMINI_MOCK_MAX_JOBS,max_budget_usd:env.GEMINI_MOCK_MAX_MILLI/1000},reference_limits:{max_images:MAX_REFS,max_file_bytes:MAX_REF_BYTES,max_total_bytes:MAX_TOTAL_REF_BYTES,upload_batch_size:MAX_UPLOAD_BATCH,reusable_reference_hours:47,transport:'gemini_files_api'}});
 if(name==='estimate_cost'){const n=a.reference_count??0;if(!rates[a.resolution]||!Number.isInteger(n)||n<0||n>MAX_REFS)return output({error:'Invalid resolution or reference count'},true);return output({resolution:a.resolution,estimated_output_usd:rates[a.resolution]/1000,reference_count:n,estimated_reference_input_usd:n*0.00168,excludes:'prompt, reasoning, taxes'});}
 if(name==='upload_references'){const files=a.images??[],ids=a.previous_request_ids??[];if(!Array.isArray(files)||!Array.isArray(ids)||files.length+ids.length<1||files.length+ids.length>MAX_UPLOAD_BATCH)return output({error:'Upload 1–4 references per call'},true);try{const uploaded=await referenceSet(env,origin,files,ids,[]);return output({references:await encodeReferences(env,origin,uploaded),note:'No image generation submitted; Gemini deletes uploads automatically after 48 hours.'});}catch(e){return output({error:'Reference upload failed: '+(/^(Reference|Previous|Invalid previous)/.test(e.message||'')?e.message:'File unavailable or invalid'),note:'No paid generation submitted. Unused files expire automatically.'},true);}}
 if(name==='get_job_status'){if(!validId(a.request_id))return output({error:'Invalid request ID'},true);return jobResult(env,origin,await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(a.request_id).first(),a.include_viewer===true);}
 if(!['generate_image','edit_image','generate_with_reference','edit_previous_image'].includes(name))return output({error:'Unknown tool'},true);
 if(!validId(a.request_id)||typeof a.prompt!=='string'||!a.prompt.trim()||a.prompt.length>4000||!ratios.includes(a.aspect_ratio)||!rates[a.resolution]||allowedSizes.indexOf(a.resolution)>allowedSizes.indexOf(env.MAX_IMAGE_SIZE||'4K'))return output({error:'Invalid input or resolution above configured cap'},true);
 const old=await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(a.request_id).first();if(old)return jobResult(env,origin,old);
 if(env.FELIC_MOCK_MODE!==true||env.FELIC_PAID_ENABLED!=='false')return output({error:'Paid generation disabled'},true);
 let files=[],ids=[],refs=[];
 if(name==='edit_image')files=[a.image];
 if(name==='edit_previous_image')ids=[a.previous_request_id];
 if(name==='generate_with_reference'){files=a.images??[];ids=a.previous_request_ids??[];refs=a.reference_ids??[];}
 if(!Array.isArray(files)||!Array.isArray(ids)||!Array.isArray(refs)||files.length+ids.length+refs.length>MAX_REFS||(name!=='generate_image'&&files.length+ids.length+refs.length===0))return output({error:'Provide 1–14 references for generation'},true);
 if(files.length+ids.length>MAX_UPLOAD_BATCH)return output({error:'Upload references in batches of 1–4 with upload_references, then use reference_ids'},true);
 let staged;try{staged=await referenceSet(env,origin,files,ids,refs);}catch(e){return output({error:'Reference validation failed: '+(e.message?.startsWith('Reference')||e.message?.startsWith('Previous')||e.message?.startsWith('Invalid previous')?e.message:'File unavailable or invalid'),note:'No paid generation submitted.'},true);}
 // Mock-only atomic reservation and durable job body; no automatic replay of claimed jobs.
 const day=new Date(Date.now()+7*3600000).toISOString().slice(0,10), reservation=rates[a.resolution]+Math.ceil(staged.length*1.68);
 const body=JSON.stringify({prompt:a.prompt,resolution:a.resolution,aspect_ratio:a.aspect_ratio,staged,origin});
 const ins=await env.DB.prepare('INSERT OR IGNORE INTO jobs(id,status,size,created,body,day,reservation_milli) SELECT ?,?,?,?,?,?,? WHERE (SELECT count(*) FROM jobs WHERE day=?)<? AND COALESCE((SELECT sum(reservation_milli) FROM jobs WHERE day=?),0)+?<=?').bind(a.request_id,'queued',a.resolution,now(),body,day,reservation,day,env.GEMINI_MOCK_MAX_JOBS,day,reservation,env.GEMINI_MOCK_MAX_MILLI).run();
 if(!ins.meta.changes){const j=await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(a.request_id).first();return j?jobResult(env,origin,j):output({error:'Mock daily reservation/job limit exceeded'},true);}
 return jobResult(env,origin,await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(a.request_id).first());
}
export async function consumeGemini(env,id){
 if(!validId(id)||env.FELIC_MOCK_MODE!==true||env.FELIC_PAID_ENABLED!=='false')return;
 const claim=await env.DB.prepare("UPDATE jobs SET status='running' WHERE id=? AND status='queued'").bind(id).run();if(!claim.meta.changes)return;
 const status=async(s,error=null)=>env.DB.prepare('UPDATE jobs SET status=?,error=? WHERE id=?').bind(s,error,id).run();
 try{
  const j=await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(id).first();const a=JSON.parse(j.body);
  if(a.staged.some(x=>x.exp<=now())){await status('reference_expired','Reference expired before execution; do not retry automatically');return;}
  const references=a.staged.map(f=>({fileData:{mimeType:f.mime,fileUri:f.uri}}));
  const res=await env.FETCH('https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent',{method:'POST',headers:{'x-goog-api-key':env.GEMINI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({contents:[{parts:[...references,{text:a.prompt}]}],generationConfig:{responseModalities:['IMAGE'],imageConfig:{aspectRatio:a.aspect_ratio,imageSize:a.resolution}}}),signal:AbortSignal.timeout(110000)});
  if(!res.ok){await res.body?.cancel();await status('upstream_error_'+res.status,'Provider request failed; no automatic retry');return;}
  const bytes=await boundedBytes(res,MAX_BYTES);await env.IMAGES.put(`results/${id}.json`,bytes,{httpMetadata:{contentType:'application/json'}});await status('response_saved');
 }catch{await status('outcome_unknown','Request or storage interrupted; no automatic retry');}
}

async function oauth(req,env,u){const o=u.origin,p=u.pathname;
 if(p==='/.well-known/oauth-protected-resource'||p==='/.well-known/oauth-protected-resource/mcp')return json({resource:o+'/mcp',authorization_servers:[o],scopes_supported:['generate'],bearer_methods_supported:['header']});
 if(p==='/.well-known/oauth-authorization-server')return json({issuer:o,authorization_endpoint:o+'/authorize',token_endpoint:o+'/token',registration_endpoint:o+'/register',response_types_supported:['code'],grant_types_supported:['authorization_code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],scopes_supported:['generate'],authorization_response_iss_parameter_supported:true});
 if(p==='/register'&&req.method==='POST'){const a=await req.json();if(!Array.isArray(a.redirect_uris)||!a.redirect_uris.length||!a.redirect_uris.every(allowedRedirect))return json({error:'invalid_redirect_uri'},400);return json({client_id:'felic-chatgpt',redirect_uris:a.redirect_uris,token_endpoint_auth_method:'none',grant_types:['authorization_code'],response_types:['code']},201);}
 if(p==='/authorize'){
  const a=req.method==='POST'?Object.fromEntries(await req.formData()):Object.fromEntries(u.searchParams);
  if(!allowedRedirect(a.redirect_uri)||a.client_id!=='felic-chatgpt'||a.response_type!=='code'||a.code_challenge_method!=='S256'||!/^[-_a-zA-Z0-9]{43}$/.test(a.code_challenge||'')||(a.resource&&a.resource!==o+'/mcp')||typeof a.state!=='string')return html('Invalid OAuth request',400);
  if(req.method==='GET'){const entries=['redirect_uri','client_id','response_type','code_challenge_method','code_challenge','resource','state','scope'];return html(`<h1>Felic Gemini MCP</h1><p>Authorize ChatGPT to use the studio Gemini image-generation service. Enter the private owner access code.</p><form method="post">${entries.map(k=>`<input type="hidden" name="${k}" value="${escape(a[k]||'')}">`).join('')}<label>Owner access code <input type="password" name="owner" required autocomplete="current-password"></label><button>Authorize</button></form>`,200,'same-origin',new URL(a.redirect_uri).origin);}
  if(req.method!=='POST'||req.headers.get('Origin')!==o||!longSecret(env.OWNER_ACCESS_CODE)||await digest(String(a.owner||''))!==await digest(env.OWNER_ACCESS_CODE))return html('Authorization denied',403);
  const code=random();await env.DB.prepare('INSERT INTO codes VALUES (?,?,?,?,?)').bind(await digest(code),a.code_challenge,a.client_id,a.redirect_uri,now()+300).run();const red=new URL(a.redirect_uri);red.searchParams.set('code',code);red.searchParams.set('state',a.state);red.searchParams.set('iss',o);return new Response(null,{status:303,headers:{Location:red.href,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
 }
 if(p==='/token'&&req.method==='POST'){const a=Object.fromEntries(await req.formData());if(a.grant_type!=='authorization_code'||a.client_id!=='felic-chatgpt'||!allowedRedirect(a.redirect_uri)||typeof a.code!=='string'||typeof a.code_verifier!=='string'||(a.resource&&a.resource!==o+'/mcp'))return json({error:'invalid_grant'},400);const hash=await digest(a.code);const row=await env.DB.prepare('DELETE FROM codes WHERE hash=? AND challenge=? AND client=? AND redirect=? AND expires>? RETURNING hash').bind(hash,await digest(a.code_verifier),a.client_id,a.redirect_uri,now()).first();if(!row)return json({error:'invalid_grant'},400);return json({access_token:await token(env,{kind:'access',aud:o+'/mcp',scope:'generate',exp:now()+86400*7}),token_type:'Bearer',expires_in:86400*7,scope:'generate'});}
 return null;
}
async function handle(req,env){const u=new URL(req.url),o=u.origin,p=u.pathname;if(p==='/health')return json({status:'ok',configured:!!(env.GEMINI_API_KEY&&longSecret(env.SIGNING_SECRET)&&longSecret(env.OWNER_ACCESS_CODE))});if(!longSecret(env.SIGNING_SECRET)||!longSecret(env.OWNER_ACCESS_CODE)||!env.GEMINI_API_KEY)return json({error:'Service not configured'},503);
 const a=await oauth(req,env,u);if(a)return a;
 if(p.startsWith('/view/')||p.startsWith('/raw/')){const id=p.split('/')[2];const ticket=u.searchParams.get('ticket')||'';const claims=await verify(env,ticket);if(!validId(id)||claims?.kind!=='view'||claims.id!==id||claims.aud!==o+'/mcp')return json({error:'Expired or invalid viewer link'},403);if(p.startsWith('/raw/')){const object=await env.IMAGES.get('results/'+id+'.json');return object?new Response(object.body,{headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}}):json({error:'Not found or expired'},404);}
 return html(`<meta name="viewport" content="width=device-width,initial-scale=1"><title>Felic image output</title><style>body{font:16px system-ui;margin:24px;background:#141414;color:white}img{max-width:100%;height:auto}a{color:#9de4ff}</style><h1>Felic image output</h1><p id="status">Loading original image…</p><div id="images"></div><script>const el=document.getElementById('status');(async()=>{const r=await fetch('/raw/${id}?ticket=${ticket}');if(!r.ok)throw Error('File expired or unavailable');const j=await r.json();const parts=j.candidates?.flatMap(c=>c.content?.parts||[])||[];let n=0;for(const p of parts){const d=p.inlineData||p.inline_data;if(!d?.data)continue;const mime=d.mimeType||d.mime_type;if(!['image/png','image/jpeg','image/webp'].includes(mime))continue;const binary=atob(d.data);const bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);const blob=new Blob([bytes],{type:mime});const url=URL.createObjectURL(blob);const img=document.createElement('img');img.src=url;const link=document.createElement('a');link.href=url;link.download='felic-${id}-'+(++n)+'.'+(mime==='image/jpeg'?'jpg':mime.split('/')[1]);link.textContent='Download original image '+n;document.getElementById('images').append(link,document.createElement('br'),img,document.createElement('hr'));}el.textContent=n?'Original output; no resizing or recompression.':'Gemini did not return an image.';})().catch(e=>el.textContent=e.message);</script>`);
 }
 if(p!=='/mcp')return json({error:'not found'},404);const auth=req.headers.get('Authorization')||'';const claims=auth.startsWith('Bearer ')?await verify(env,auth.slice(7)):null;if(claims?.kind!=='access'||claims.aud!==o+'/mcp'||claims.scope!=='generate')return challenged(o);if(req.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST'}});const m=await req.json();if(!m.id&&m.method?.startsWith('notifications/'))return new Response(null,{status:202});let result;switch(m.method){case 'initialize':result={protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(m.params?.protocolVersion)?m.params.protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'felic-gemini-mcp',version:'0.3.1'}};break;case 'ping':result={};break;case 'tools/list':result={tools:[...tools,...(env.EXTRA_TOOLS||[])]};break;case 'tools/call':result=await runTool(env,o,m.params?.name,m.params?.arguments||{});break;default:return json({jsonrpc:'2.0',id:m.id??null,error:{code:-32601,message:'Method not found'}});}return json({jsonrpc:'2.0',id:m.id??null,result});}
export default {async fetch(req,env){try{return await handle(req,env);}catch{return json({error:'Request failed'},500);}}};
export {rates,allowedRedirect,validId,validFileUrl,imageMime};


export {uploadGemini, encodeReferences, referenceSet, ratios};
