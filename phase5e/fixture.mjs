import {deflateSync,crc32} from 'node:zlib';
import {generationEnvelope} from './native-contract.mjs';
export function syntheticPNG(width,height){
 const sig=Buffer.from([137,80,78,71,13,10,26,10]);
 function chunk(name,data){const type=Buffer.from(name),n=Buffer.alloc(4),crc=Buffer.alloc(4);n.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([n,type,data,crc]);}
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const rows=Buffer.alloc((width*3+1)*height); // black synthetic pixels; filter 0
 return Buffer.concat([sig,chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
const cache=new Map();
export function createNativeFixture(provider){
 let next=null;
 const calls=[];
 return {calls,
  // Test-only injection, not an HTTP/MCP argument and never provider networking.
  failNext(kind){next=kind;},
  async generate(params){
   const env=generationEnvelope(provider,params);
   calls.push({method:env.method,host:env.host,path:env.path}); // never log prompts
   const failure=next;next=null;
   if(failure==='transport')throw Error('fixture transport interrupted');
   if(!cache.has(provider))cache.set(provider,syntheticPNG(env.expected_width,env.expected_height).toString('base64'));
   let encoded=cache.get(provider);
   if(failure==='dimensions')encoded=syntheticPNG(2,2).toString('base64');
   if(failure==='decode'){const b=Buffer.from(encoded,'base64');encoded=b.subarray(0,33).toString('base64');}
   const result=provider==='gemini'?{candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:encoded}}]}}],usageMetadata:{promptTokenCount:31,candidatesTokenCount:3780,thoughtsTokenCount:755,totalTokenCount:4566}}:{data:[{b64_json:encoded}],usage:{input_tokens:36,output_tokens:3337,total_tokens:3373,input_tokens_details:{text_tokens:36,image_tokens:0}}};
   if(failure==='usage')delete result[provider==='gemini'?'usageMetadata':'usage'];
   if(failure==='multiple'){if(provider==='gemini')result.candidates.push(result.candidates[0]);else result.data.push(result.data[0]);}
   return result;
  }
 };
}
