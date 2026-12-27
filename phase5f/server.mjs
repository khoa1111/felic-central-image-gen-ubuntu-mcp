// Isolated Phase 5F loopback-only HTTP preview server. Only gateway->worker HTTP is real networking.
// All provider requests go through an in-memory synthetic native-size fixture; no env flag or API key activates live transport.
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createThreeProviderApp } from './mcp.mjs';
import { acquireWorkerLock } from '../phase5c/worker-lock.mjs';
import { requireIt } from '../production/catalog.mjs';
process.umask(0o077);
const env=process.env,role=env.ROLE;
requireIt(env.FELIC_MODE==='three-provider-preview'&&env.FELIC_PAID_ENABLED==='false'&&env.FELIC_LIVE_NETWORK==='false','Phase 5F offline-only gate');
requireIt(!['OPENAI_API_KEY','GEMINI_API_KEY','GOOGLE_API_KEY','FLOW_API_KEY','FLOW_ACCESS_TOKEN','FLOW_COOKIE','GFLOW_TOKEN'].some(k=>Object.hasOwn(env,k)),'real provider keys forbidden in Phase 5F');
const ports={gemini:Number(env.FELIC_GEMINI_WORKER_PORT||8081),openai:Number(env.FELIC_OPENAI_WORKER_PORT||8082),flow:Number(env.FELIC_FLOW_WORKER_PORT||8083)},gatewayPort=Number(env.FELIC_GATEWAY_PORT||8080),workerHost=env.FELIC_WORKER_HOST||'127.0.0.1';
requireIt(workerHost==='127.0.0.1'&&[...Object.values(ports),gatewayPort].every(n=>Number.isInteger(n)&&n>0&&n<=65535),'invalid staging network configuration');
const BODY_LIMIT=256*1024,servers=[],apps=[];let timer,workerLock;
async function readBody(req){const chunks=[];let n=0;for await(const b of req){n+=b.length;if(n>BODY_LIMIT)throw Error('body limit exceeded');chunks.push(b);}return Buffer.concat(chunks);}
function requestHeaders(req){const h=new Headers();for(const [k,v] of Object.entries(req.headers))if(!['host','connection','content-length','transfer-encoding','upgrade','proxy-authorization','proxy-connection','keep-alive','te','trailer','expect'].includes(k)&&v!==undefined)h.set(k,Array.isArray(v)?v.join(','):v);return h;}
function write(res,response){res.writeHead(response.status,Object.fromEntries(response.headers));if(!response.body)return res.end();Readable.fromWeb(response.body).on('error',()=>res.destroy()).pipe(res);}
function serve(port,handler){
 const s=createServer(async(req,res)=>{
   try{requireIt(typeof req.url==='string'&&req.url.startsWith('/')&&!req.url.startsWith('//')&&!req.url.includes('\\'),'invalid route');const body=['GET','HEAD'].includes(req.method)?undefined:await readBody(req);await handler(req,res,req.url,body);}
   catch{if(!res.headersSent)write(res,Response.json({error:'request failed'},{status:400}));else res.destroy();}
 });
 s.listen(port,'127.0.0.1');servers.push(s);return s;
}
if(role==='worker'){
 const authSecrets=['GEMINI_PREVIEW_SIGNING_SECRET','GEMINI_PREVIEW_OWNER_CODE','OPENAI_PREVIEW_SIGNING_SECRET','OPENAI_PREVIEW_OWNER_CODE','FLOW_PREVIEW_SIGNING_SECRET','FLOW_PREVIEW_OWNER_CODE'].map(k=>env[k]);
 requireIt(authSecrets.every(s=>typeof s==='string'&&s.length>=32)&&new Set(authSecrets).size===6,'six distinct staging-only OAuth secrets required');
 requireIt(new Set(['GEMINI_ORIGIN','OPENAI_ORIGIN','FLOW_ORIGIN'].map(k=>env[k])).size===3,'three distinct OAuth origins required');
 const projects=JSON.parse(readFileSync(env.FELIC_PHASE5F_REGISTRY_FILE,'utf8')),policy=JSON.parse(readFileSync(env.FELIC_PHASE5F_POLICY_FILE,'utf8')),totalPolicy=JSON.parse(readFileSync(env.FELIC_PHASE5F_TOTAL_POLICY_FILE,'utf8'));
 requireIt(typeof env.FELIC_DATA_ROOT==='string'&&typeof env.FELIC_OUTPUT_ROOT==='string'&&typeof env.FELIC_HOST_OUTPUT_ROOT==='string'&&typeof env.FELIC_REFERENCES_ROOT==='string','explicit preview data paths required');
 // Acquire before either provider opens the ledger or recovers running rows.
 // Only this single worker process may perform recovery and dispatch.
 workerLock=acquireWorkerLock(env.FELIC_DATA_ROOT);
 for(const [provider,port] of Object.entries(ports)){
   const prefix=provider.toUpperCase(),origin=env[prefix+'_ORIGIN'];
   const app=await createThreeProviderApp({provider,origin,signingSecret:env[prefix+'_PREVIEW_SIGNING_SECRET'],ownerCode:env[prefix+'_PREVIEW_OWNER_CODE'],mode:'three-provider-preview',paidEnabled:false,networkEnabled:false,projects,policy,totalPolicy,dataRoot:env.FELIC_DATA_ROOT||'/data',outputRoot:env.FELIC_OUTPUT_ROOT||'/outputs',hostOutputRoot:env.FELIC_HOST_OUTPUT_ROOT,referencesRoot:env.FELIC_REFERENCES_ROOT||'/references'});apps.push(app);
   serve(port,async(req,res,path,body)=>write(res,await app.fetch(new Request(origin+path,{method:req.method,headers:requestHeaders(req),body:body?.length?body:undefined}))));
 }
 timer=setInterval(()=>{for(const app of apps)app.runNext().catch(()=>{});},250);
}else if(['gemini','openai','flow'].includes(role)){
 serve(gatewayPort,async(req,res,path,body)=>{
   const r=await fetch('http://'+workerHost+':'+ports[role]+path,{method:req.method,headers:requestHeaders(req),body:body?.length?body:undefined,redirect:'manual',signal:AbortSignal.timeout(30000)});write(res,r);
 });
}else throw Error('invalid ROLE');
let stopping=false;for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{if(stopping)return;stopping=true;clearInterval(timer);await Promise.all(servers.map(s=>new Promise(r=>s.close(r))));await Promise.all(apps.map(a=>a.close()));workerLock?.close();process.exit(0);});
