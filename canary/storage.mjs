import {constants,openSync,closeSync,fstatSync,fsyncSync,realpathSync,readdirSync,linkSync,unlinkSync,writeFileSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {imageInfo} from '../runtime/storage.mjs';
import {MAX_IMAGE_BYTES,fail,target} from './policy.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');
export function privateDirectory(path){
 let fd;
 try{
  if(realpathSync(path)!==path)fail('output_unavailable');
  fd=openSync(path,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
  const s=fstatSync(fd);
  if(!s.isDirectory()||s.uid!==process.getuid()||(s.mode&0o7777)!==0o700||realpathSync('/proc/self/fd/'+fd)!==path)fail('output_unavailable');
  return {fd,base:'/proc/self/fd/'+fd,close(){closeSync(fd);}};
 }catch(e){if(fd!==undefined)closeSync(fd);fail('output_unavailable');}
}
export function assertEmpty(dir){if(readdirSync(dir.base).length!==0)fail('output_unavailable');}
export function writeExclusive(dir,name,bytes){
 if(!['original-01.png','original-01.jpg','original-01.webp','manifest.json','dispatch.marker','guard-file'].includes(name)||!Buffer.isBuffer(bytes))fail('scope_refused');
 const tmp=dir.base+'/.tmp-'+randomUUID(),dest=dir.base+'/'+name;
 let fd,created=false;
 try{
  fd=openSync(tmp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);created=true;
  writeFileSync(fd,bytes);fsyncSync(fd);closeSync(fd);fd=undefined;
  linkSync(tmp,dest); // no overwrite, even after a second attempt
  unlinkSync(tmp);created=false;fsyncSync(dir.fd);
 }catch(e){if(fd!==undefined)try{closeSync(fd);}catch{};if(created)try{unlinkSync(tmp);}catch{};fail(name==='dispatch.marker'?'attempt_already_reserved':'output_unavailable');}
}
export function guardWrite(dir){
 assertEmpty(dir);
 writeExclusive(dir,'guard-file',Buffer.from('canary-no-provider-traffic'));
 unlinkSync(dir.base+'/guard-file');fsyncSync(dir.fd);assertEmpty(dir);
}
export function reserveAttempt(dir,provider){
 const t=target(provider);
 writeExclusive(dir,'dispatch.marker',Buffer.from(JSON.stringify({request_id:t.request_id,provider,reservation_milli_usd:t.reservation_milli,dispatch_attempt_reserved:true})+'\n'));
}
export function extractFinal(provider,data){
 let xs;
 if(provider==='openai'){
  if(!Array.isArray(data?.data))fail('invalid_response');
  xs=data.data.map(x=>({base64:x?.b64_json,mime:'image/png'}));
 }else if(provider==='gemini'){
  if(!Array.isArray(data?.candidates))fail('invalid_response');
  xs=data.candidates.flatMap(c=>Array.isArray(c?.content?.parts)?c.content.parts:[]).filter(p=>p?.thought!==true&&(p?.inlineData||p?.inline_data)).map(p=>{const x=p.inlineData??p.inline_data;return {base64:x.data,mime:x.mimeType??x.mime_type};});
 }else fail('scope_refused');
 if(xs.length===0)fail('no_final_image');
 if(xs.length!==1)fail('multiple_final_images');
 const {base64,mime}=xs[0];
 if(typeof base64!=='string'||base64.length<4||base64.length>Math.ceil(MAX_IMAGE_BYTES/3)*4||!['image/png','image/jpeg','image/webp'].includes(mime)||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)||base64.length%4===1)fail('invalid_response');
 const bytes=Buffer.from(base64,'base64');
 if(bytes.length>MAX_IMAGE_BYTES||bytes.toString('base64').replace(/=+$/,'')!==base64.replace(/=+$/,''))fail('invalid_response');
 let info;try{info=imageInfo(bytes);}catch{fail('invalid_response');}
 if(info.mime!==mime||info.width*info.height>40000000)fail('invalid_response');
 // The header check is not a full decode. Host optionally uses a trusted local
 // decoder in a separate network-none container before declaring native PASS.
 const t=target(provider),native=info.width===t.width&&info.height===t.height;
 return {bytes,asset:{file:'original-01.'+info.ext,mime_type:info.mime,width:info.width,height:info.height,bytes:bytes.length,sha256:digest(bytes),native_dimension_match:native}};
}
export function storeOriginal(dir,asset,bytes){writeExclusive(dir,asset.file,bytes);}
export function storeManifest(dir,report){writeExclusive(dir,'manifest.json',Buffer.from(JSON.stringify(report,null,2)+'\n'));}
