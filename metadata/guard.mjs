// Startup assertions on the *actual* probe process; no key values in reports.
import {readFileSync,readlinkSync} from 'node:fs';
import {validatePins,assertStartup,fail} from './policy.mjs';
export function checkProcessState({uid,gid,status,netns,hostNetns,ipv6All,ipv6Default,egressAttested}){
  const caps=Object.fromEntries([...status.matchAll(/^(CapInh|CapPrm|CapEff|CapBnd|CapAmb|NoNewPrivs):\s*([0-9a-fA-F]+)$/gm)].map(m=>[m[1],m[2]]));
  if(!Number.isSafeInteger(uid)||uid<1||!Number.isSafeInteger(gid)||gid<1||typeof netns!=='string'||!/^net:\[\d+\]$/.test(netns)||typeof hostNetns!=='string'||!/^net:\[\d+\]$/.test(hostNetns)||netns===hostNetns||ipv6All!=='1'||ipv6Default!=='1'||egressAttested!=='v1'||caps.NoNewPrivs!=='1'||['CapInh','CapPrm','CapEff','CapBnd','CapAmb'].some(k=>!caps[k]||!/^0+$/.test(caps[k])))fail('egress_unverified');
}
export function loadPin(provider){
  try{
    const data=readFileSync('/run/felic-pin/pin.json','utf8');
    if(data.length>4096)fail('pin_invalid');
    return validatePins(JSON.parse(data),provider);
  }catch{fail('pin_invalid');}
}
export function liveStartup(env){
  assertStartup(env);
  checkProcessState({uid:process.getuid(),gid:process.getgid(),status:readFileSync('/proc/self/status','utf8'),netns:readlinkSync('/proc/self/ns/net'),hostNetns:env.FELIC_HOST_NETNS,ipv6All:readFileSync('/proc/sys/net/ipv6/conf/all/disable_ipv6','utf8').trim(),ipv6Default:readFileSync('/proc/sys/net/ipv6/conf/default/disable_ipv6','utf8').trim(),egressAttested:env.FELIC_EGRESS_ATTESTED});
  return env.FELIC_METADATA_PROVIDER;
}
