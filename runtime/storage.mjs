import { promises as fs,constants } from 'node:fs';
import { join,resolve,dirname,posix } from 'node:path';
import { randomUUID,createHash } from 'node:crypto';
const sha=b=>createHash('sha256').update(b).digest('hex');
const ID=/^[A-Za-z0-9_-]{8,100}$/;
const MAX_RAW=64_000_000;
function decode64(s){if(typeof s!=='string'||s.length===0||s.length>Math.ceil(MAX_RAW/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(s)||s.length%4===1)throw Error('invalid base64 image');const b=Buffer.from(s,'base64');if(b.toString('base64').replace(/=+$/,'')!==s.replace(/=+$/,''))throw Error('non-canonical image data');return b;}
export function imageInfo(b){
 if(b.length>=24&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))&&b.toString('ascii',12,16)==='IHDR')return checked('image/png','png',b.readUInt32BE(16),b.readUInt32BE(20));
 if(b.length>=4&&b[0]===255&&b[1]===216){let p=2;while(p+4<=b.length){if(b[p++]!==255)break;while(b[p]===255)p++;const m=b[p++];if(m===0xD9||m===0xDA)break;if(m>=0xD0&&m<=0xD7||m===1)continue;const len=b.readUInt16BE(p);if(len<2||p+len>b.length)break;if([0xC0,0xC1,0xC2,0xC3,0xC5,0xC6,0xC7,0xC9,0xCA,0xCB,0xCD,0xCE,0xCF].includes(m)&&len>=7)return checked('image/jpeg','jpg',b.readUInt16BE(p+5),b.readUInt16BE(p+3));p+=len;}}
 if(b.length>=30&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP'){
  const kind=b.toString('ascii',12,16);if(kind==='VP8X')return checked('image/webp','webp',1+b.readUIntLE(24,3),1+b.readUIntLE(27,3));
  if(kind==='VP8L'&&b[20]===0x2f){const v=b.readUInt32LE(21);return checked('image/webp','webp',(v&0x3fff)+1,((v>>>14)&0x3fff)+1);}
  if(kind==='VP8 '&&b[23]===0x9d&&b[24]===1&&b[25]===0x2a)return checked('image/webp','webp',b.readUInt16LE(26)&0x3fff,b.readUInt16LE(28)&0x3fff);
 }throw Error('unsupported or malformed image header');
}
function checked(mime,ext,width,height){if(!width||!height||width>65535||height>65535)throw Error('invalid image dimensions');return {mime,ext,width,height};}
async function privateDir(p){await fs.mkdir(p,{recursive:true,mode:0o700});const st=await fs.lstat(p);if(!st.isDirectory()||st.isSymbolicLink())throw Error('unsafe storage directory');return p;}
async function subdirs(root,parts){let p=await privateDir(root);for(const x of parts){if(typeof x!=='string'||! /^[A-Za-z0-9_-]{1,100}$/.test(x))throw Error('unsafe output segment');p=await privateDir(join(p,x));}return p;}
async function assertRegular(p){const st=await fs.lstat(p);if(!st.isFile()||st.isSymbolicLink())throw Error('unsafe storage object');return st;}
async function readSafe(p){const fd=await fs.open(p,constants.O_RDONLY|constants.O_NOFOLLOW);try{const st=await fd.stat();if(!st.isFile()||st.size>MAX_RAW)throw Error('unsafe object size');return await fd.readFile();}finally{await fd.close();}}
async function atom(p,b){const temp=join(dirname(p),'.tmp-'+randomUUID());const fd=await fs.open(temp,'wx',0o600);try{await fd.writeFile(b);await fd.sync();}finally{await fd.close();}try{await fs.rename(temp,p);const d=await fs.open(dirname(p),'r');try{await d.sync();}finally{await d.close();}}catch(e){await fs.rm(temp,{force:true});throw e;}}
const toBuf=async b=>Buffer.isBuffer(b)?b:b instanceof ArrayBuffer?Buffer.from(b):ArrayBuffer.isView(b)?Buffer.from(b.buffer,b.byteOffset,b.byteLength):Buffer.from(await new Response(b).arrayBuffer());
export class LocalBucket {
 constructor({rawRoot,outputRoot,hostOutputRoot,provider}){if(!['gemini','openai'].includes(provider))throw Error('invalid provider');this.rawRoot=resolve(rawRoot);this.outputRoot=resolve(outputRoot);this.hostOutputRoot=hostOutputRoot;this.provider=provider;}
 async init(){await privateDir(this.rawRoot);await privateDir(join(this.rawRoot,'refs'));await privateDir(join(this.rawRoot,'results'));await privateDir(this.outputRoot);await privateDir(join(this.outputRoot,this.provider));}
 path(key){const m=/^(refs|results)\/([A-Za-z0-9_-]{8,100})(\.json)?$/.exec(key);if(!m||(m[1]==='results')!==!!m[3])throw Error('invalid object key');return join(this.rawRoot,m[1],m[2]+(m[3]||''));}
 async put(key,value){const b=await toBuf(value);if(b.length>MAX_RAW)throw Error('object exceeds size limit');const p=this.path(key);await privateDir(dirname(p));await atom(p,b);if(key.startsWith('results/'))await this.extract(key.slice(8,-5),b);}
 async head(key){try{const p=this.path(key);await privateDir(dirname(p));const s=await assertRegular(p);return {size:s.size};}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 async get(key){try{const p=this.path(key);await privateDir(dirname(p));const b=await readSafe(p);const contentType=key.startsWith('results/')?'application/json':imageInfo(b).mime;return {size:b.length,body:new Response(b).body,httpMetadata:{contentType},json:async()=>JSON.parse(b.toString('utf8'))};}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 async createMultipartUpload(key){const parts=[];let n=0;return {uploadPart:async(i,b)=>{const bytes=Buffer.from(b);n+=bytes.length;if(n>MAX_RAW)throw Error('object too large');parts.push({i,bytes});return {partNumber:i,etag:sha(bytes)};},complete:async()=>{parts.sort((a,b)=>a.i-b.i);await this.put(key,Buffer.concat(parts.map(x=>x.bytes)));parts.length=0;},abort:async()=>{parts.length=0;}};}
 async extract(id,b){if(!ID.test(id))throw Error('invalid request ID');const j=JSON.parse(b.toString('utf8'));const images=this.provider==='openai'?(j.data||[]).filter(x=>typeof x.b64_json==='string').map(x=>({base64:x.b64_json})): (j.candidates||[]).flatMap(c=>c.content?.parts||[]).map(p=>p.inlineData||p.inline_data).filter(x=>x?.data).map(x=>({base64:x.data,mime:x.mimeType||x.mime_type}));
 const segments=this.deliveryPath?.(id)??[this.provider,id],out=await subdirs(this.outputRoot,segments);const assets=[];
 for(let i=0;i<images.length;i++){const img=decode64(images[i].base64),info=imageInfo(img);if(images[i].mime&&images[i].mime!==info.mime)throw Error('MIME mismatch');const file=`original-${String(i+1).padStart(2,'0')}.${info.ext}`;await atom(join(out,file),img);const relativePath=posix.join(...segments,file);assets.push({relative_path:relativePath,host_path:posix.join(this.hostOutputRoot,relativePath),mime_type:info.mime,width:info.width,height:info.height,bytes:img.length,sha256:sha(img)});}
 const m={request_id:id,provider:this.provider,simulated:true,original_response_sha256:sha(b),assets,contains_image:assets.length>0};await atom(join(out,'manifest.json'),Buffer.from(JSON.stringify(m,null,2)));return m;}
 async batchOutputDir(project,batch){return subdirs(this.outputRoot,[project,this.provider,batch]);}
 async writeBatchManifest(project,batch,manifest){const dir=await this.batchOutputDir(project,batch);const bytes=Buffer.from(JSON.stringify(manifest,null,2));await atom(join(dir,'batch-manifest.json'),bytes);return {manifest_path:posix.join(this.hostOutputRoot,project,this.provider,batch,'batch-manifest.json'),sha256:sha(bytes)};}
 async manifest(id){if(!ID.test(id))return null;try{const segments=this.deliveryPath?.(id)??[this.provider,id];let parent=this.outputRoot;for(const x of segments){if(!/^[A-Za-z0-9_-]{1,100}$/.test(x))throw Error('unsafe manifest segment');parent=join(parent,x);const st=await fs.lstat(parent);if(!st.isDirectory()||st.isSymbolicLink())throw Error('unsafe manifest directory');}return JSON.parse((await readSafe(join(parent,'manifest.json'))).toString('utf8'));}catch(e){if(e.code==='ENOENT')return null;throw e;}}
}
