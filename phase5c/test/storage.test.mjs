import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CombinedPreviewStorage} from '../storage-serial.mjs';
import {MOCK_PNG} from '../../runtime/mock-provider.mjs';
test('shared output tree concurrent creation, save and batch manifest across providers',async()=>{
 const root=await mkdtemp(join(tmpdir(),'felic-serial-storage-')),refs=join(root,'refs'),out=join(root,'out');
 const projects={};
 try{
  for(let i=0;i<40;i++){const project='test'+i;projects[project]=project;await mkdir(join(refs,project),{recursive:true});}
  const options={outputRoot:out,hostOutputRoot:out,referencesRoot:refs,projects};
  const g=new CombinedPreviewStorage({...options,provider:'gemini',dataRoot:join(root,'gemini')}),o=new CombinedPreviewStorage({...options,provider:'openai',dataRoot:join(root,'openai')});
  await Promise.all([g.init(),o.init()]);
  const b64=MOCK_PNG.toString('base64'),greply={bytes:Buffer.from(JSON.stringify({candidates:[{content:{parts:[{inlineData:{mimeType:'image/png',data:b64}}]}}]}))},oreply={bytes:Buffer.from(JSON.stringify({data:[{b64_json:b64}]}))};
  for(const project of Object.keys(projects)){
    const batch='batch-serial-'+project,gid='gemini-serial-'+project,oid='openai-serial-'+project;
    const [a,b]=await Promise.all([g.save(project,batch,gid,greply,{model:'gemini-nano-banana-3',resolution:'4K',aspect_ratio:'1:1'}),o.save(project,batch,oid,oreply,{model:'gpt-image-2.6-flare',size:'1024x1024',quality:'high',output_format:'png'}),g.batchManifest(project,batch,{simulated:true})]);
    assert.deepEqual(await readFile(a.assets[0].host_path),MOCK_PNG);assert.deepEqual(await readFile(b.assets[0].host_path),MOCK_PNG);
  }
 }finally{await rm(root,{recursive:true,force:true});}
});
