// Fake HTTPS transport exercises wire requests without creating a real socket.
import { MOCK_PNG } from '../runtime/mock-provider.mjs';
import { GEMINI_MODEL,requireIt } from './catalog.mjs';
export function fixtureDispatch(){
  let seq=0,fail=null;const calls=[],sessions=new Map();
  const images={png:MOCK_PNG.toString('base64'),jpeg:'/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAACAAIDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAGCf/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AD3VTB3/2Q==',webp:'UklGRjgAAABXRUJQVlA4ICwAAACQAQCdASoCAAIAAgA0JaACdLoAA5gA/vmTb/+QH/+QH/+QH/8gP+IXeyAwAA=='};
  return {calls,failNext(kind){fail=kind;},async dispatch(url,init){
    const u=new URL(url),p=u.pathname,headers=new Headers(init.headers),entry={origin:u.origin,path:p,method:init.method,operation:null};
    calls.push(entry);
    requireIt(init.method==='POST'&&init.redirect==='error','fixture wrong method or redirect policy');
    if(p==='/upload/v1beta/files'&&!u.search){
      entry.operation='upload_start';const id='test-'+(++seq);
      sessions.set(id,{size:Number(headers.get('x-goog-upload-header-content-length')),mime:headers.get('x-goog-upload-header-content-type')});
      return new Response('',{headers:{'x-goog-upload-url':u.origin+p+'?upload_id='+id+'&upload_protocol=resumable'}});
    }
    if(p==='/upload/v1beta/files'&&u.search){
      entry.operation='upload_finish';const id=u.searchParams.get('upload_id'),f=sessions.get(id);
      requireIt(f&&Buffer.isBuffer(init.body)&&init.body.length===f.size&&!headers.has('x-goog-api-key'),'fixture upload body or key invalid');
      return Response.json({file:{state:'ACTIVE',uri:u.origin+'/v1beta/files/'+id,mimeType:f.mime,sizeBytes:String(f.size),expirationTime:new Date(Date.now()+48*3600000).toISOString()}});
    }
    if(p==='/v1/images/edits'){
      entry.operation='edit';requireIt(init.body instanceof FormData&&!headers.has('content-type')&&init.body.getAll('image[]').length>0,'fixture missing direct multipart images');
      entry.images=init.body.getAll('image[]').length;entry.model=init.body.get('model');entry.format=init.body.get('output_format');
    }else if(p==='/v1/images/generations'){
      entry.operation='generate';const v=JSON.parse(init.body);requireIt(v.n===1,'fixture expects one image');entry.model=v.model;entry.size=v.size;entry.format=v.output_format;
    }else if(p==='/v1beta/models/'+GEMINI_MODEL+':generateContent'){
      entry.operation='generate';const v=JSON.parse(init.body);entry.model=GEMINI_MODEL;entry.resolution=v.generationConfig.imageConfig.imageSize;entry.aspect_ratio=v.generationConfig.imageConfig.aspectRatio;entry.files=v.contents[0].parts.filter(x=>x.fileData).length;
    }else throw Error('fixture route refused');
    const mode=fail;fail=null;
    if(mode==='throw')throw Error('fixture uncertain transport');
    if(mode==='redirect')return new Response('',{status:302,headers:{location:'https://unapproved.invalid/'}});
    if(mode==='429')return Response.json({error:'fixture rate limit'},{status:429});
    if(mode==='empty')return Response.json(u.hostname==='api.openai.com'?{data:[]}:{candidates:[]});
    if(mode==='bad')return Response.json(u.hostname==='api.openai.com'?{data:[{b64_json:'bad'}]}:{candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:'bad'}}]}}]});
    const image=images[entry.format??'png'];requireIt(image,'fixture unsupported format');
    const parts=[{inlineData:{mimeType:'image/png',data:image}}];
    if(mode==='thought')parts.unshift({thought:true,inlineData:{mimeType:'image/png',data:image}});
    return Response.json(u.hostname==='api.openai.com'?{data:[{b64_json:image}],usage:{simulated:true}}:{candidates:[{content:{parts}}]}, {headers:{'x-request-id':'fixture-'+calls.length}});
  }};
}
