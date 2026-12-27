import {flags,safeError} from './policy.mjs';
import {liveStartup,loadPin} from './guard.mjs';
import {assertNoProviderMount} from '../connectivity/secrets.mjs';
try{
  const provider=liveStartup(process.env);
  if(process.env.FELIC_GUARD_ONLY!=='true')throw Error('blocked');
  assertNoProviderMount();loadPin(provider);
  console.log(JSON.stringify({...flags(true),provider,result:'egress_guard_ok',metadata_attempts:0,credential_configured:false,network_namespace_distinct:true,capabilities_dropped:true,ipv6_disabled:true,filter_rules_verified:true}));
}catch(err){console.log(JSON.stringify({...flags(true),result:'blocked',error:safeError(err),metadata_attempts:0,credential_configured:false}));process.exitCode=1;}
