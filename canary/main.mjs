import {guardedStartup,pinFor,reportBase,safeError,fail} from './policy.mjs';
import {assertNoProviderMount,readOwnedSecret} from '../connectivity/secrets.mjs';
import {privateDirectory,assertEmpty,guardWrite,reserveAttempt,storeOriginal,storeManifest} from './storage.mjs';
import {nativeDispatcher,runOne} from './transport.mjs';
let provider,mode,out,state,report;
try{
 ({provider,mode}=guardedStartup(process.env));const pin=pinFor(provider);
 out=privateDirectory('/run/felic-output');
 assertEmpty(out);
 if(mode==='guard'){
  assertNoProviderMount();guardWrite(out);
  report={...reportBase(provider,true),result:'egress_guard_ok',generation_attempts:0,credential_configured:false,network_namespace_distinct:true,capabilities_dropped:true,ipv6_disabled:true,filter_rules_verified:true,output_write_verified:true};
 }else{
  state=privateDirectory('/run/felic-attempt');
  // An existing marker refuses before reading the key or opening a socket.
  assertEmpty(state);
  let credential;try{credential=readOwnedSecret('/run/felic-provider-secrets',provider);}catch{fail('credential_unavailable');}
  const dispatch=nativeDispatcher(provider,pin,credential);
  report=await runOne({provider,dispatch,reserve:()=>reserveAttempt(state,provider),save:(asset,bytes)=>storeOriginal(out,asset,bytes),simulated:false});
  report.credential_configured=true;
  try{storeManifest(out,report);}catch{report={...report,result:'blocked',error:'output_unavailable'};}
 }
}catch(e){
 report={...(provider?reportBase(provider,mode!=='live'):{mode:'phase5d-canary'}),result:'blocked',generation_attempts:0,error:safeError(e)};
}finally{
 try{out?.close();}catch{}try{state?.close();}catch{}
}
console.log(JSON.stringify(report)); // finite safe report only; no raw body, key or base64.
process.exitCode=['ok','egress_guard_ok'].includes(report.result)?0:1;
