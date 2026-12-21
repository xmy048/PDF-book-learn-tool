import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { AppError } from './errors';

export async function verifyDatabase(root:string):Promise<void>{
  const failure=new AppError(409,'INVALID_DATABASE','项目数据库损坏、版本不受支持或无法读取。请检查位置或使用备份恢复。');
  await new Promise<void>((resolve,reject)=>{
    const worker=new Worker(new URL('./verify-database.worker.mjs',import.meta.url),{workerData:join(root,'library.sqlite'),execArgv:[]});
    let verified=false;
    worker.once('message',result=>{verified=result===true;});
    worker.once('error',()=>reject(failure));
    worker.once('exit',code=>code===0&&verified?resolve():reject(failure));
  });
}

export function openDatabase(root:string,create=false){
  const path=join(root,'library.sqlite');
  const db=new DatabaseSync(create?path:pathToFileURL(path).href+'?mode=rw');
  try{
    if(!create && db.prepare("SELECT value FROM meta WHERE key='schemaVersion'").get()?.value!=='1'){
      throw new AppError(409,'INVALID_DATABASE','项目数据库版本不受支持');
    }
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
    if(create)db.exec(`
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    INSERT OR IGNORE INTO meta VALUES('schemaVersion','1');
    CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, sourceSha256 TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
  `);
    return db;
  }catch(error){db.close();throw error;}
}
export type DB=ReturnType<typeof openDatabase>;
export function transaction<T>(db:DB,action:()=>T):T{db.exec('BEGIN IMMEDIATE');try{const result=action();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
export function readJson<T>(row:unknown):T|null{return row?JSON.parse((row as {data:string}).data) as T:null;}
