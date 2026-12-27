// One isolated native Flow job. Only metadata crosses the private socket.
// No network, API keys, public downloads, arbitrary prompts, or replay.
import net from 'node:net';
import {networkInterfaces} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,fstatSync,readFileSync,constants} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {runFlowBridge,flowEnvelope,readFlowOriginal,flowMeter,FLOW_WIDTH,FLOW_HEIGHT} from '../phase5f/flow-adapter.mjs';
import {privateDirectory,assertEmpty,guardWrite,writeExclusive} from '../canary/storage.mjs';
export const ID='phase5f5-flow-live-canary-001';
export const PARAMS=Object.freeze({model:'nano3',prompt:'One polished cobalt-blue metallic sphere, centered in a neutral gray seamless studio, subtle realistic reflections and soft cinematic lighting, wide clean composition, no text.',resolution:'2k',aspect_ratio:'21:9',upscale_4k:false});
export const REQ=flowEnvelope(ID,PARAMS);
const SOCKET='/bridge/bridge.sock';
const sha=b=>createHash('sha256').update(b).digest('hex');
function check(x,msg){if(!x)throw Error(msg);}
export function socketCall(op,args,path=SOCKET){
 return new Promise((resolve,reject)=>{
  let buf='',finished=false;
  const sock=net.createConnection({path});sock.setEncoding('utf8');sock.setTimeout(28000);
  const end=(err,out)=>{if(finished)return;finished=true;sock.destroy();err?reject(err):resolve(out);};
  sock.on('connect',()=>sock.write(JSON.stringify({op,args})+'\n'));
  sock.on('data',chunk=>{buf+=chunk;if(buf.length>196608)return end(Error('socket reply over limit'));if(buf.includes('\n')){try{const [line,rest]=buf.split('\n',2);check(rest==='','extra socket reply');const d=JSON.parse(line);check(d.ok===true&&d.result&&typeof d.result==='object','local MCP operation refused');end(null,d.result);}catch(e){end(e);}}});
  sock.on('timeout',()=>end(Error('local MCP timeout; no retry')));
  sock.on('error',()=>end(Error('local MCP disconnected; no retry')));
  sock.on('end',()=>end(Error('local MCP incomplete')));
 });
}
export function decodePNG(bytes,w,h){
 const limits=['-limit','memory','256MiB','-limit','map','512MiB','-limit','disk','512MiB','-regard-warnings'];
 const opts={input:bytes,timeout:30000,maxBuffer:65536,env:{PATH:process.env.PATH,MAGICK_THREAD_LIMIT:'1'},stdio:['pipe','pipe','pipe']};
 execFileSync('convert',[...limits,'PNG:-','null:'],opts);
 const dim=execFileSync('identify',[...limits,'-format','%m %w %h\n','PNG:-'],opts).toString().trim();
 check(dim===`PNG ${w} ${h}`,'full decoder dimensions wrong');
}
export async function oneJob({ledger,output,client,reader,decode=decodePNG,wait,simulated=false}){
 const d=privateDirectory(output);
 let db;
 const now=()=>Math.floor(Date.now()/1000);
 try{
  assertEmpty(d);guardWrite(d);
  db=new DatabaseSync(ledger);
  db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS canary(id TEXT PRIMARY KEY, provider_request_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL, flow_local_tickets INTEGER NOT NULL CHECK(flow_local_tickets=1), created INTEGER NOT NULL, finished INTEGER, sha256 TEXT)");
  check(db.prepare('SELECT count(*) AS n FROM canary').get().n===0,'canary ledger already used; no replay');
  db.exec('BEGIN IMMEDIATE');
  db.prepare("INSERT INTO canary(id,provider_request_id,status,flow_local_tickets,created) VALUES(?,?,'running',1,?)").run(ID,REQ.request_id,now());
  db.exec('COMMIT');
  try{
   const result=await runFlowBridge({id:ID,params:PARAMS,client,readOriginal:reader,...(wait?{wait}:{})});
   const {asset,bytes}=result;
   check(asset.native_dimension_match&&asset.width===FLOW_WIDTH&&asset.height===FLOW_HEIGHT,'native dimensions wrong');
   decode(bytes,asset.width,asset.height);
   writeExclusive(d,'original-01.png',bytes);
   const fd=openSync(d.base+'/original-01.png',constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);let stored;
   try{const s=fstatSync(fd);check(s.isFile()&&s.nlink===1&&s.size===asset.bytes,'saved file invalid');stored=readFileSync(fd);}finally{closeSync(fd);}
   check(sha(stored)===asset.sha256,'NAS checksum mismatch');
   const manifest={result:'PASS',provider:'flow',mode:'phase5f5-one-shot',simulated,provider_job_id:result.provider_job_id,request_id:ID,flow_local_tickets:1,generation_attempts:1,upload_calls:0,upscale_4k:false,asset,source_relative_path:result.source_relative_path,full_decode_verified:true,nas_sha256_verified:true,provider_native_generation_verified:!simulated,...flowMeter()};
   writeExclusive(d,'manifest.json',Buffer.from(JSON.stringify(manifest,null,2)+'\n'));
   db.prepare("UPDATE canary SET status='response_saved',finished=?,sha256=? WHERE id=? AND status='running'").run(now(),asset.sha256,ID);
   return manifest;
  }catch(e){
   db.prepare("UPDATE canary SET status='outcome_unknown',finished=? WHERE id=? AND status='running'").run(now(),ID);
   throw e;
  }
 }finally{db?.close();d.close();}
}
async function main(){
 process.umask(0o077);
 check(process.argv.length===2,'arguments forbidden');
 check(process.getuid()>0,'nonroot required');
 check(Object.keys(networkInterfaces()).every(k=>k==='lo'),'network-none container required');
 check(REQ.request_id.length<=80,'Flow request id exceeds actual limit');
 // Decoder itself must be available before dispatch.
 execFileSync('convert',['-version'],{timeout:5000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
 execFileSync('identify',['-version'],{timeout:5000,maxBuffer:65536,stdio:['ignore','pipe','pipe']});
 const manifest=await oneJob({ledger:'/ledger/one-shot.sqlite',output:'/output',
     client:{generate:a=>socketCall('generate_image',a),status:a=>socketCall('job_status',a),original:a=>socketCall('get_original_image',a)},
     reader:(rid,file,n)=>readFlowOriginal('/flow-output',rid,file,n)});
 console.log(JSON.stringify(manifest));
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1])main().catch(()=>{console.error('BLOCKED: Flow canary incomplete; preserve ledger, output and attempt markers. No retry.');process.exitCode=1;});
