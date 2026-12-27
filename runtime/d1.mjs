import { DatabaseSync } from 'node:sqlite';
import { mkdirSync,readFileSync } from 'node:fs';
import { dirname } from 'node:path';
const openaiDDL=readFileSync(new URL('./schema/openai.sql',import.meta.url),'utf8').replace(/CREATE TABLE /g,'CREATE TABLE IF NOT EXISTS ').replace(/CREATE INDEX /g,'CREATE INDEX IF NOT EXISTS ');
const geminiDDL=`CREATE TABLE IF NOT EXISTS codes (hash TEXT PRIMARY KEY, challenge TEXT NOT NULL, client TEXT NOT NULL, redirect TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,status TEXT NOT NULL,size TEXT NOT NULL,created INTEGER NOT NULL,body TEXT NOT NULL,day TEXT NOT NULL,reservation_milli INTEGER NOT NULL,error TEXT);
CREATE INDEX IF NOT EXISTS jobs_day ON jobs(day);`;
export function makeD1(filename,provider){
 if(!['gemini','openai'].includes(provider))throw Error('invalid provider');
 mkdirSync(dirname(filename),{recursive:true,mode:0o700});const db=new DatabaseSync(filename);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
 db.exec(provider==='openai'?openaiDDL:geminiDDL);
 const table=provider==='openai'?'cloud_jobs':'jobs';
 return {db,table,prepare(sql){const prepared=db.prepare(sql);function bound(args){return {async first(){return prepared.get(...args)??null},async run(){const r=prepared.run(...args);return {success:true,meta:{changes:r.changes}}},async all(){return {success:true,results:prepared.all(...args)}}};}return {bind(...args){return bound(args)},...bound([])};},close(){db.close()}};
}
