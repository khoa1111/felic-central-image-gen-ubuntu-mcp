// Dormant future metadata-only transport. No code or environment switch enables
// network use in this release. No URL is accepted from a gateway/MCP caller.
import https from 'node:https';
import {lookup} from 'node:dns';
import {BlockList,isIP} from 'node:net';
import {rootCertificates} from 'node:tls';
import {Readable} from 'node:stream';
import {assertEndpoint,METADATA_LIVE_RELEASED,fail} from './policy.mjs';
import {loadProviderCredential} from './secrets.mjs';
const blocked=new BlockList();
for(const [addr,bits] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]])blocked.addSubnet(addr,bits,'ipv4');
export function isPublicIPv4(address){return typeof address==='string'&&isIP(address)===4&&!blocked.check(address,'ipv4');}
function publicLookup(host,options,callback){
  // Intentional IPv4-only for the first reviewed metadata release; fail closed
  // when no public IPv4 result. Never fall back to local/IPv6/other endpoints.
  lookup(host,{family:4,all:true},(err,rows)=>{
    if(err||!rows?.length||rows.some(r=>!isPublicIPv4(r.address))){callback(new Error('DNS refused'));return;}
    if(options?.all)callback(null,rows);else callback(null,rows[0].address,4);
  });
}
export function createMetadataHttpsTransport(){
  if(!METADATA_LIVE_RELEASED)fail('offline_locked');
  return async(provider,url,init)=>{
    const u=assertEndpoint(provider,url,init?.method);
    if(!init||Object.keys(init).some(k=>!['method','redirect','signal'].includes(k))||init.redirect!=='error'||!(init.signal instanceof AbortSignal))fail('scope_refused');
    // Credentials never enter this transport as caller-controlled headers.
    const key=loadProviderCredential(provider);
    const headers=provider==='openai'?{Authorization:'Bearer '+key,Accept:'application/json','Accept-Encoding':'identity'}:{'x-goog-api-key':key,Accept:'application/json','Accept-Encoding':'identity'};
    // Only a single connection; node:https does not follow 3xx redirects.
    // Explicit CA trust, SNI, certificate/hostname verification, no proxy agent.
    return new Promise((resolve,reject)=>{
      const req=https.request({protocol:'https:',hostname:u.hostname,port:443,path:u.pathname,method:'GET',
        lookup:publicLookup,family:4,servername:u.hostname,rejectUnauthorized:true,minVersion:'TLSv1.2',
        ca:rootCertificates,agent:false,headers,signal:init.signal,maxHeaderSize:16384},res=>{
          try{
            const headers=new Headers();
            for(const [k,v] of Object.entries(res.headers)){if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(', '):v);}
            const status=res.statusCode;
            // Response doesn't permit bodies for 204/304. Destroy response;
            // dispatcher then handles non-200 without seeing raw headers/body.
            if(status===204||status===205||status===304){res.destroy();resolve(new Response(null,{status,headers}));return;}
            resolve(new Response(Readable.toWeb(res),{status,headers}));
          }catch{res.destroy();reject(new Error('transport failed'));}
        });
      req.on('error',()=>reject(new Error('transport failed')));
      req.end();
    });
  };
}
