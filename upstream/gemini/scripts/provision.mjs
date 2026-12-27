// Idempotent deployment provisioning, only for named Felic resources.
import { readFile, writeFile } from 'node:fs/promises';
const account=process.env.CLOUDFLARE_ACCOUNT_ID;
const secret=process.env.CLOUDFLARE_API_TOKEN;
if(!/^[0-9a-f]{32}$/i.test(account||'')||!secret)throw Error('Missing Cloudflare account ID or API token');
const base='https://api.cloudflare.com/client/v4/accounts/'+account;
async function api(path,method='GET',body){
 const r=await fetch(base+path,{method,headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 const j=await r.json();
 if(!r.ok||!j.success)throw Object.assign(Error('Cloudflare '+method+' '+path.split('?')[0]+' failed (HTTP '+r.status+'). Check token scope and product activation.'),{status:r.status});
 return j;
}
const name='felic-gemini-mcp',bucket='felic-gemini-images';
let d1= (await api('/d1/database?name='+name)).result.find(x=>x.name===name);
if(!d1)d1=(await api('/d1/database','POST',{name})).result;
if(!/^[0-9a-f-]{36}$/i.test(d1.uuid||''))throw Error('D1 returned invalid database ID');
let newBucket=false;
try{await api('/r2/buckets/'+bucket)}catch(e){
 if(e.status!==404)throw e;
 await api('/r2/buckets','POST',{name:bucket});newBucket=true;
}
const lifecyclePath='/r2/buckets/'+bucket+'/lifecycle';
const lifecycle=(await api(lifecyclePath)).result;
const rules=lifecycle.rules||[];
if(!Array.isArray(rules))throw Error('Unexpected lifecycle response');
const id='felic-results-expire-7d';
const existing=rules.find(x=>x.id===id);
if(!existing)await api(lifecyclePath,'PUT',{rules:[...rules,{id,enabled:true,conditions:{prefix:'results/'},deleteObjectsTransition:{condition:{type:'Age',maxAge:604800}}}]});
else if(!existing.enabled||existing.conditions?.prefix!=='results/'||existing.deleteObjectsTransition?.condition?.maxAge!==604800)throw Error('Existing lifecycle rule differs; inspect before deployment.');
const config=await readFile('wrangler.toml','utf8');
if(!config.includes('REPLACE_WITH_D1_DATABASE_ID'))throw Error('Expected wrangler placeholder absent.');
await writeFile('wrangler.generated.toml',config.replace('REPLACE_WITH_D1_DATABASE_ID',d1.uuid));
console.log('Named D1 and private R2 resources ready; '+(newBucket?'new R2 bucket created.':'existing R2 bucket reused.'));
