import {beforeEach,afterEach,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {writeFile,readFile,utimes,symlink,rename,stat} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {setup} from '../helpers';

describe('项目存储管理',()=>{
 let h:Awaited<ReturnType<typeof setup>>,root:string;
 beforeEach(async()=>{h=await setup();root=h.project.rootPath;await h.req('PUT','/settings',{enabled:false,keep:1});});
 afterEach(async()=>h.close());
 async function scan(){const r=await h.app.inject(h.base+'/storage');expect(r.statusCode).toBe(200);return r.json();}
 const clean=(ids:string[],manual=false)=>h.req('POST','/storage/cleanup',{ids,manual,confirm:true});
 it('保留最近的自动备份，手动备份需单独确认，同时清除下载记录',async()=>{
  const doc=await h.doc();const ids:string[]=[];
  for(let i=0;i<3;i++)ids.push((await h.req('POST','/backups',{})).json().id);
  const db=new DatabaseSync(join(root,'library.sqlite'));
  try{for(const [i,id] of ids.slice(0,2).entries()){
   const job=JSON.parse(String(db.prepare('SELECT data FROM jobs WHERE id=?').get(id)!.data));
   db.prepare('UPDATE jobs SET data=? WHERE id=?').run(JSON.stringify({...job,automatic:true,createdAt:`2020-01-0${i+1}T12:00:00Z`}),id);
  }}finally{db.close();}
  const exp=(await h.req('POST','/exports',{documentId:doc.id})).json();const s=await scan();
  expect(s.sizes.pdf).toBe(doc.byteSize);expect(s.sizes.database).toBeGreaterThan(0);expect(s.keep).toBe(1);
  expect(s.files.map((f:any)=>f.kind).sort()).toEqual(['automatic','export','manual']);
  expect(s.files.find((f:any)=>f.kind==='automatic').name).toContain(ids[0]);
  const selected=s.files.map((f:any)=>f.id);
  expect((await clean(selected)).statusCode).toBe(400);expect((await scan()).files).toHaveLength(3);
  const response=await clean(selected,true);expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({count:3,bytes:s.files.reduce((a:number,f:any)=>a+f.bytes,0)});
  for(const id of [ids[0],ids[2],exp.id])expect((await h.app.inject(h.base+'/jobs/'+id+'/download')).statusCode).toBe(404);
  expect((await h.app.inject(h.base+'/jobs/'+ids[1]+'/download')).statusCode).toBe(200);
  expect((await scan()).files).toHaveLength(0);expect((await h.app.inject(h.base+'/documents/'+doc.id+'/file')).statusCode).toBe(200);
 });
 it('临时文件只列出超过一天的中断任务，不删除任意路径、未知文件和变更后的文件',async()=>{
  const old=join(root,'staging',randomUUID()+'.partial');const age=new Date(Date.now()-2*86400000);
  for(const path of [old,join(root,'staging','pdf-publish-'+randomUUID()+'.pdf.partial'),join(root,'staging','我的资料.partial'),join(root,'assets',randomUUID()+'.partial')]){await writeFile(path,'data');await utimes(path,age,age);}
  await writeFile(join(root,'staging',randomUUID()+'.partial'),'fresh');
  const s=await scan();expect(s.files).toHaveLength(1);const id=s.files[0].id;
  expect((await clean(['../library.sqlite'])).statusCode).toBeGreaterThanOrEqual(400);
  expect((await h.req('POST','/storage/cleanup',{ids:[id]})).statusCode).toBe(400);
  await writeFile(old,'changed');expect((await clean([id])).statusCode).toBe(409);expect(await readFile(old,'utf8')).toBe('changed');
  await utimes(old,age,age);expect((await clean([(await scan()).files[0].id])).json()).toMatchObject({count:1,bytes:7});
  await expect(stat(old)).rejects.toMatchObject({code:'ENOENT'});
 });
 it('保留唯一备份，已扫描的导出不可跨项目清理，也不可通过目录链接清理',async()=>{
  const doc=await h.doc();await h.req('POST','/backups',{});const exp=(await h.req('POST','/exports',{documentId:doc.id})).json();
  const s=await scan();expect(s.files).toHaveLength(1);const id=s.files[0].id;
  const other=(await h.app.inject({method:'POST',url:'/api/projects',headers:h.headers,payload:{name:'另一本',rootPath:join(h.root,'second')}})).json();
  const wrong=await h.app.inject({method:'POST',url:`/api/projects/${other.projectId}/storage/cleanup`,headers:h.headers,payload:{ids:[id],manual:false,confirm:true}});expect(wrong.statusCode).toBe(409);
  const outside=join(h.root,'external');await rename(join(root,'staging'),outside);await symlink(outside,join(root,'staging'),'junction');
  expect((await clean([id])).statusCode).toBe(409);expect((await stat(join(outside,exp.id+'.zip'))).size).toBeGreaterThan(0);
 });
});

it('下载期间无法清理，结束后可重新选择',async()=>{
 const {beginDownload}=await import('../../apps/server/src/modules/transfer/storage');const h=await setup();
 try{
  const doc=await h.doc();const j=(await h.req('POST','/exports',{documentId:doc.id})).json();
  const read=async()=> (await h.app.inject(h.base+'/storage')).json().files;
  const [file]=await read(),release=beginDownload(join(h.project.rootPath,'staging',j.id+'.zip'));
  try{expect(await read()).toHaveLength(0);expect((await h.req('POST','/storage/cleanup',{ids:[file.id],manual:false,confirm:true})).statusCode).toBe(409);}
  finally{release();}
  expect(await read()).toHaveLength(1);
 }finally{await h.close();}
});

it('预览后提高保留数量，整批清理被拒绝且不影响先选中的导出',async()=>{
 const h=await setup();
 try{
  await h.req('PUT','/settings',{enabled:false,keep:1});const doc=await h.doc();
  for(let i=0;i<2;i++)await h.req('POST','/backups',{});
  const db=new DatabaseSync(join(h.project.rootPath,'library.sqlite'));
  try{db.exec(`UPDATE jobs SET data=json_set(data,'$.automatic',json('true'))`);}finally{db.close();}
  const exp=(await h.req('POST','/exports',{documentId:doc.id})).json();
  const {files}=(await h.app.inject(h.base+'/storage')).json();expect(files).toHaveLength(2);
  await h.req('PUT','/settings',{enabled:false,keep:2});
  const ids=files.map((f:any)=>f.id);expect((await h.req('POST','/storage/cleanup',{ids,manual:false,confirm:true})).statusCode).toBe(409);
  expect((await h.app.inject(h.base+`/jobs/${exp.id}/download`)).statusCode).toBe(200);
  expect((await h.app.inject(h.base+'/backups')).json()).toHaveLength(2);
 }finally{await h.close();}
});
