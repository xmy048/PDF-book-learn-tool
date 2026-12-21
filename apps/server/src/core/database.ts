import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
export function openDatabase(root:string){
  const db=new DatabaseSync(join(root,'library.sqlite'));
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    INSERT OR IGNORE INTO meta VALUES('schemaVersion','1');
    CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, sourceSha256 TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
  `);
  return db;
}
export type DB=ReturnType<typeof openDatabase>;
export function transaction<T>(db:DB,action:()=>T):T{db.exec('BEGIN IMMEDIATE');try{const result=action();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}
export function readJson<T>(row:unknown):T|null{return row?JSON.parse((row as {data:string}).data) as T:null;}
