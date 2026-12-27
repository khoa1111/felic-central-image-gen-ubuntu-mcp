// Candidate only. Uses the proven pinned TLS request shape with a dynamic
// validated prompt; no live socket can be opened in Phase 6A.
import https from 'node:https';
import {Readable} from 'node:stream';
import {readFileSync,readlinkSync} from 'node:fs';
import {buildRequest,runOne} from '../canary/transport.mjs';
import {readOwnedSecret} from '../connectivity/secrets.mjs';
import {checkProcessState,loadPin} from '../metadata/guard.mjs';
import {generationEnvelope} from '../phase5e/native-contract.mjs';
import {dispatchEnvelope,normalizeApiResult,handoffMetadata,LIVE_RELEASED} from './dispatch-contract.mjs';
import {requireIt} from '../production/catalog.mjs';
import {privateDirectory,assertEmpty,storeOriginal,storeManifest,writeExclusive} from '../canary/storage.mjs';
export function buildGuardedJobRequest(value,pin,credential,signal){
 const job=dispatchEnvelope(value);
 requireIt(job.provider!=='flow','Flow uses existing loopback OAuth, not API egress');
 const envelope=generationEnvelope(job.provider,job.params);
 const request=buildRequest(job.provider,pin,credential,signal);
 // Only prompt and accepted static shape are reserialized. All network
 // identity, TLS, method, pin, headers and authentication stay from guard.
 requireIt(request.options.path===envelope.path&&request.options.method===envelope.method&&request.options.servername===envelope.host,'pinned request identity mismatch');
 request.body=Buffer.from(JSON.stringify(envelope.body));
 request.options.headers['Content-Length']=String(request.body.length);
 return request;
}
export async function runApiHandoffFixture({value,outputDir,attemptDir,dispatch}){
 requireIt(!LIVE_RELEASED&&typeof dispatch==='function','offline candidate fixture required');
 const e=dispatchEnvelope(value);requireIt(e.provider!=='flow','Flow fixture handled separately');
 const out=privateDirectory(outputDir),attempt=privateDirectory(attemptDir);
 try{
  assertEmpty(out);assertEmpty(attempt);
  // A durable claim/attempt precedes invocation; never retry a dispatch.
  writeExclusive(attempt,'dispatch.marker',Buffer.from(JSON.stringify({provider:e.provider,request_id:e.request_id,reservation:e.reservation,simulated:true})));
  const body=await dispatch(e);
  const {result,meter}=normalizeApiResult(e,body);
  const reply=handoffMetadata(e,result,meter,{simulated:true});
  storeOriginal(out,result.asset,result.bytes);storeManifest(out,reply);
  return reply;
 }finally{out.close();attempt.close();}
}
// Kept behind the compile-time production release gate. The future broker
// may mount only the accepted job, attempt directory, pinned namespace and
// one provider key. This function has no caller-supplied URL, socket, key,
// output path, runtime release override or retry loop.
function nativeOnce(request){
 return new Promise((resolve,reject)=>{
  const req=https.request(request.options,res=>{
   try{
    const headers=new Headers();
    for(const [k,v] of Object.entries(res.headers))if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(', '):v);
    const status=res.statusCode;
    if([204,205,304].includes(status)){res.destroy();resolve(new Response(null,{status,headers}));}
    else resolve(new Response(Readable.toWeb(res),{status,headers}));
   }catch{res.destroy();reject(Error('provider_response_unavailable'));}
  });
  req.on('error',()=>reject(Error('provider_transport_uncertain')));
  req.end(request.body);
 });
}
export async function executeLiveApiJob(value){
 requireIt(LIVE_RELEASED,'phase6a_live_dispatch_locked');
 const e=dispatchEnvelope(value),env=process.env;
 requireIt(e.provider!=='flow'&&env.FELIC_PHASE6A_MODE==='live-job'&&env.FELIC_PHASE6A_PROVIDER===e.provider&&env.FELIC_PHASE6A_RELEASE==='owner-reviewed-production-job-v1','live_job_release_refused');
 for(const k of ['OPENAI_API_KEY','GEMINI_API_KEY','GOOGLE_API_KEY','NODE_TLS_REJECT_UNAUTHORIZED','NODE_OPTIONS','NODE_DEBUG','NODE_DEBUG_NATIVE','NODE_EXTRA_CA_CERTS','SSL_CERT_FILE','SSL_CERT_DIR','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','http_proxy','https_proxy','all_proxy','NODE_USE_ENV_PROXY'])requireIt(!Object.hasOwn(env,k),'unsafe live environment');
 checkProcessState({uid:process.getuid(),gid:process.getgid(),status:readFileSync('/proc/self/status','utf8'),netns:readlinkSync('/proc/self/ns/net'),hostNetns:env.FELIC_HOST_NETNS,ipv6All:readFileSync('/proc/sys/net/ipv6/conf/all/disable_ipv6','utf8').trim(),ipv6Default:readFileSync('/proc/sys/net/ipv6/conf/default/disable_ipv6','utf8').trim(),egressAttested:env.FELIC_EGRESS_ATTESTED});
 const pin={version:1,...loadPin(e.provider)};
 const out=privateDirectory('/run/felic-output');
 let attempt;
 try{
  attempt=privateDirectory('/run/felic-attempt');
  assertEmpty(out);assertEmpty(attempt);
  const credential=readOwnedSecret('/run/felic-provider-secrets',e.provider);
  let used=false,result;
  const report=await runOne({provider:e.provider,simulated:false,
    reserve:()=>writeExclusive(attempt,'dispatch.marker',Buffer.from(JSON.stringify({provider:e.provider,request_id:e.request_id,reservation:e.reservation,simulated:false}))),
    dispatch:signal=>{requireIt(!used,'live_attempt_already_used');used=true;return nativeOnce(buildGuardedJobRequest(e,pin,credential,signal));},
    save:(asset,bytes)=>{storeOriginal(out,asset,bytes);result={asset,bytes};}
  });
  requireIt(report.result==='ok'&&report.generation_attempts===1&&result,'provider outcome unknown; no retry');
  const reply=handoffMetadata(e,result,{usage:report.usage},{simulated:false});
  storeManifest(out,reply);
  return reply;
 }finally{out.close();attempt?.close();}
}
