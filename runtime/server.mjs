import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import { createProvider } from './app.mjs';
const mode=process.env.FELIC_MODE, role=process.env.ROLE;
if(mode!=='mock'||process.env.FELIC_PAID_ENABLED!=='false')throw Error('Phase 3 runtime is mock-only and requires FELIC_PAID_ENABLED=false');
const bodyLimit=256*1024;
const ports={gemini:Number(process.env.FELIC_GEMINI_WORKER_PORT||8081),openai:Number(process.env.FELIC_OPENAI_WORKER_PORT||8082)};
const gatewayPort=Number(process.env.FELIC_GATEWAY_PORT||8080), workerHost=process.env.FELIC_WORKER_HOST||'worker';
if(!['worker','127.0.0.1'].includes(workerHost)||![ports.gemini,ports.openai,gatewayPort].every(n=>Number.isInteger(n)&&n>0&&n<=65535))throw Error('invalid isolated proxy configuration');
async function requestBytes(req){let n=0;const chunks=[];for await(const c of req){n+=c.length;if(n>bodyLimit)throw Error('request too large');chunks.push(c);}return Buffer.concat(chunks);}
function writeResponse(res,r){res.writeHead(r.status,Object.fromEntries(r.headers));if(!r.body)return res.end();Readable.fromWeb(r.body).on('error',()=>res.destroy()).pipe(res);}
function serve(port,handler){const srv=createServer(async(req,res)=>{try{const target=req.url;if(typeof target!=='string'||!target.startsWith('/')||target.startsWith('//'))return writeResponse(res,Response.json({error:'invalid path'},{status:400}));const body=['GET','HEAD'].includes(req.method)?undefined:await requestBytes(req);await handler(req,res,target,body);}catch{if(!res.headersSent)writeResponse(res,Response.json({error:'request failed'},{status:400}));else res.destroy();}});srv.listen(port,'0.0.0.0');return srv;}
function headersFrom(req){const h=new Headers();for(const [k,v] of Object.entries(req.headers))if(!['host','connection','content-length','transfer-encoding','upgrade','proxy-authorization','proxy-connection','keep-alive','te','trailer','expect'].includes(k)&&v!==undefined)h.set(k,Array.isArray(v)?v.join(','):v);return h;}
const servers=[],apps=[];let timer;
if(role==='worker'){
 const registry=process.env.FELIC_PROJECT_REGISTRY?JSON.parse(readFileSync(process.env.FELIC_PROJECT_REGISTRY,'utf8')):{};
 for(const [provider,port] of Object.entries(ports)){
  const key=provider.toUpperCase(), origin=process.env[`${key}_ORIGIN`];
  const a=await createProvider({provider,mode,dataRoot:process.env.FELIC_DATA_ROOT||'/data',outputRoot:process.env.FELIC_OUTPUT_ROOT||'/outputs',hostOutputRoot:process.env.FELIC_HOST_OUTPUT_ROOT,origin,signingSecret:process.env[`${key}_MOCK_SIGNING_SECRET`],ownerCode:process.env[`${key}_MOCK_OWNER_CODE`],referencesRoot:process.env.FELIC_REFERENCES_ROOT||null,projectRegistry:registry});apps.push(a);
  servers.push(serve(port,async(req,res,path,body)=>{const r=await a.fetch(new Request(origin+path,{method:req.method,headers:headersFrom(req),body:body?.length?body:undefined}));writeResponse(res,r);}));
 }
 timer=setInterval(()=>{for(const a of apps)a.runNext().catch(()=>{});},250);
}else if(['gemini','openai'].includes(role)){
 const port=ports[role];
 servers.push(serve(gatewayPort,async(req,res,path,body)=>{const r=await fetch(`http://${workerHost}:${port}${path}`,{method:req.method,headers:headersFrom(req),body:body?.length?body:undefined,redirect:'manual',signal:AbortSignal.timeout(30000)});writeResponse(res,r);}));
}else throw Error('invalid ROLE');
let stopping=false;for(const signal of ['SIGTERM','SIGINT'])process.on(signal,async()=>{if(stopping)return;stopping=true;clearInterval(timer);await Promise.all(servers.map(s=>new Promise(r=>s.close(r))));await Promise.all(apps.map(a=>a.close()));process.exit(0);});
