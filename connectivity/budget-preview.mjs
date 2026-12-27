// Offline policy prototype, not imported by gateway, worker or dispatcher.
// All amounts integer milli-USD, inclusive of conservative reservations.
// No network and no provider dispatch, no approved real spending.
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {providerKnown,fail} from './policy.mjs';
const int=n=>Number.isSafeInteger(n)&&n>0&&n<=1000000;
const validDay=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&!Number.isNaN(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
const validID=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{12,100}$/.test(s);
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
function validatePolicy(p){
  if(p?.approved_for_live!==false||!int(p.total_daily_milli)||!int(p.total_daily_jobs)||!p.providers||Object.keys(p.providers).sort().join(',')!=='gemini,openai')fail('offline_locked');
  const v={approved_for_live:false,total_daily_milli:p.total_daily_milli,total_daily_jobs:p.total_daily_jobs,providers:{}};
  for(const k of ['gemini','openai']){
    const {daily_milli,daily_jobs,max_job_milli}=p.providers[k]??{};
    if(![daily_milli,daily_jobs,max_job_milli].every(int)||max_job_milli>daily_milli||daily_milli>v.total_daily_milli||daily_jobs>v.total_daily_jobs)fail('offline_locked');
    v.providers[k]={daily_milli,daily_jobs,max_job_milli};
  }
  return v;
}
export function createBudgetPreview(path,policy,{day=()=>new Date(Date.now()+7*3600000).toISOString().slice(0,10)}={}){
  const p=validatePolicy(policy),fingerprint=createHash('sha256').update(JSON.stringify(p)).digest('hex'),db=new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS preview_jobs (id TEXT PRIMARY KEY, provider TEXT NOT NULL, payload_sha TEXT NOT NULL, milli INTEGER NOT NULL, admitted_day TEXT NOT NULL, dispatch_day TEXT, state TEXT NOT NULL, policy TEXT NOT NULL)");
  const row=id=>db.prepare('SELECT * FROM preview_jobs WHERE id=?').get(id);
  function tx(f){db.exec('BEGIN IMMEDIATE');try{const x=f();db.exec('COMMIT');return x;}catch(e){db.exec('ROLLBACK');throw e;}}
  function today(){const d=day();if(!validDay(d))fail('offline_locked');return d;}
  function within(provider,d,amount,col){
    if(!['admitted_day','dispatch_day'].includes(col))fail('offline_locked');
    const total=db.prepare('SELECT coalesce(sum(milli),0) m,count(*) n FROM preview_jobs WHERE '+col+'=?').get(d);
    const one=db.prepare('SELECT coalesce(sum(milli),0) m,count(*) n FROM preview_jobs WHERE '+col+'=? AND provider=?').get(d,provider);
    const cap=p.providers[provider];
    if(total.m+amount>p.total_daily_milli||total.n+1>p.total_daily_jobs||one.m+amount>cap.daily_milli||one.n+1>cap.daily_jobs)fail('scope_refused');
  }
  return Object.freeze({
    admit({id,provider,payload_sha,milli}){
      if(!validID(id)||!providerKnown(provider)||!validHash(payload_sha)||!int(milli)||milli>p.providers[provider].max_job_milli)fail('scope_refused');
      return tx(()=>{
        const old=row(id);
        if(old){if(old.provider!==provider||old.payload_sha!==payload_sha||old.milli!==milli||old.policy!==fingerprint)fail('scope_refused');return {id,state:old.state,reused:true};}
        const d=today();within(provider,d,milli,'admitted_day');
        db.prepare("INSERT INTO preview_jobs VALUES(?,?,?,?,?,NULL,'queued',?)").run(id,provider,payload_sha,milli,d,fingerprint);
        return {id,state:'queued',reused:false};
      });
    },
    simulateClaim(id){
      return tx(()=>{
        const old=row(id);
        if(!old||old.state!=='queued'||old.policy!==fingerprint)fail('scope_refused');
        // Enforce current day independently of admission, count every claimed
        // reservation even if interrupted. Offline claim, no dispatcher call.
        const d=today();within(old.provider,d,old.milli,'dispatch_day');
        db.prepare("UPDATE preview_jobs SET dispatch_day=?,state='simulated_claimed' WHERE id=?").run(d,id);
        return {id,state:'simulated_claimed',provider_calls:0};
      });
    },
    recover(){return tx(()=>db.prepare("UPDATE preview_jobs SET state='outcome_unknown' WHERE state='simulated_claimed'").run().changes);},
    cancel(id){return tx(()=>{if(db.prepare("UPDATE preview_jobs SET state='cancelled' WHERE id=? AND state='queued'").run(id).changes!==1)fail('scope_refused');return {id,state:'cancelled'};});},
    status(id){const v=row(id);return v?{id,state:v.state,provider:v.provider,milli:v.milli}:null;},
    close(){db.close();}
  });
}
