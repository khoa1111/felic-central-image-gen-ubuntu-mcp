// Reuse the accepted provider OAuth implementations for *only* their authorization routes.
// Legacy image/asset/generation routes are never reachable through Phase 5C.
import { createHmac,timingSafeEqual } from 'node:crypto';
import openai from '../runtime/adapters/openai.mjs';
import gemini from '../runtime/adapters/gemini.mjs';
import { createCombinedPreviewQueue } from './combined-queue.mjs';
import { requireIt,now } from '../production/catalog.mjs';
const AUTH_PATHS=new Set(['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp','/.well-known/oauth-authorization-server','/register','/authorize','/token']);
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
function access(auth,secret,origin){
 try{
   if(typeof auth!=='string'||!auth.startsWith('Bearer ')||auth.length>4096)return false;
   const [payload,sig,...rest]=auth.slice(7).split('.');
   if(rest.length||!payload||!sig||!/^[A-Za-z0-9_-]+$/.test(payload)||!/^[A-Za-z0-9_-]+$/.test(sig))return false;
   const actual=Buffer.from(sig,'base64url'),expected=createHmac('sha256',secret).update(payload).digest();
   if(actual.length!==expected.length||!timingSafeEqual(actual,expected))return false;
   const c=JSON.parse(Buffer.from(payload,'base64url').toString('utf8'));
   return c.kind==='access'&&c.scope==='generate'&&c.aud===origin+'/mcp'&&Number.isSafeInteger(c.exp)&&c.exp>now()&&c.exp<=now()+7*86400;
 }catch{return false;}
}
function safeError(e){return e?.code?'local file/database validation failed':typeof e?.message==='string'&&e.message.length<=200?e.message:'request failed';}
export async function createCombinedPreviewApp(options){
 const {provider,origin,signingSecret,ownerCode}=options,u=new URL(origin);
 requireIt(u.origin===origin&&u.protocol==='http:'&&u.hostname==='127.0.0.1'&&!!u.port&&!u.username&&!u.password,'Phase 5C requires a canonical IPv4 loopback origin');
 requireIt(typeof signingSecret==='string'&&signingSecret.length>=32&&typeof ownerCode==='string'&&ownerCode.length>=32&&signingSecret!==ownerCode,'fresh distinct staging OAuth secrets required');
 const q=await createCombinedPreviewQueue(options),legacy=provider==='openai'?openai:gemini;
 // Only the OAuth code and signing secret fields are reused, with explicit dummy configuration
 // to satisfy the inherited OAuth handler's service-config check. No FETCH or API key exists.
 const authEnv={DB:q.DB,SIGNING_SECRET:signingSecret,OWNER_ACCESS_CODE:ownerCode,OPENAI_API_KEY:'phase5c-offline-not-a-key',GEMINI_API_KEY:'phase5c-offline-not-a-key'};
 function challenge(){return json({error:'unauthorized'},401,{'WWW-Authenticate':`Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp", scope="generate"`});}
 return {...q,async fetch(req){
   try{
     const target=new URL(req.url);if(target.origin!==origin)return json({error:'canonical origin mismatch'},400);
     const p=target.pathname;if(p==='/health')return json({status:'ok',mode:'combined-budget-preview',paid_enabled:false,live_network_enabled:false});
     if(AUTH_PATHS.has(p))return legacy.fetch(req,authEnv);
     if(p!=='/mcp')return json({error:'not found'},404);
     const h=req.headers.get('Origin');if(h&&h!==origin)return json({error:'invalid Origin'},403);
     if(!access(req.headers.get('Authorization'),signingSecret,origin))return challenge();
     if(req.method!=='POST')return new Response(null,{status:405,headers:{Allow:'POST'}});
     const msg=await req.json();if(!msg||msg.jsonrpc!=='2.0'||typeof msg.method!=='string')return json({jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid Request'}},400);
     if(msg.id===undefined&&msg.method.startsWith('notifications/'))return new Response(null,{status:202});
     let result;
     if(msg.method==='initialize'){result={protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(msg.params?.protocolVersion)?msg.params.protocolVersion:'2025-11-25',capabilities:{tools:{}},serverInfo:{name:'felic-'+provider+'-phase5c-offline',version:'0.5.1-offline'}};}
     else if(msg.method==='ping')result={};
     else if(msg.method==='tools/list')result={tools:q.tools};
     else if(msg.method==='tools/call'){
       try{const data=await q.call(msg.params?.name,msg.params?.arguments??{});result={content:[{type:'text',text:JSON.stringify(data)}]};}
       catch(e){result={isError:true,content:[{type:'text',text:JSON.stringify({error:safeError(e),paid_enabled:false})}]};}
     }else return json({jsonrpc:'2.0',id:msg.id??null,error:{code:-32601,message:'Method not found'}});
     return json({jsonrpc:'2.0',id:msg.id??null,result});
   }catch{return json({error:'request failed'},400);}
 }};
}
