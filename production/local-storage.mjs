// Local staging snapshots and original provider bytes; no public source/preview route.
import { promises as fs,constants } from 'node:fs';
import { join,dirname,resolve,posix,isAbsolute } from 'node:path';
import { createHash,randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { imageInfo } from '../runtime/storage.mjs';
import { ID,PROJECT,SHA,MAX_REFERENCE_BYTES,requireIt } from './catalog.mjs';
const run=promisify(execFile),MAX_RAW=64_000_000,MAX_IMAGE=48_000_000,MAX_PIXELS=40_000_000;
export const sha=b=>createHash('sha256').update(b).digest('hex');
export function parts(s,empty=false){
  if(empty&&s==='')return [];
  requireIt(typeof s==='string'&&s.length>0&&s.length<=2048&&!isAbsolute(s)&&!s.includes('\\')&&!s.includes('\0'),'invalid relative asset path');
  const p=s.split('/');requireIt(p.every(x=>x&&x!=='.'&&x!=='..'&&!x.startsWith('.')),'invalid relative asset path');return p;
}
async function privateDir(path){
  const abs=resolve(path);let probe=abs;
  // Resolve the closest existing ancestor before creating directories. Mount roots
  // are administrator-controlled; do not intentionally follow symlink ancestors.
  for(;;){
    try{requireIt(await fs.realpath(probe)===probe,'unsafe storage ancestor');break;}
    catch(e){if(e.code!=='ENOENT')throw e;const st=await fs.lstat(probe).catch(err=>{if(err.code==='ENOENT')return null;throw err;});requireIt(!st,'unsafe dangling storage ancestor');const parent=dirname(probe);requireIt(parent!==probe,'missing storage ancestor');probe=parent;}
  }
  await fs.mkdir(abs,{recursive:true,mode:0o700});const st=await fs.lstat(abs);
  requireIt(st.isDirectory()&&!st.isSymbolicLink()&&await fs.realpath(abs)===abs,'unsafe storage directory');return abs;
}
async function nested(root,segments){let p=await privateDir(root);for(const s of segments){requireIt(PROJECT.test(s)||ID.test(s)||SHA.test(s),'invalid storage segment');p=await privateDir(join(p,s));}return p;}
async function atomic(path,bytes){
  const tmp=join(dirname(path),'.tmp-'+randomUUID());let f;
  try{f=await fs.open(tmp,'wx',0o600);await f.writeFile(bytes);await f.sync();await f.close();f=null;await fs.rename(tmp,path);const d=await fs.open(dirname(path),'r');try{await d.sync();}finally{await d.close();}}
  finally{await f?.close().catch(()=>{});await fs.rm(tmp,{force:true});}
}
async function boundedFile(f,max){const st=await f.stat();requireIt(st.isFile()&&st.size>0&&st.size<=max,'invalid local file size');const chunks=[];let n=0;for(;;){const block=Buffer.alloc(65536);const {bytesRead}=await f.read(block,0,block.length,null);if(!bytesRead)break;n+=bytesRead;requireIt(n<=max,'file grew beyond limit');chunks.push(block.subarray(0,bytesRead));}return Buffer.concat(chunks,n);}
async function readFileSafe(p,max){const f=await fs.open(p,constants.O_RDONLY|constants.O_NOFOLLOW);try{return await boundedFile(f,max);}finally{await f.close();}}
// Pin directory components with file descriptors on Linux. No symlink parent traversal.
async function withDir(root,segments,fn){
  let f=await fs.open(root,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  try{for(const seg of segments){const next=await fs.open('/proc/self/fd/'+f.fd+'/'+seg,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);await f.close();f=next;}return await fn('/proc/self/fd/'+f.fd);}
  finally{await f.close();}
}
function normalInfo(bytes){const info=imageInfo(bytes);requireIt(info.width*info.height<=MAX_PIXELS,'image pixel limit exceeded');return info;}
function decode(s){requireIt(typeof s==='string'&&s.length>0&&s.length<=Math.ceil(MAX_IMAGE/3)*4&&/^[A-Za-z0-9+/]+={0,2}$/.test(s)&&s.length%4!==1,'invalid output base64');const b=Buffer.from(s,'base64');requireIt(b.length<=MAX_IMAGE&&b.toString('base64').replace(/=+$/,'')===s.replace(/=+$/,''),'invalid output base64');return b;}
export class LocalProductionStorage{
  constructor({dataRoot,outputRoot,hostOutputRoot,referencesRoot,provider,projects}){
    this.data=resolve(dataRoot);this.output=resolve(outputRoot);this.host=hostOutputRoot;this.referenceRoot=resolve(referencesRoot);this.provider=provider;this.projects=new Map();
    requireIt(isAbsolute(hostOutputRoot)&&projects&&typeof projects==='object'&&!Array.isArray(projects),'invalid project configuration');
    for(const [id,path] of Object.entries(projects)){requireIt(PROJECT.test(id),'invalid project ID');this.projects.set(id,parts(path));}
  }
  project(id){requireIt(this.projects.has(id),'project not registered');return this.projects.get(id);}
  async init(){
    await privateDir(this.data);await nested(this.data,['refs']);await nested(this.data,['raw']);await privateDir(this.output);
    requireIt(await fs.realpath(this.referenceRoot)===this.referenceRoot,'unsafe reference root');
    for(const segments of this.projects.values())await withDir(this.referenceRoot,segments,async()=>{});
  }
  async list(project,subdir=''){
    return withDir(this.referenceRoot,[...this.project(project),...parts(subdir,true)],async(dir)=>{
      const d=await fs.opendir(dir),items=[];let truncated=false;
      for await(const x of d){if(x.isSymbolicLink()||x.name.startsWith('.')||!x.isDirectory()&&!(x.isFile()&&/\.(png|jpe?g|webp)$/i.test(x.name)))continue;if(items.length>=200){truncated=true;break;}items.push({name:x.name,type:x.isDirectory()?'directory':'image'});}
      return {entries:items.sort((a,b)=>a.name.localeCompare(b.name)),truncated};
    });
  }
  async readReference(project,relative,max=MAX_REFERENCE_BYTES){
    const segs=parts(relative),file=segs.pop();
    return withDir(this.referenceRoot,[...this.project(project),...segs],async(dir)=>readFileSafe(dir+'/'+file,max));
  }
  async snapshot(bytes){
    requireIt(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=MAX_REFERENCE_BYTES,'invalid snapshot size');
    const info=normalInfo(bytes),hash=sha(bytes),path=join(this.data,'refs',hash);let cache_hit=false;
    try{const old=await readFileSafe(path,MAX_REFERENCE_BYTES);requireIt(sha(old)===hash&&old.length===bytes.length,'reference cache checksum mismatch');cache_hit=true;}
    catch(e){if(e.code!=='ENOENT')throw e;await atomic(path,bytes);}
    return {sha256:hash,mime:info.mime,size:bytes.length,cache_hit};
  }
  async load(ref){requireIt(SHA.test(ref.sha256),'invalid snapshot hash');const b=await readFileSafe(join(this.data,'refs',ref.sha256),MAX_REFERENCE_BYTES);requireIt(b.length===ref.size&&sha(b)===ref.sha256&&normalInfo(b).mime===ref.mime,'local reference checksum mismatch');return {...ref,bytes:b};}
  batchSegments(project,batch){this.project(project);requireIt(ID.test(batch),'invalid batch ID');return [project,this.provider,batch];}
  jobSegments(project,batch,id){requireIt(ID.test(id),'invalid request ID');return [...this.batchSegments(project,batch),id];}
  async save(project,batch,id,reply,params){
    const raw=reply.bytes;requireIt(Buffer.isBuffer(raw)&&raw.length<=MAX_RAW,'invalid raw response size');
    // Store exact original provider response privately before interpreting it; never return raw to MCP.
    await atomic(join(this.data,'raw',id+'.json'),raw);
    const j=JSON.parse(raw.toString('utf8'));
    const final=this.provider==='openai'?(j.data??[]).filter(x=>typeof x?.b64_json==='string').map(x=>({data:x.b64_json})):
      (j.candidates??[]).flatMap(c=>c.content?.parts??[]).filter(p=>p.thought!==true).map(p=>p.inlineData??p.inline_data).filter(x=>x&&typeof x.data==='string').map(x=>({data:x.data,mime:x.mimeType??x.mime_type}));
    requireIt(final.length<=1,'provider returned unexpected number of final images');
    const segments=this.jobSegments(project,batch,id),folder=await nested(this.output,segments),assets=[];
    if(final.length){const image=decode(final[0].data),info=normalInfo(image);
      if(this.provider==='gemini')requireIt(info.mime===final[0].mime,'provider MIME mismatch');
      if(this.provider==='openai')requireIt(info.mime==='image/'+params.output_format,'provider output format mismatch');
      const name='original-01.'+info.ext;await atomic(join(folder,name),image);
      const relative_path=posix.join(...segments,name);
      assets.push({relative_path,host_path:posix.join(this.host,relative_path),width:info.width,height:info.height,mime_type:info.mime,bytes:image.length,sha256:sha(image)});
    }
    const manifest={provider:this.provider,project_id:project,batch_request_id:batch,request_id:id,simulated:true,paid_enabled:false,native_output_verified:false,request:{model:params.model,...(this.provider==='openai'?{size:params.size,quality:params.quality,output_format:params.output_format}:{resolution:params.resolution,aspect_ratio:params.aspect_ratio})},original_response_sha256:sha(raw),assets,contains_image:assets.length===1,actual_cost_usd:null};
    await atomic(join(folder,'manifest.json'),Buffer.from(JSON.stringify(manifest,null,2)));return manifest;
  }
  async manifest(project,batch,id){const segs=this.jobSegments(project,batch,id);return withDir(this.output,segs,async dir=>JSON.parse((await readFileSafe(dir+'/manifest.json',1_000_000)).toString('utf8')));}
  async original(project,batch,id){
    const m=await this.manifest(project,batch,id);requireIt(m.assets.length===1,'no single previous output');
    const a=m.assets[0],name=a.relative_path.split('/').at(-1);requireIt(/^original-01\.(png|jpg|webp)$/.test(name),'invalid prior original');
    const b=await withDir(this.output,this.jobSegments(project,batch,id),dir=>readFileSafe(dir+'/'+name,MAX_REFERENCE_BYTES));
    requireIt(sha(b)===a.sha256,'previous original checksum mismatch');return this.snapshot(b);
  }
  async batchManifest(project,batch,m){const dir=await nested(this.output,this.batchSegments(project,batch)),bytes=Buffer.from(JSON.stringify(m,null,2));await atomic(join(dir,'batch-manifest.json'),bytes);return {manifest_path:posix.join(this.host,...this.batchSegments(project,batch),'batch-manifest.json'),sha256:sha(bytes)};}
  async contactSheet(project,batch,jobs){
    requireIt(jobs.length>0&&jobs.length<=50,'invalid contact sheet job count');
    const dir=await nested(this.output,this.batchSegments(project,batch)),temp=join(dir,'.sheet-'+randomUUID()+'.jpg');
    // Only controlled outputs. Verify their hashes; no arbitrary File/URL inputs to ImageMagick.
    const args=['-limit','memory','128MiB','-limit','map','256MiB','-limit','disk','512MiB','-font','DejaVu-Sans','-pointsize','16','-background','#181818','-fill','white'];
    for(const job of jobs){
      const m=await this.manifest(project,batch,job.request_id);requireIt(m.assets.length===1,'missing original');
      const a=m.assets[0],name=a.relative_path.split('/').at(-1);requireIt(/^original-01\.(png|jpg|webp)$/.test(name),'invalid original');
      const p=join(this.output,...this.jobSegments(project,batch,job.request_id),name);const b=await readFileSafe(p,MAX_IMAGE);requireIt(sha(b)===a.sha256,'output checksum mismatch');
      args.push('-label',job.request_id,p);
    }
    args.push('-thumbnail','320x180','-tile','4x','-geometry','320x210+5+5',temp);
    try{await run('montage',args,{timeout:60000,maxBuffer:128*1024,env:{PATH:process.env.PATH,MAGICK_TEMPORARY_PATH:dir}});const bytes=await readFileSafe(temp,MAX_IMAGE),info=normalInfo(bytes);await atomic(join(dir,'contact-sheet.jpg'),bytes);return {preview_path:posix.join(this.host,...this.batchSegments(project,batch),'contact-sheet.jpg'),width:info.width,height:info.height,bytes:bytes.length,sha256:sha(bytes),assets_included:jobs.length,simulated:true};}
    finally{await fs.rm(temp,{force:true});}
  }
}
