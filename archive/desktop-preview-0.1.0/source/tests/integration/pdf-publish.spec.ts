import {afterEach,beforeEach,describe,expect,it} from 'vitest';
import {readFile,writeFile,readdir,mkdir,rename} from 'node:fs/promises';import {join} from 'node:path';import {createHash} from 'node:crypto';import {DatabaseSync} from 'node:sqlite';import {createApp} from '../../apps/server/src/app';import {setup} from '../helpers';
import {PDFDocument,PDFName,PDFHexString} from 'pdf-lib';
import {openDocumentFile} from '../../apps/server/src/modules/documents/service';
describe('PDF 批注文件发布',()=>{
 let h:Awaited<ReturnType<typeof setup>>;beforeEach(async()=>h=await setup());afterEach(async()=>h.close());
 it('暂存与写入独立，幂等提交并保留原件',async()=>{
  const d=await h.doc();const drafts=(await h.req('PUT',`/documents/${d.id}/pdf-annotations`,{expectedDraftRevision:0,mutationId:'draft1',editSequence:1,drafts:[{id:'test',annotationType:3,pageIndex:0,value:'中文批注'}]})).json();expect(drafts.draftRevision).toBe(1);
  const form=Buffer.from(await h.pdf());const response=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=0&baseSha256=${d.sourceSha256}&mutationId=save1&sequence=1`,headers:{...h.headers,'content-type':'application/pdf'},payload:form});expect(response.statusCode).toBe(200);const saved=response.json();expect(saved.pdfRevision).toBe(1);
  expect((await readFile(join(h.project.rootPath,'documents',d.id,'教材-批注.pdf'))).equals(form)).toBe(true);
  expect((await readFile(join(h.project.rootPath,'source',d.id+'.pdf'))).length).toBeGreaterThan(20);
  const duplicate=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=0&baseSha256=${d.sourceSha256}&mutationId=save1&sequence=1`,headers:{...h.headers,'content-type':'application/pdf'},payload:form});expect(duplicate.json().pdfRevision).toBe(1);
 });
 it('旧版本和损坏文件不能覆盖工作 PDF',async()=>{
  const d=await h.doc();const r=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=5&baseSha256=wrong&mutationId=x&sequence=1`,headers:{...h.headers,'content-type':'application/pdf'},payload:Buffer.from('%PDF-invalid')});expect(r.statusCode).toBe(409);
  const bad=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=0&baseSha256=${d.sourceSha256}&mutationId=y&sequence=1`,headers:{...h.headers,'content-type':'application/pdf'},payload:Buffer.from('%PDF-invalid')});expect(bad.statusCode).toBe(400);
 });
 it('服务重新打开项目时恢复已提交但未更新镜像的 PDF',async()=>{const d=await h.doc();await h.app.close();const bytes=await h.pdf(),path=`documents/${d.id}/revisions/1.pdf`;await mkdir(join(h.project.rootPath,'documents',d.id,'revisions'),{recursive:true});await writeFile(join(h.project.rootPath,path),bytes);const db=new DatabaseSync(join(h.project.rootPath,'library.sqlite'));db.exec('CREATE TABLE IF NOT EXISTS pdf_publish_journal(id TEXT PRIMARY KEY,documentId TEXT NOT NULL,data TEXT NOT NULL)');db.prepare('UPDATE documents SET data=? WHERE id=?').run(JSON.stringify({...d,pdfRevision:1,currentSha256:createHash('sha256').update(bytes).digest('hex')}),d.id);db.prepare('INSERT INTO pdf_publish_journal VALUES(?,?,?)').run('recover',d.id,JSON.stringify({id:'recover',documentId:d.id,revision:1,path,result:{pdfRevision:1}}));db.close();const restarted=await createApp({registryRoot:join(h.root,'registry')});try{await restarted.inject(`/api/projects/${h.project.projectId}/documents`);expect(Buffer.from(bytes).equals(await readFile(join(h.project.rootPath,'documents',d.id,'教材-批注.pdf')))).toBe(true);}finally{await restarted.close();}});
 it('已写入 PDF 的文字批注不受后来新草稿覆盖',async()=>{const d=await h.doc(),pdf=await PDFDocument.load(await h.pdf());const a=pdf.context.obj({Type:'Annot',Subtype:'FreeText',Rect:[10,10,150,40],Contents:PDFHexString.fromText('已发布批注甲')});pdf.getPage(0).node.set(PDFName.of('Annots'),pdf.context.obj([pdf.context.register(a)]));const saved=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=0&baseSha256=${d.sourceSha256}&mutationId=search&sequence=0`,headers:{...h.headers,'content-type':'application/pdf'},payload:Buffer.from(await pdf.save())});expect(saved.statusCode).toBe(200);await h.req('PUT',`/documents/${d.id}/pdf-annotations`,{expectedDraftRevision:0,mutationId:'new-draft',editSequence:1,drafts:[['new',{annotationType:3,pageIndex:1,value:'尚未发布批注乙'}]]});const result=(await h.app.inject(h.base+`/search?documentId=${d.id}&scope=annotations&q=已发布`)).json();expect(result.total).toBe(1);});
 it('反复保存只留一个最新 PDF，旧请求不能误读新版，失败不能覆盖最新文件',async()=>{
  const d=await h.doc(),source=await readFile(join(h.project.rootPath,'source',d.id+'.pdf'));let current=d;let first:any;
  for(let i=1;i<=3;i++){
   const pdf=await PDFDocument.load(source);pdf.setTitle('保存 '+i);
   const response=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=${current.pdfRevision}&baseSha256=${current.currentSha256}&mutationId=latest-${i}&sequence=${i}`,headers:{...h.headers,'content-type':'application/pdf'},payload:Buffer.from(await pdf.save())});
   expect(response.statusCode).toBe(200);current={...current,...response.json()};if(i===1)first=response.json();
   expect(await readdir(join(h.project.rootPath,'documents',d.id))).toEqual(['教材-批注.pdf']);
   expect((await readdir(join(h.project.rootPath,'staging'))).filter(n=>n.startsWith('pdf-publish-'))).toEqual([]);
  }
  const latest=await readFile(join(h.project.rootPath,'documents',d.id,'教材-批注.pdf'));
  const old=await h.app.inject(h.base+`/documents/${d.id}/file?revision=1`);expect(old.statusCode).toBe(409);
  const file=await h.app.inject(h.base+`/documents/${d.id}/file?revision=3`);expect(file.rawPayload.equals(latest)).toBe(true);expect(file.headers['cache-control']).toContain('no-store');
  const retry=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=0&baseSha256=${d.sourceSha256}&mutationId=latest-1&sequence=1`,headers:{...h.headers,'content-type':'application/pdf'},payload:source});expect(retry.json()).toEqual(first);
  const bad=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=3&baseSha256=${current.currentSha256}&mutationId=broken&sequence=4`,headers:{...h.headers,'content-type':'application/pdf'},payload:Buffer.from('broken')});expect(bad.statusCode).toBe(400);
  expect((await readFile(join(h.project.rootPath,'documents',d.id,'教材-批注.pdf'))).equals(latest)).toBe(true);
  expect((await readFile(join(h.project.rootPath,'source',d.id+'.pdf'))).equals(source)).toBe(true);
 });
 it('旧项目核验最新副本后清理历史版本',async()=>{
  const d=await h.doc();await h.req('PUT','/settings',{enabled:false,keep:7});await h.app.close();
  const dir=join(h.project.rootPath,'documents',d.id),source=await readFile(join(h.project.rootPath,'source',d.id+'.pdf'));
  const pdf=await PDFDocument.load(source);pdf.setTitle('仅保留此最新批注');const latest=Buffer.from(await pdf.save()),sha=createHash('sha256').update(latest).digest('hex');
  await mkdir(join(dir,'revisions'),{recursive:true});await writeFile(join(dir,'revisions','1.pdf'),source);await writeFile(join(dir,'revisions','2.pdf'),latest);await writeFile(join(dir,'教材-批注.pdf'),latest);
  const db=new DatabaseSync(join(h.project.rootPath,'library.sqlite'));db.prepare('UPDATE documents SET data=? WHERE id=?').run(JSON.stringify({...d,pdfRevision:2,currentSha256:sha,byteSize:latest.length}),d.id);db.close();
  const restarted=await createApp({registryRoot:join(h.root,'registry')});try{
   expect((await restarted.inject(h.base+'/documents')).statusCode).toBe(200);
   expect(await readdir(dir)).toEqual(['教材-批注.pdf']);expect((await readFile(join(dir,'教材-批注.pdf'))).equals(latest)).toBe(true);
  }finally{await restarted.close();}
 });
 it.each(['写完文件未记日志','未提交','已提交未替换','已替换未确认'])('保存中断恢复：%s',async(stage)=>{
  const d=await h.doc();await h.req('PUT','/settings',{enabled:false,keep:7});
  const source=await readFile(join(h.project.rootPath,'source',d.id+'.pdf'));
  const published=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=0&baseSha256=${d.sourceSha256}&mutationId=before-crash&sequence=0`,headers:{...h.headers,'content-type':'application/pdf'},payload:source});expect(published.statusCode).toBe(200);
  await h.app.close();const pdf=await PDFDocument.load(source);pdf.setTitle('待完成的新保存');const bytes=Buffer.from(await pdf.save()),sha=createHash('sha256').update(bytes).digest('hex');
  const path='staging/pdf-publish-interrupted.pdf',working=join(h.project.rootPath,'documents',d.id,'教材-批注.pdf'),result={documentId:d.id,pdfRevision:2,currentSha256:sha,acknowledgedDraftSequence:1};
  await writeFile(join(h.project.rootPath,path),bytes);
  const db=new DatabaseSync(join(h.project.rootPath,'library.sqlite'));
  if(stage!=='写完文件未记日志')db.prepare('INSERT INTO pdf_publish_journal VALUES(?,?,?)').run('interrupted',d.id,JSON.stringify({id:'interrupted',documentId:d.id,revision:2,path,result}));
  const committed=stage==='已提交未替换'||stage==='已替换未确认';
  if(committed)db.prepare('UPDATE documents SET data=? WHERE id=?').run(JSON.stringify({...d,pdfRevision:2,currentSha256:sha,byteSize:bytes.length}),d.id);
  db.close();if(stage==='已替换未确认')await rename(join(h.project.rootPath,path),working);
  const restarted=await createApp({registryRoot:join(h.root,'registry')});try{
   expect((await restarted.inject(h.base+'/documents')).statusCode).toBe(200);
   expect((await readFile(working)).equals(committed?bytes:source)).toBe(true);
   expect(await readdir(join(h.project.rootPath,'documents',d.id))).toEqual(['教材-批注.pdf']);
   expect((await readdir(join(h.project.rootPath,'staging'))).filter(n=>n.startsWith('pdf-publish-'))).toEqual([]);
  }finally{await restarted.close();}
 });
 it('外部修改过的最新文件不会被历史清理覆盖或删除',async()=>{
  const d=await h.doc();await h.req('PUT','/settings',{enabled:false,keep:7});await h.app.close();
  const dir=join(h.project.rootPath,'documents',d.id),bytes=Buffer.from(await h.pdf());
  await mkdir(join(dir,'revisions'),{recursive:true});await writeFile(join(dir,'revisions','1.pdf'),bytes);await writeFile(join(dir,'教材-批注.pdf'),'external edit');
  const db=new DatabaseSync(join(h.project.rootPath,'library.sqlite'));db.prepare('UPDATE documents SET data=? WHERE id=?').run(JSON.stringify({...d,pdfRevision:1,currentSha256:createHash('sha256').update(bytes).digest('hex')}),d.id);db.close();
  const restarted=await createApp({registryRoot:join(h.root,'registry')});try{
   const response=await restarted.inject(h.base+'/documents');expect(response.statusCode).toBe(409);
   expect((await readFile(join(dir,'教材-批注.pdf'))).toString()).toBe('external edit');expect((await readFile(join(dir,'revisions','1.pdf'))).equals(bytes)).toBe(true);
  }finally{await restarted.close();}
 });
 it('读取已打开的 PDF 时发生保存，读到的仍是完整旧文件',async()=>{
  const d=await h.doc();let current=d;const payloads:Buffer[]=[];let snapshot:Awaited<ReturnType<typeof openDocumentFile>>|undefined;
  const db=new DatabaseSync(join(h.project.rootPath,'library.sqlite'));
  try{
   for(let i=1;i<=2;i++){
    const pdf=await PDFDocument.load(await h.pdf());pdf.setTitle('独立文件 '+i);payloads.push(Buffer.from(await pdf.save()));
    const response=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=${current.pdfRevision}&baseSha256=${current.currentSha256}&mutationId=stream-${i}&sequence=${i}`,headers:{...h.headers,'content-type':'application/pdf'},payload:payloads.at(-1)});expect(response.statusCode).toBe(200);current={...current,...response.json()};
    if(i===1)snapshot=await openDocumentFile({root:h.project.rootPath,project:h.project,db},d.id,1);
   }
   expect((await snapshot!.file.readFile()).equals(payloads[0])).toBe(true);
   expect((await readFile(join(h.project.rootPath,'documents',d.id,'教材-批注.pdf'))).equals(payloads[1])).toBe(true);
  }finally{await snapshot?.file.close();db.close();}
 });
 it('元数据已提交但文件替换未完成时，不会将旧内容作为新版本发送',async()=>{
  const d=await h.doc();await h.req('PUT','/settings',{enabled:false,keep:7});const source=await h.pdf();
  const published=await h.app.inject({method:'POST',url:h.base+`/documents/${d.id}/save-pdf?expectedPdfRevision=0&baseSha256=${d.sourceSha256}&mutationId=before-pending&sequence=0`,headers:{...h.headers,'content-type':'application/pdf'},payload:Buffer.from(source)});expect(published.statusCode).toBe(200);
  const pdf=await PDFDocument.load(source);pdf.setTitle('尚未替换的新版');const pending=Buffer.from(await pdf.save()),sha=createHash('sha256').update(pending).digest('hex'),path='staging/pdf-publish-pending.pdf';await writeFile(join(h.project.rootPath,path),pending);
  const db=new DatabaseSync(join(h.project.rootPath,'library.sqlite'));try{
   db.prepare('UPDATE documents SET data=? WHERE id=?').run(JSON.stringify({...d,pdfRevision:2,currentSha256:sha,byteSize:pending.length}),d.id);
   db.prepare('INSERT INTO pdf_publish_journal VALUES(?,?,?)').run('pending-read',d.id,JSON.stringify({id:'pending-read',documentId:d.id,revision:2,path,result:{pdfRevision:2}}));
  }finally{db.close();}
  expect((await h.app.inject(h.base+`/documents/${d.id}/file?revision=2`)).statusCode).toBe(409);
  expect((await h.app.inject(h.base+`/documents/${d.id}/annotated-pdf`)).statusCode).toBe(409);
  expect((await readFile(join(h.project.rootPath,path))).equals(pending)).toBe(true);
 });
});
