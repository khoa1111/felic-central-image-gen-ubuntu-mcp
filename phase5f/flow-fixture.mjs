// Synthetic transport shaped like the directly observed Flow tool results.
// No process, API, URL download, network, or real Flow output root.
import {createHash} from 'node:crypto';
import {syntheticPNG} from '../phase5e/fixture.mjs';
import {runFlowBridge,remoteFlowId,FLOW_WIDTH,FLOW_HEIGHT} from './flow-adapter.mjs';
let template;
export function createFlowFixture(){
 const calls=[];let failure;
 return {calls,failNext(kind){failure=kind;},
  async generate(params,id){
   const fault=failure;failure=null;const rid=remoteFlowId(id);
   const templateBytes=template??=syntheticPNG(FLOW_WIDTH,FLOW_HEIGHT);
   const bytes=fault==='decode'?templateBytes.subarray(0,33):templateBytes;
   const path=rid+'/central-native-2k/native_2k/fixture-original.png';
   const digest=createHash('sha256').update(bytes).digest('hex');
   const native={width:fault==='dimensions'?2:FLOW_WIDTH,height:FLOW_HEIGHT,bytes:bytes.length,format:'PNG',file:fault==='path'?'../bad.png':path};
   const job={job_id:rid,status:'completed',requested:1,results:[{name:'central-native-2k',status:'native_saved',model:'nano3',requested_resolution:'2k',native,native_verified:true,upscale_status:'not_requested_or_disabled'}]};
   const client={
    generate:async args=>{calls.push({tool:'generate_image',request_id:args.request_id});if(fault==='transport')throw Error('uncertain fixture dispatch');return {job_id:rid,status:'queued',requested:1,results:[]};},
    status:async()=>{calls.push({tool:'job_status',job_id:rid});if(fault==='blocked')return {...job,status:'blocked'};if(fault==='multiple')return {...job,results:[...job.results,...job.results]};if(fault==='poll_timeout')return {...job,status:'running',results:[]};return job;},
    original:async()=>{calls.push({tool:'get_original_image',job_id:rid});return {...native,sha256:fault==='hash'?'0'.repeat(64):digest,url:'https://fixture.invalid/never-access'};}
   };
   return runFlowBridge({id,params,client,readOriginal:async()=>bytes,wait:async()=>{},maxPoll:2});
  }
 };
}
