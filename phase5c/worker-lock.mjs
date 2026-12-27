// Linux flock held by the worker's own file descriptor. No PID-file guess,
// lease timeout, or lock deletion; kernel releases it after process death.
import {openSync,closeSync,fstatSync,realpathSync,constants,mkdirSync,lstatSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
export function acquireWorkerLock(root){
 if(typeof root!=='string'||resolve(root)!==root)throw Error('invalid isolated data root');
 mkdirSync(root,{recursive:true,mode:0o700});
 const d=lstatSync(root);
 if(!d.isDirectory()||realpathSync(root)!==root||d.uid!==process.getuid()||(d.mode&0o7777)!==0o700)throw Error('private worker data root required');
 const p=join(root,'phase5c-worker.lock');
 const fd=openSync(p,constants.O_CREAT|constants.O_RDWR|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600);
 try{
   const s=fstatSync(fd);
   if(!s.isFile()||s.uid!==process.getuid()||s.nlink!==1||(s.mode&0o7777)!==0o600)throw Error('unsafe worker lock file');
   // The child inherits exactly the same open file description at fd 3.
   // flock survives child exit until the parent closes its descriptor.
   const result=spawnSync('/usr/bin/flock',['-n','-x','3'],{stdio:['ignore','ignore','ignore',fd],timeout:5000});
   if(result.status!==0||result.error)throw Error('another worker owns the isolated ledger, or flock unavailable');
   if(realpathSync('/proc/self/fd/'+fd)!==p)throw Error('worker lock path changed');
   let closed=false;
   return Object.freeze({close(){if(!closed){closed=true;closeSync(fd);}}});
 }catch(e){closeSync(fd);throw e;}
}
