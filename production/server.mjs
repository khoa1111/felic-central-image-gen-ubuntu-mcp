// Isolated Phase 5A server. Only gateway->worker HTTP is real networking.
// All provider requests go through a fixture; no env flag or API key activates live transport.
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createStagingApp } from './mcp.mjs';
import { requireIt } from './catalog.mjs';
const env=process.env,role=env.ROLE;
requireIt(env.FELIC_MODE==='production-staging'&&env.FELIC_PAID_ENABLED==='false'&&env.FELIC_LIVE_NETWORK==='false','Phase 5A offline-only gate');
requireIt(!env.OPENAI_API_KEY&&!env.GEMINI_API_KEY&&!env.GOOGLE_API_KEY,'real provider keys forbidden in Phase 5A');
const ports={gemini:Number(env.FELIC_GEMINI_WORKER_PORT||8081),openai:Number(env.FELIC_OPENAI_WORKER_PORT||8082)},gatewayPort=Number(env.FELIC_GATEWAY_PORT||8080),workerHost=env.FELIC_WORKER_HOST||'worker';
requireIt(['worker','127.0.0.1'].includes(workerHost)&&[...Object.values(ports),gatewayPort].every(n=>Number.isInteger(n)&&n>0&&n<=65535),'invalid staging network configuration');
const BODY_LIMIT=256*1024,servers=[],apps=[];let timer;
async function readBody(req){const chunks=[];let n=0;for await(const b of req){n+=b.length;if(n>BODY_LIMIT)throw Error('body limit exceeded');chunks.push(b);}return Buffer.concat(chunks);}
function requestHeaders(req){const h=new Headers();for(const [k,v] of Object.entries(req.headers))if(!['host','connection','content-length','transfer-encoding','upgrade','proxy-authorization','proxy-connection','keep-alive','te','trailer','expect'].includes(k)&&v!==undefined)h.set(k,Array.isArray(v)?v.join(','):v);return h;}
function write(res,response){res.writeHead(response.status,Object.fromEntries(response.headers));if(!response.body)return res.end();Readable.fromWeb(response.body).on('error',()=>res.destroy()).pipe(res);}
function serve(port,handler){
 const s=createServer(async(req,res)=>{
   try{requireIt(typeof req.url==='string'&&req.url.startsWith('/')&&!req.url.startsWith('//')&&!req.url.includes('\\'),'invalid route');const body=['GET','HEAD'].includes(req.method)?undefined:await readBody(req);await handler(req,res,req.url,body);}
   catch{if(!res.headersSent)write(res,Response.json({error:'request failed'},{status:400}));else res.destroy();}
 });
 s.listen(port,'0.0.0.0');servers.push(s);return s;
}
if(role==='worker'){
 const authSecrets=['GEMINI_STAGING_SIGNING_SECRET','GEMINI_STAGING_OWNER_CODE','OPENAI_STAGING_SIGNING_SECRET','OPENAI_STAGING_OWNER_CODE'].map(k=>env[k]);
 requireIt(authSecrets.every(s=>typeof s==='string'&&s.length>=32)&&new Set(authSecrets).size===4,'four distinct staging-only OAuth secrets required');
 const projects=JSON.parse(readFileSync(env.FELIC_PHASE5A_REGISTRY_FILE,'utf8')),policy=JSON.parse(readFileSync(env.FELIC_PHASE5A_POLICY_FILE,'utf8'));
 for(const [provider,port] of Object.entries(ports)){
   const prefix=provider.toUpperCase(),origin=env[prefix+'_ORIGIN'];
   const app=await createStagingApp({provider,origin,signingSecret:env[prefix+'_STAGING_SIGNING_SECRET'],ownerCode:env[prefix+'_STAGING_OWNER_CODE'],mode:'production-staging',paidEnabled:false,networkEnabled:false,projects,policy,dataRoot:env.FELIC_DATA_ROOT||'/data',outputRoot:env.FELIC_OUTPUT_ROOT||'/outputs',hostOutputRoot:env.FELIC_HOST_OUTPUT_ROOT,referencesRoot:env.FELIC_REFERENCES_ROOT||'/references'});apps.push(app);
   serve(port,async(req,res,path,body)=>write(res,await app.fetch(new Request(origin+path,{method:req.method,headers:requestHeaders(req),body:body?.length?body:undefined}))));
 }
 timer=setInterval(()=>{for(const app of apps)app.runNext().catch(()=>{});},250);
}else if(['gemini','openai'].includes(role)){
 serve(gatewayPort,async(req,res,path,body)=>{
   const r=await fetch('http://'+workerHost+':'+ports[role]+path,{method:req.method,headers:requestHeaders(req),body:body?.length?body:undefined,redirect:'manual',signal:AbortSignal.timeout(30000)});write(res,r);
 });
}else throw Error('invalid ROLE');
let stopping=false;for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{if(stopping)return;stopping=true;clearInterval(timer);await Promise.all(servers.map(s=>new Promise(r=>s.close(r))));await Promise.all(apps.map(a=>a.close()));process.exit(0);});
