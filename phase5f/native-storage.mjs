// Native-size fixture storage. No overwrite of an original, no raw provider
// JSON saved, no image bytes in MCP metadata. Future deployment must isolate
// the decoder from provider networking and use the owner's dedicated NAS root.
import {mkdirSync,lstatSync,chmodSync,realpathSync,openSync,fstatSync,readFileSync,closeSync,constants} from 'node:fs';
import {resolve,dirname,join,posix} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {assertEmpty,privateDirectory,writeExclusive} from '../canary/storage.mjs';
import {CombinedPreviewStorage} from '../phase5c/storage-serial.mjs';
import {requireIt} from '../production/catalog.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export function ensurePrivateDir(p,exclusive=false){
 requireIt(resolve(p)===p&&realpathSync(dirname(p))===dirname(p),'unsafe parent directory');
 let made=false;
 try{mkdirSync(p,{mode:0o700});made=true;}catch(e){if(e.code!=='EEXIST'||exclusive)throw e;}
 const s=lstatSync(p);
 requireIt(s.isDirectory()&&!s.isSymbolicLink()&&s.uid===process.getuid()&&realpathSync(p)===p,'unsafe directory owner/path');
 // setgid can be inherited from an administrator-controlled NAS root.
 if(made&&(s.mode&0o7777)===0o2700)chmodSync(p,0o700);
 const d=privateDirectory(p);d.close();
 return p;
}
function fullDecode(asset,bytes){
 const formats={'image/png':'PNG','image/jpeg':'JPEG','image/webp':'WEBP'},fmt=formats[asset.mime_type];
 requireIt(fmt&&Buffer.isBuffer(bytes)&&bytes.length===asset.bytes&&sha(bytes)===asset.sha256,'original metadata mismatch');
 const limit=['-limit','memory','256MiB','-limit','map','512MiB','-limit','disk','512MiB','-regard-warnings'],opts={input:bytes,timeout:30000,maxBuffer:65536,env:{PATH:process.env.PATH,MAGICK_THREAD_LIMIT:'1'},stdio:['pipe','pipe','pipe']};
 // Force the already-validated raster format; do not pass user filenames/URLs.
 execFileSync('convert',[...limit,fmt+':-','null:'],opts);
 const dimensions=execFileSync('identify',[...limit,'-format','%m %w %h\n',fmt+':-'],opts).toString().trim();
 requireIt(dimensions===fmt+' '+asset.width+' '+asset.height,'full decoder output mismatch');
}
function boundedRead(dir,name,max){
 requireIt(/^(manifest\.json|original-01\.(png|jpg|webp))$/.test(name),'invalid original name');
 const fd=openSync(dir.base+'/'+name,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const st=fstatSync(fd);requireIt(st.isFile()&&st.uid===process.getuid()&&st.nlink===1&&(st.mode&0o7777)===0o600&&st.size>0&&st.size<=max,'unsafe file metadata');
 const b=readFileSync(fd);requireIt(b.length===st.size,'original size changed');return b;
 }finally{closeSync(fd);}
}
export class NativePreviewStorage extends CombinedPreviewStorage{
 async init(){
   ensurePrivateDir(dirname(this.data));ensurePrivateDir(this.data);ensurePrivateDir(this.output);
 }
 prepare(project,batch,id){
   const segs=this.jobSegments(project,batch,id);
   let p=this.output;for(const [i,s] of segs.entries())p=ensurePrivateDir(join(p,s),i===segs.length-1);
   const d=privateDirectory(p);try{assertEmpty(d);}finally{d.close();}
 }
 async saveNative(project,batch,id,result,params,meter){
   const segs=this.jobSegments(project,batch,id),folder=join(this.output,...segs),d=privateDirectory(folder);
   try{
     assertEmpty(d);const {asset,bytes}=result;
     requireIt(asset.native_dimension_match,'native dimensions not verified');
     fullDecode(asset,bytes);
     writeExclusive(d,asset.file,bytes);
     requireIt(sha(boundedRead(d,asset.file,48_000_000))===asset.sha256,'stored original checksum mismatch');
     const {file,...rest}=asset,relative_path=posix.join(...segs,file);
     const manifest={provider:this.provider,project_id:project,batch_request_id:batch,request_id:id,simulated:true,paid_enabled:false,native_output_verified:true,provider_native_generation_verified:false,full_decode_verified:true,request:{model:params.model,...(this.provider==='openai'?{size:params.size,quality:params.quality}:{resolution:params.resolution,aspect_ratio:params.aspect_ratio,...(this.provider==='flow'?{upscale_4k:false}:{})})},assets:[{...rest,relative_path,host_path:posix.join(this.host,relative_path)}],contains_image:true,...(this.provider==='flow'?{flow_source_relative_path:result.source_relative_path,flow_source_is_fixture:true}:{}),...meter};
     writeExclusive(d,'manifest.json',Buffer.from(JSON.stringify(manifest,null,2)+'\n'));return manifest;
   }finally{d.close();}
 }
 async manifest(project,batch,id){
   const segs=this.jobSegments(project,batch,id),d=privateDirectory(join(this.output,...segs));
   try{
     const m=JSON.parse(boundedRead(d,'manifest.json',1_000_000));
     requireIt(m.provider===this.provider&&m.request_id===id&&m.batch_request_id===batch&&m.project_id===project&&m.simulated===true&&m.full_decode_verified===true&&m.assets?.length===1,'manifest mismatch');
     const a=m.assets[0],file=a.relative_path.split('/').at(-1);
     requireIt(a.relative_path===posix.join(...segs,file)&&a.host_path===posix.join(this.host,a.relative_path),'manifest path mismatch');
     requireIt(sha(boundedRead(d,file,48_000_000))===a.sha256,'stored original checksum mismatch');return m;
   }finally{d.close();}
 }
}
