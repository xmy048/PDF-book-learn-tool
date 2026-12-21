import {expect,it} from 'vitest';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createApp} from '../../apps/server/src/app';
import {setup} from '../helpers';

it('完整性检查无法读完时不修改原库，也不遗留锁',async()=>{
 const h=await setup();
 try{
  await h.app.close();
  const file=join(h.project.rootPath,'library.sqlite');
  const db=new DatabaseSync(file);
  db.exec('CREATE TABLE damaged(id INTEGER PRIMARY KEY, value BLOB); INSERT INTO damaged(value) VALUES(zeroblob(10000))');
  const page=Number(db.prepare("SELECT rootpage FROM sqlite_master WHERE name='damaged'").get()!.rootpage);
  const size=Number(db.prepare('PRAGMA page_size').get()!.page_size);
  db.close();
  const bytes=await readFile(file);
  bytes[(page-1)*size]=0; // 表头和版本仍可读，仅破坏合成表的数据页。
  await writeFile(file,bytes);
  const app=await createApp({registryRoot:join(h.root,'registry')});
  try{
   const res=await app.inject(h.base+'/documents');
   expect(res.statusCode).toBe(409);expect(res.json().code).toBe('INVALID_DATABASE');
   expect(await readFile(file)).toEqual(bytes);
   expect(existsSync(join(h.project.rootPath,'.zhiye-lock'))).toBe(false);
  }finally{await app.close();}
 }finally{await h.close();}
});

it('第二个服务打开被占用的项目失败，不释放第一个服务的锁',async()=>{
 const h=await setup();
 try{
  const lock=join(h.project.rootPath,'.zhiye-lock');
  const app=await createApp({registryRoot:join(h.root,'other')});
  try{
   const res=await app.inject({method:'POST',url:'/api/projects/open',headers:{'x-zhiye-session':(await app.inject('/api/session')).json().token},payload:{rootPath:h.project.rootPath,expectedId:h.project.projectId}});
   expect(res.statusCode).toBe(409);
   expect((await app.inject('/api/projects')).json()).toEqual([]);
  }finally{await app.close();}
  expect(existsSync(lock)).toBe(true);
  expect((await h.app.inject(h.base+'/documents')).statusCode).toBe(200);
 }finally{await h.close();}
});

it('应用清理保留未完成的 PDF 发布，重新打开项目后恢复',async()=>{
 const h=await setup();
 try{
  const d=await h.doc();await h.app.close();
  const bytes=await h.pdf(),root=h.project.rootPath,path='documents/'+d.id+'/revisions/1.pdf';
  await mkdir(join(root,'documents',d.id,'revisions'),{recursive:true});
  await writeFile(join(root,path),bytes);
  const db=new DatabaseSync(join(root,'library.sqlite'));
  try{
   db.exec('CREATE TABLE IF NOT EXISTS pdf_publish_journal(id TEXT PRIMARY KEY,documentId TEXT NOT NULL,data TEXT NOT NULL)');
   db.prepare('UPDATE documents SET data=? WHERE id=?').run(JSON.stringify({...d,pdfRevision:1,currentSha256:createHash('sha256').update(bytes).digest('hex')}),d.id);
   db.prepare('INSERT INTO pdf_publish_journal VALUES(?,?,?)').run('interrupted',d.id,JSON.stringify({id:'interrupted',documentId:d.id,revision:1,path,result:{pdfRevision:1}}));
  }finally{db.close();}
  const app=await createApp({registryRoot:join(h.root,'registry')});
  try{
   const {previewId}=(await app.inject('/api/app-storage')).json();
   const headers={'x-zhiye-session':(await app.inject('/api/session')).json().token};
   expect((await app.inject({method:'POST',url:'/api/app-storage/cleanup',headers,payload:{previewId,categories:[]}})).statusCode).toBe(200);
   expect(await readFile(join(root,path))).toEqual(Buffer.from(bytes));
   expect((await app.inject(h.base+'/documents')).statusCode).toBe(200);
   expect(await readFile(join(root,'documents',d.id,'教材-批注.pdf'))).toEqual(Buffer.from(bytes));
  }finally{await app.close();}
 }finally{await h.close();}
});
