import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {oneJob,REQ,ID} from '../canary.mjs';
import {syntheticPNG} from '../../phase5e/fixture.mjs';

async function fixture(){
 const root=await mkdtemp(join(tmpdir(),'flow-live-canary-test-'));
 const out=join(root,'out');await mkdir(out,{mode:0o700});
 const path=REQ.request_id+'/central-native-2k/native_2k/fixture.png';
 const bytes=syntheticPNG(3061,1312);
 const native={width:3061,height:1312,bytes:bytes.length,format:'PNG',file:path};
 const options={ledger:join(root,'one.sqlite'),output:out,simulated:true,wait:async()=>{},reader:async()=>bytes};
 return {root,options,bytes,native,job:{job_id:REQ.request_id,requested:1,status:'completed',results:[{name:'central-native-2k',status:'native_saved',model:'nano3',requested_resolution:'2k',native_verified:true,upscale_status:'not_requested_or_disabled',native}]}};
}
test('one job uses new 76-char provider id, full decoder, exclusive NAS original and durable ledger',async()=>{
 const f=await fixture();let calls=0;
 try{
  assert.equal(REQ.request_id.length,76);
  const client={generate:async a=>{calls++;assert.deepEqual(a,REQ);return f.job;},status:async()=>{throw Error('unexpected');},original:async()=>({...f.native,sha256:createHash('sha256').update(f.bytes).digest('hex'),url:'https://never.invalid/'})};
  const r=await oneJob({...f.options,client});assert.equal(calls,1);assert.equal(r.result,'PASS');assert.equal(r.simulated,true);assert.equal(r.provider_native_generation_verified,false);
  assert.deepEqual(await readFile(join(f.options.output,'original-01.png')),f.bytes);
  const db=new DatabaseSync(f.options.ledger);assert.equal(db.prepare('select status from canary where id=?').get(ID).status,'response_saved');db.close();
  await assert.rejects(oneJob({...f.options,client}));assert.equal(calls,1);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
test('timeout/refused generation permanently consumes one local ticket, no replay',async()=>{
 const f=await fixture();let calls=0;
 try{
  const client={generate:async()=>{calls++;throw Error('fixture uncertain');},status:async()=>{},original:async()=>{}};
  await assert.rejects(oneJob({...f.options,client}));
  const db=new DatabaseSync(f.options.ledger);const row=db.prepare('select status,flow_local_tickets from canary').get();db.close();assert.equal(row.status,'outcome_unknown');assert.equal(row.flow_local_tickets,1);
  await assert.rejects(oneJob({...f.options,client}));assert.equal(calls,1);
 }finally{await rm(f.root,{recursive:true,force:true});}
});
