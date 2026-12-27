// Files only. Never output contents, filenames from callers, digests or exceptions.
import {constants,openSync,closeSync,fstatSync,lstatSync,realpathSync,readSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {timingSafeEqual} from 'node:crypto';
import {METADATA_LIVE_RELEASED,fail,providerKnown} from './policy.mjs';
const MAX_BYTES=4096;
const AUTH=/^[a-f0-9]{64}$/;
const KEY=/^[\x21-\x7e]{16,2048}$/;
const NAMES = Object.freeze({operator:'operator.token',internal:'internal.token',openai:'openai.key',gemini:'gemini.key'});
export function readOwnedSecret(directory,kind){
  if(!Object.hasOwn(NAMES,kind)||typeof directory!=='string'||resolve(directory)!==directory)fail('offline_locked');
  let dirfd,fd;
  try{
    if(realpathSync(directory)!==directory)fail('offline_locked');
    // Pin the directory via descriptor to avoid a parent-path replacement
    // between metadata checks and opening the credential. Linux-only.
    dirfd=openSync(directory,constants.O_RDONLY|constants.O_DIRECTORY|constants.O_NOFOLLOW);
    const d=fstatSync(dirfd), uid=process.getuid();
    if(realpathSync('/proc/self/fd/'+dirfd)!==directory)fail('offline_locked');
    if(!d.isDirectory()||d.uid!==uid||(d.mode&0o7777)!==0o700)fail('offline_locked');
    fd=openSync(join('/proc/self/fd',String(dirfd),NAMES[kind]),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
    const s=fstatSync(fd);
    if(!s.isFile()||s.nlink!==1||s.uid!==uid||![0o400,0o600].includes(s.mode&0o7777)||s.size<1||s.size>MAX_BYTES)fail('offline_locked');
    const bytes=Buffer.alloc(MAX_BYTES+1);
    let n=0;while(n<bytes.length){const k=readSync(fd,bytes,n,bytes.length-n,null);if(!k)break;n+=k;}
    if(n!==s.size||n>MAX_BYTES)fail('offline_locked');
    const after=fstatSync(fd);
    if(after.size!==s.size||after.mtimeMs!==s.mtimeMs||after.ctimeMs!==s.ctimeMs||after.uid!==uid||after.mode!==s.mode||after.nlink!==1)fail('offline_locked');
    // ASCII secret with optional final newline, not arbitrary whitespace.
    if(bytes.subarray(0,n).some(x=>x>127||x===0))fail('offline_locked');
    const val=bytes.subarray(0,n).toString('ascii').replace(/\n$/,'');
    bytes.fill(0);
    if(val.includes('\n')||val.includes('\r')||!(providerKnown(kind)?KEY:AUTH).test(val))fail('offline_locked');
    return val;
  }catch{fail('offline_locked');}
  finally{if(fd!==undefined)closeSync(fd);if(dirfd!==undefined)closeSync(dirfd);}
}
export function loadProviderCredential(provider){
  if(!METADATA_LIVE_RELEASED||!providerKnown(provider))fail('offline_locked');
  return readOwnedSecret('/run/felic-provider-secrets',provider);
}
export function verifyBearer(header,token){
  if(typeof token!=='string'||token.length!==64||!AUTH.test(token)||typeof header!=='string'||header.length!==71||!/^Bearer [a-f0-9]{64}$/.test(header))return false;
  return timingSafeEqual(Buffer.from(header.slice(7),'ascii'),Buffer.from(token,'ascii'));
}
export function assertNoProviderMount(){
  try{lstatSync('/run/felic-provider-secrets');}catch(err){if(err?.code==='ENOENT')return;fail('offline_locked');}
  fail('offline_locked');
}
