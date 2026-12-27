from pathlib import Path
base=Path(__file__).resolve().parents[2]
# Keep original recovered baselines untouched; regenerate adapters deterministically.
def replace1(s,old,new):
 assert s.count(old)==1, f'patch anchor count {s.count(old)}: {old[:90]}'
 return s.replace(old,new,1)
p=base/'upstream/openai/worker.js'; s=p.read_text()
# Replace only provider fetch calls, not Worker event handler or browser-side viewer JS.
for old in ['const res = await fetch(file.download_url,','const r = await fetch("https://api.openai.com/v1/models",','const res = await fetch("https://api.openai.com/v1/images/"']:
 s=replace1(s,old,old.replace('await fetch(', 'await env.FETCH('))
s=replace1(s,'enabled: env.FELIC_PAID_ENABLED === "true"','enabled: env.FELIC_MOCK_MODE === true && env.FELIC_PAID_ENABLED === "false"')
s=replace1(s,'api_key_configured: !!env.OPENAI_API_KEY, paid_enabled: cfg(env).enabled, hosting: "cloudflare-workers"','api_key_configured: false, paid_enabled: false, mock_generation_enabled: cfg(env).enabled, simulated: true, hosting: "ubuntu-node-mock"')
s=replace1(s,'storage: "private R2", queue: "Cloudflare Queues"','storage: "private local files + NAS outputs", queue: "SQLite durable queue"')
s=replace1(s,'async function jobResult(env, origin, j) {','async function jobResult(env, origin, j, includeViewer=false) {')
s=replace1(s,'const out = { request_id: j.id, status: j.status,','const out = { simulated: true, paid_enabled: false, request_id: j.id, status: j.status,')
s=replace1(s,'return { quote_id: id, model: p.model,','return { simulated: true, paid_enabled: false, quote_id: id, model: p.model,')
s=replace1(s,'out.viewer_url = origin + "/view/" + j.id + "?ticket=" + ticket;\n    out.note = "Original OpenAI response saved privately. Viewer decodes original bytes, displays actual dimensions and usage if returned. No upscaling or recompression.";','if (includeViewer) out.viewer_url = origin + "/view/" + j.id + "?ticket=" + ticket;\n    const manifest = await env.IMAGES.manifest(j.id);\n    out.assets = manifest?.assets ?? [];\n    out.contains_image = manifest?.contains_image === true;\n    out.actual_dimensions = out.assets.map(x => ({width:x.width,height:x.height}));\n    out.simulated = true;\n    out.note = "Mock output saved as original bytes on isolated NAS target; no paid call. Request include_viewer for private viewer.";')
s=replace1(s,'{ request_id: { type: "string" } }, ["request_id"])];','{ request_id: { type: "string" }, include_viewer: { type: "boolean", default: false } }, ["request_id"])];')
s=replace1(s,'return jobResult(env, origin, await env.DB.prepare("SELECT * FROM cloud_jobs WHERE id=?").bind(a.request_id).first());\n  }\n  if (n === "estimate_cost")','return jobResult(env, origin, await env.DB.prepare("SELECT * FROM cloud_jobs WHERE id=?").bind(a.request_id).first(), a.include_viewer === true);\n  }\n  if (n === "estimate_cost")')
s=replace1(s,'return { model_count: d.data.length, available_models:', 'return { simulated: true, model_count: d.data.length, available_models:')
s=replace1(s,'if (!validId(id)) return;\n  const claimed =','if (!validId(id) || env.FELIC_MOCK_MODE !== true || env.FELIC_PAID_ENABLED !== "false") return;\n  const claimed =')
s=replace1(s,'case "tools/list":\n      result = { tools };','case "tools/list":\n      result = { tools:[...tools,...(env.EXTRA_TOOLS||[])] };')
s=replace1(s,'async function toolCall(env, origin, n, a) {','async function toolCall(env, origin, n, a) {\n  if(env.EXTRA_TOOLS?.some(x=>x.name===n)) return env.EXTRA_CALL(n,a);')
s += "\nexport { token, normalize, imageMime };\n"
s=s.replace('//# sourceMappingURL=worker.js.map','// Adapted from verified deployed bundle; original source map unavailable.')
(base/'runtime/adapters/openai.mjs').write_text(s)
p=base/'upstream/gemini/worker.mjs'; s=p.read_text()
for old in ['started=await fetch(GOOGLE','const sending=fetch(url,','const r=await fetch(file.download_url,','const res=await fetch(\'https://generativelanguage.googleapis.com']:
 s=replace1(s,old,old.replace('fetch(', 'env.FETCH('))
s=replace1(s,"local_daily_limits:{max_images:null,max_budget_usd:null}","simulated:true,local_daily_limits:{max_images:env.GEMINI_MOCK_MAX_JOBS,max_budget_usd:env.GEMINI_MOCK_MAX_MILLI/1000}")
s=replace1(s,"const tools = [\n", "const tools = [\n {name:'status',description:'Read local mock runtime status; no paid calls.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}},\n")
s=replace1(s,"async function runTool(env,origin,name,a){\n", "async function runTool(env,origin,name,a){\n if(name==='status')return output({hosting:'ubuntu-node-mock',paid_enabled:false,api_key_configured:false,mock_generation_enabled:env.FELIC_MOCK_MODE===true,storage:'private local files + NAS outputs',queue:'SQLite durable queue',simulated:true});\n")
s=replace1(s,"properties:{request_id:{type:'string'}},required:['request_id'],additionalProperties:false},annotations:{readOnlyHint:true}}", "properties:{request_id:{type:'string'},include_viewer:{type:'boolean',default:false}},required:['request_id'],additionalProperties:false},annotations:{readOnlyHint:true}}")
s=replace1(s,"async function jobResult(env,origin,j){if(!j)return output({status:'not_found'},true);const data={status:j.status,request_id:j.id,resolution:j.size};if(j.status==='response_saved'){const t=await token(env,{kind:'view',id:j.id,exp:now()+3600});data.viewer_url=`${origin}/view/${j.id}?ticket=${t}`;data.note='Open viewer to inspect and download original image; response may contain no image if Gemini refused.';}return output(data);}","async function jobResult(env,origin,j,includeViewer=false){if(!j)return output({status:'not_found'},true);const data={status:j.status,request_id:j.id,resolution:j.size,simulated:true};if(j.status==='response_saved'){if(includeViewer){const t=await token(env,{kind:'view',id:j.id,aud:origin+'/mcp',exp:now()+3600});data.viewer_url=`${origin}/view/${j.id}?ticket=${t}`;}const manifest=await env.IMAGES.manifest(j.id);data.assets=manifest?.assets??[];data.contains_image=manifest?.contains_image===true;data.actual_dimensions=data.assets.map(x=>({width:x.width,height:x.height}));data.note='Mock original bytes saved locally; no paid call. Request include_viewer for a private viewer.';}if(j.error)data.error=j.error;return output(data);}")
s=replace1(s,"return jobResult(env,origin,await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(a.request_id).first());}\n if(!['generate_image'", "return jobResult(env,origin,await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(a.request_id).first(),a.include_viewer===true);}\n if(!['generate_image'")
s=replace1(s,"const old=await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(a.request_id).first();if(old)return jobResult(env,origin,old);", "const old=await env.DB.prepare('SELECT * FROM jobs WHERE id=?').bind(a.request_id).first();if(old)return jobResult(env,origin,old);\n if(env.FELIC_MOCK_MODE!==true||env.FELIC_PAID_ENABLED!=='false')return output({error:'Paid generation disabled'},true);")
s=replace1(s,"let references;try{references=(await referenceSet(env,origin,files,ids,refs)).map(f=>({fileData:{mimeType:f.mime,fileUri:f.uri}}));}","let staged;try{staged=await referenceSet(env,origin,files,ids,refs);}")
start=s.index(' // Unique ID is recorded before billing;');end=s.index('\nasync function oauth',start)
s=s[:start]+''' // Mock-only atomic reservation and durable job body; no automatic replay of claimed jobs.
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
''' + s[end:]
s=replace1(s,"claims?.kind!=='view'||claims.id!==id", "claims?.kind!=='view'||claims.id!==id||claims.aud!==o+'/mcp'")
s=replace1(s,"case 'tools/list':result={tools};", "case 'tools/list':result={tools:[...tools,...(env.EXTRA_TOOLS||[])]};")
s=replace1(s,"async function runTool(env,origin,name,a){\n", "async function runTool(env,origin,name,a){\n if(env.EXTRA_TOOLS?.some(x=>x.name===name)){try{return output(await env.EXTRA_CALL(name,a));}catch(e){return output({error:e.message},true);}}\n")
s += "\nexport {uploadGemini, encodeReferences, referenceSet, ratios};\n"
(base/'runtime/adapters/gemini.mjs').write_text(s)
