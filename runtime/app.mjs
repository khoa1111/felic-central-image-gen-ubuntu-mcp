import { join } from 'node:path';
import { makeD1 } from './d1.mjs';
import { LocalBucket } from './storage.mjs';
import { installBatch } from './batch.mjs';
import { makeMockProvider } from './mock-provider.mjs';
import openai,{consume as consumeOpenAI} from './adapters/openai.mjs';
import gemini,{consumeGemini} from './adapters/gemini.mjs';
export async function createProvider({provider,dataRoot,outputRoot,hostOutputRoot,origin,mode='mock',signingSecret,ownerCode,mockProvider=makeMockProvider(),openaiMaxJobs=100,openaiMaxMilli=20000,geminiMockMaxJobs=20,geminiMockMaxMilli=2000,recover=true,referencesRoot=null,projectRegistry={}}){
 if(mode!=='mock'||!['openai','gemini'].includes(provider))throw Error('Phase 3 supports mock-only mode');
 const u=new URL(origin);if(u.origin!==origin||!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('invalid canonical origin');
 if(typeof signingSecret!=='string'||signingSecret.length<32||typeof ownerCode!=='string'||ownerCode.length<32)throw Error('fresh development-only signing and owner secrets required');
 for(const n of [openaiMaxJobs,openaiMaxMilli,geminiMockMaxJobs,geminiMockMaxMilli])if(!Number.isSafeInteger(n)||n<=0)throw Error('invalid mock limit');
 const DB=makeD1(join(dataRoot,provider,'state.sqlite'),provider),IMAGES=new LocalBucket({rawRoot:join(dataRoot,provider,'objects'),outputRoot,hostOutputRoot,provider});await IMAGES.init();
 const env={DB,IMAGES,FELIC_MOCK_MODE:true,FELIC_PAID_ENABLED:'false',FELIC_PROFILE:'personal',OPENAI_API_KEY:'mock-not-a-provider-key',GEMINI_API_KEY:'mock-not-a-provider-key',SIGNING_SECRET:signingSecret,OWNER_ACCESS_CODE:ownerCode,FELIC_MAX_DAILY_JOBS:String(openaiMaxJobs),FELIC_MAX_DAILY_RESERVATION_USD:String(openaiMaxMilli/1000),GEMINI_MOCK_MAX_JOBS:geminiMockMaxJobs,GEMINI_MOCK_MAX_MILLI:geminiMockMaxMilli,MAX_IMAGE_SIZE:'4K',FETCH:mockProvider.fetch,JOBS:{send:async()=>{ /* SQLite row itself is durable outbox. A worker scans queued jobs. */ }}};
 installBatch({env,provider,origin,referencesRoot,projectRegistry});
 const table=DB.table;
 if(recover){DB.db.prepare(`UPDATE ${table} SET status='outcome_unknown',error='Worker restarted with claimed job; no automatic retry' WHERE status='running'`).run();}
 let active=null,closed=false;
 async function runNext(){if(closed)return false;if(active)return active;const j=DB.db.prepare(`SELECT id FROM ${table} WHERE status='queued' ORDER BY created,rowid LIMIT 1`).get();if(!j)return false;active=(async()=>{try{await (provider==='openai'?consumeOpenAI:consumeGemini)(env,j.id);return true;}catch{DB.db.prepare(`UPDATE ${table} SET status='outcome_unknown',error='Worker interrupted; no automatic retry' WHERE id=? AND status='running'`).run(j.id);return true;}finally{active=null;}})();return active;}
 return {provider,origin,env,DB,IMAGES,mockProvider,runNext,async fetch(req){const target=new URL(req.url);if(target.origin!==origin)return Response.json({error:'canonical origin mismatch'},{status:400});return(provider==='openai'?openai:gemini).fetch(req,env);},async close(){closed=true;if(active)await active;DB.close();}};
}
