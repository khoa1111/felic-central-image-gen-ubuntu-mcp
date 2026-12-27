// Run ONLY through the owner-reviewed one-shot namespace firewall entrypoint.
// No credentials in argv/env, no provider data/body/error output.
import {flags,safeError} from './policy.mjs';
import {liveStartup,loadPin} from './guard.mjs';
import {readOwnedSecret} from '../connectivity/secrets.mjs';
import {createNativeTransport,runProbe} from './probe.mjs';
let phase='startup',provider;
try{
  provider=liveStartup(process.env);
  if(process.env.FELIC_GUARD_ONLY!=='false')throw new Error('guard only');
  const pin=loadPin(provider);
  phase='credential';
  const credential=readOwnedSecret('/run/felic-provider-secrets',provider);
  phase='probe';
  const fullPin={version:1,...pin};
  const transport=createNativeTransport(provider,fullPin,credential);
  const report=await runProbe({provider,pin:fullPin,credential,transport,simulated:false});
  console.log(JSON.stringify(report));
  process.exitCode=report.result==='ok'?0:1;
}catch(err){
  console.log(JSON.stringify({...flags(false),...(provider?{provider}:{}),result:'blocked',metadata_attempts:0,credential_configured:false,error:phase==='credential'?'credential_unavailable':safeError(err)}));
  process.exitCode=1;
}
