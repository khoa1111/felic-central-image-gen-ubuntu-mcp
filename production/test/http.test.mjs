import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {MOCK_PNG} from '../../runtime/mock-provider.mjs';
async function port(){const s=createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const p=s.address().port;await new Promise(r=>s.close(r));return p;}
async function ready(url,child){for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error('staging process exited');try{if((await fetch(url+'/health')).ok)return;}catch{}await sleep(40);}throw Error('staging health timeout');}
async function stop(child){if(child.exitCode===null){child.kill();await once(child,'exit');}}
test('actual three-process local HTTP staging gateways, OAuth, batch and file verification',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'felic-p5-http-')),refs=join(dir,'references'),out=join(dir,'output'),registry=join(dir,'projects.json');
 const ps=[];const [gp,op,gg,og]=await Promise.all([port(),port(),port(),port()]);
 try{
  await mkdir(join(refs,'demo'),{recursive:true});await writeFile(join(refs,'demo','fixture.png'),MOCK_PNG);await writeFile(registry,'{"demo":"demo"}');
  const env={...process.env,FELIC_MODE:'production-staging',FELIC_PAID_ENABLED:'false',FELIC_LIVE_NETWORK:'false',FELIC_GEMINI_WORKER_PORT:String(gp),FELIC_OPENAI_WORKER_PORT:String(op),FELIC_WORKER_HOST:'127.0.0.1',FELIC_DATA_ROOT:join(dir,'data'),FELIC_OUTPUT_ROOT:out,FELIC_HOST_OUTPUT_ROOT:out,FELIC_REFERENCES_ROOT:refs,FELIC_PHASE5A_REGISTRY_FILE:registry,FELIC_PHASE5A_POLICY_FILE:'phase5a.policy.example.json',GEMINI_ORIGIN:'http://127.0.0.1:'+gg,OPENAI_ORIGIN:'http://127.0.0.1:'+og,GEMINI_STAGING_SIGNING_SECRET:'s'.repeat(40),GEMINI_STAGING_OWNER_CODE:'g'.repeat(40),OPENAI_STAGING_SIGNING_SECRET:'v'.repeat(40),OPENAI_STAGING_OWNER_CODE:'o'.repeat(40)};
  delete env.OPENAI_API_KEY;delete env.GEMINI_API_KEY;delete env.GOOGLE_API_KEY;
  const worker=spawn(process.execPath,['production/server.mjs'],{env:{...env,ROLE:'worker'},stdio:'ignore'});ps.push(worker);await ready('http://127.0.0.1:'+gp,worker);await ready('http://127.0.0.1:'+op,worker);
  for(const [provider,p] of [['gemini',gg],['openai',og]]){
    const gateway=spawn(process.execPath,['production/server.mjs'],{env:{...env,ROLE:provider,FELIC_GATEWAY_PORT:String(p)},stdio:'ignore'});ps.push(gateway);
    const origin='http://127.0.0.1:'+p;await ready(origin,gateway);
    const resource=await fetch(origin+'/.well-known/oauth-protected-resource/mcp');assert.equal((await resource.json()).resource,origin+'/mcp');
    assert.equal((await fetch(origin+'/mcp',{method:'POST',body:'{}'})).status,401);
    const verifier='x'.repeat(50),challenge=createHash('sha256').update(verifier).digest('base64url'),redirect='http://127.0.0.1:9876/callback';
    const auth=await fetch(origin+'/authorize',{method:'POST',redirect:'manual',headers:{Origin:origin},body:new URLSearchParams({redirect_uri:redirect,client_id:'felic-chatgpt',response_type:'code',code_challenge_method:'S256',code_challenge:challenge,state:'p5-http',owner:env[provider.toUpperCase()+'_STAGING_OWNER_CODE']})});
    assert.equal(auth.status,303);
    const token=await fetch(origin+'/token',{method:'POST',body:new URLSearchParams({grant_type:'authorization_code',client_id:'felic-chatgpt',redirect_uri:redirect,code:new URL(auth.headers.get('location')).searchParams.get('code'),code_verifier:verifier})});
    assert.equal(token.status,200);const access=(await token.json()).access_token;
    const call=async(name,args={})=>{const r=await fetch(origin+'/mcp',{method:'POST',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});assert.equal(r.status,200);const result=(await r.json()).result;assert.equal(result.isError,undefined,result.content[0].text);return JSON.parse(result.content[0].text);};
    const stat=await call('status');assert.equal(stat.paid_enabled,false);assert.equal(stat.production_network_enabled,false);
    const ref=(await call('stage_nas_references',{project_id:'demo',paths:['fixture.png']})).references[0];
    const job={request_id:'phase5a-http-job-001',prompt:'synthetic local test',reference_ids:[ref.reference_id],approved_reservation_usd:.25,...(provider==='openai'?{model:'gpt-image-2.6-flare',size:'3840x2160',quality:'max'}:{resolution:'4K',aspect_ratio:'21:9'})};
    const q=await call('estimate_batch_cost',{project_id:'demo',items:[job]});
    const batch_request_id='phase5a-http-batch-001';await call('generate_batch',{quote_id:q.quote_id,batch_request_id,confirmed:true});
    let b;for(let i=0;i<100;i++){b=await call('get_batch_status',{batch_request_id});if(b.complete)break;await sleep(50);}
    assert.equal(b.counts.response_saved,1);
    const m=await call('get_batch_manifest',{batch_request_id});assert.deepEqual(await readFile(m.jobs[0].assets[0].host_path),MOCK_PNG);
    assert.equal(m.jobs[0].native_output_verified,false);
  }
 }finally{for(const child of ps.reverse())await stop(child);await rm(dir,{recursive:true,force:true});}
});
test('server process rejects real API key or paid flag before opening sockets',async()=>{
 for(const override of [{FELIC_PAID_ENABLED:'true'},{OPENAI_API_KEY:'test-rejection-sentinel'}]){
  const env={...process.env,FELIC_MODE:'production-staging',FELIC_PAID_ENABLED:'false',FELIC_LIVE_NETWORK:'false',ROLE:'gemini',...override};
  const child=spawn(process.execPath,['production/server.mjs'],{env,stdio:'ignore'});
  const [code]=await once(child,'exit');assert.notEqual(code,0);
 }
});
