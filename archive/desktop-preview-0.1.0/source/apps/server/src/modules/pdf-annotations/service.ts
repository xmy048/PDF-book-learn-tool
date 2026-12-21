import {createHash,randomUUID} from 'node:crypto';
import {readFile,open,rename,rm,readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {PDFDocument,PDFArray,PDFDict,PDFName,PDFString,PDFHexString} from 'pdf-lib';
import {z} from 'zod';
import {AppError} from '../../core/errors';
import {readJson,transaction} from '../../core/database';
import type {ProjectContext,ProjectRegistry} from '../projects/registry';
import {documentPath,getDocument,updateDocument,prefix,params,openDocumentFile} from '../documents/service';
import {repairFreeTextAppearances} from './appearance';
import {withProjectWriteLock} from '../../core/project-write-lock';
import {workingPdf,pdfHash,publishPdf,compactPdfHistory,syncPath} from './pdf-storage';
export {withProjectWriteLock} from '../../core/project-write-lock';
export function ensurePdf(c:ProjectContext){c.db.exec(`CREATE TABLE IF NOT EXISTS pdf_annotation_texts(documentId TEXT,id TEXT,data TEXT NOT NULL,PRIMARY KEY(documentId,id));CREATE TABLE IF NOT EXISTS pdf_annotations(documentId TEXT PRIMARY KEY REFERENCES documents(id),data TEXT NOT NULL);CREATE TABLE IF NOT EXISTS pdf_publish_journal(id TEXT PRIMARY KEY,documentId TEXT NOT NULL,data TEXT NOT NULL);CREATE TABLE IF NOT EXISTS pdf_receipts(id TEXT PRIMARY KEY,data TEXT NOT NULL);`);}
export async function recoverPendingPdfPublishes(c:ProjectContext){ensurePdf(c);for(const row of c.db.prepare('SELECT data FROM pdf_publish_journal').all()){
 const journal=readJson<{id:string;documentId:string;revision:number;path:string;result:any}>(row)!;const path=join(c.root,journal.path),d=getDocument(c,journal.documentId);
 if(d.pdfRevision===journal.revision){
  if(existsSync(path)){
   if(await pdfHash(path)!==d.currentSha256)throw new AppError(409,'PDF_HASH','待完成的 PDF 保存校验失败，文件已保留');
   await publishPdf(c,d.id,path);
  }else{
   if(!existsSync(workingPdf(c,d.id))||await pdfHash(workingPdf(c,d.id))!==d.currentSha256)throw new AppError(409,'PDF_MISSING','待完成的最新 PDF 缺失，保存记录已保留');
   await syncPath(workingPdf(c,d.id));await syncPath(join(c.root,'documents',d.id));await syncPath(join(c.root,'staging'));
  }
  c.db.prepare('INSERT OR REPLACE INTO pdf_receipts VALUES(?,?)').run(journal.id,JSON.stringify(journal.result));
 }else if(journal.path.startsWith('staging/pdf-publish-'))await rm(path,{force:true});
 c.db.prepare('DELETE FROM pdf_publish_journal WHERE id=?').run(journal.id);
}
 for(const row of c.db.prepare('SELECT data FROM documents').all())await compactPdfHistory(c,readJson<any>(row)!);
 // No publisher is active while this project lock is held. Unjournaled candidates
 // are interrupted writes, never authoritative copies of a committed PDF.
 for(const entry of await readdir(join(c.root,'staging'),{withFileTypes:true}))if(entry.isFile()&&/^pdf-publish-[a-z\d-]+\.pdf(?:\.partial)?$/i.test(entry.name))await rm(join(c.root,'staging',entry.name));
}
export async function pdfAnnotationRoutes(app:FastifyInstance,registry:ProjectRegistry,fontRoot:string){
 app.addContentTypeParser('application/pdf',{parseAs:'buffer',bodyLimit:1024**3},(_req,body,done)=>done(null,body));
 const context=async(req:FastifyRequest)=>{const c=await registry.get(params(req).projectId);ensurePdf(c);return c;};
 app.get(prefix+'/documents/:id/pdf-annotations',async req=>{const c=await context(req);getDocument(c,params(req).id);return readJson(c.db.prepare('SELECT data FROM pdf_annotations WHERE documentId=?').get(params(req).id))??{draftRevision:0,editSequence:0,drafts:[],acknowledgedSequence:0};});
 app.put(prefix+'/documents/:id/pdf-annotations',async req=>{const c=await context(req),d=getDocument(c,params(req).id);const b=z.object({expectedDraftRevision:z.number().int().min(0),mutationId:z.string().min(1),editSequence:z.number().int().min(0),drafts:z.array(z.unknown())}).parse(req.body);return transaction(c.db,()=>{const old=readJson<any>(c.db.prepare('SELECT data FROM pdf_annotations WHERE documentId=?').get(d.id));if(old?.mutationId===b.mutationId)return old;if((old?.draftRevision??0)!==b.expectedDraftRevision)throw new AppError(409,'CONFLICT','PDF 批注已被另一窗口修改');const result={...b,draftRevision:b.expectedDraftRevision+1,acknowledgedSequence:old?.acknowledgedSequence??0};c.db.prepare('INSERT OR REPLACE INTO pdf_annotations VALUES(?,?)').run(d.id,JSON.stringify(result));return result;});});
 app.post(prefix+'/documents/:id/save-pdf',{bodyLimit:1024**3},async req=>{const c=await context(req);return withProjectWriteLock(c.project.projectId,async()=>{
   await recoverPendingPdfPublishes(c);const d=getDocument(c,params(req).id);const q=z.object({expectedPdfRevision:z.coerce.number().int().min(0),baseSha256:z.string(),mutationId:z.string().min(1).max(100),sequence:z.coerce.number().int().min(0)}).parse(req.query);
   const receipt=readJson(c.db.prepare('SELECT data FROM pdf_receipts WHERE id=?').get(d.id+':'+q.mutationId));if(receipt)return receipt;
   if(d.pdfRevision!==q.expectedPdfRevision||d.currentSha256!==q.baseSha256)throw new AppError(409,'CONFLICT','PDF 版本已改变，请重新打开后再保存');
   const working=join(c.root,'documents',d.id,'教材-批注.pdf');if(existsSync(working)){const actual=createHash('sha256').update(await readFile(working)).digest('hex');if(actual!==d.currentSha256)throw new AppError(409,'EXTERNAL_CHANGE','项目 PDF 被其他软件修改，请先处理外部版本');}
   let bytes:Uint8Array=new Uint8Array(req.body as Buffer);let pdf:PDFDocument;try{pdf=await PDFDocument.load(bytes);}catch{throw new AppError(400,'INVALID_PDF','保存内容不是可解析的 PDF');}
   const base=await PDFDocument.load(await readFile(documentPath(c,d)));if(pdf.getPageCount()!==base.getPageCount()||pdf.getPages().some((p,i)=>p.getWidth()!==base.getPage(i).getWidth()||p.getHeight()!==base.getPage(i).getHeight()))throw new AppError(400,'PAGE_CHANGED','批注保存不能改变页面数量或尺寸');
   bytes=await repairFreeTextAppearances(bytes,fontRoot);const sha=createHash('sha256').update(bytes).digest('hex');const revision=d.pdfRevision+1;
   const stagedPath=`staging/pdf-publish-${randomUUID()}.pdf`,path=join(c.root,stagedPath),temp=path+'.partial',file=await open(temp,'w');
   try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}await rename(temp,path);await syncPath(join(c.root,'staging'));
   const result={documentId:d.id,pdfRevision:revision,currentSha256:sha,acknowledgedDraftSequence:q.sequence};const jid=d.id+':'+q.mutationId;const journal={id:jid,documentId:d.id,revision,path:stagedPath,result};c.db.prepare('INSERT INTO pdf_publish_journal VALUES(?,?,?)').run(jid,d.id,JSON.stringify(journal));
   transaction(c.db,()=>{c.db.prepare('DELETE FROM pdf_annotation_texts WHERE documentId=?').run(d.id);for(const [pageIndex,page] of pdf.getPages().entries()){const annotations=page.node.lookupMaybe(PDFName.of('Annots'),PDFArray);if(!annotations)continue;for(let i=0;i<annotations.size();i++){const a=annotations.lookup(i,PDFDict),text=a.get(PDFName.of('Contents'));if(!(text instanceof PDFString||text instanceof PDFHexString))continue;const id=annotations.get(i).toString();c.db.prepare('INSERT OR REPLACE INTO pdf_annotation_texts VALUES(?,?,?)').run(d.id,id,JSON.stringify({id,pageIndex,value:text.decodeText()}));}}updateDocument(c,{...d,pdfRevision:revision,currentSha256:sha,byteSize:bytes.length});const draft=readJson<any>(c.db.prepare('SELECT data FROM pdf_annotations WHERE documentId=?').get(d.id));if(draft){draft.acknowledgedSequence=q.sequence;c.db.prepare('UPDATE pdf_annotations SET data=? WHERE documentId=?').run(JSON.stringify(draft),d.id);}});
   await publishPdf(c,d.id,path);c.db.prepare('INSERT INTO pdf_receipts VALUES(?,?)').run(jid,JSON.stringify(result));c.db.prepare('DELETE FROM pdf_publish_journal WHERE id=?').run(jid);return result;
  });});
 app.get(prefix+'/documents/:id/annotated-pdf',async(req,reply)=>{const c=await context(req),snapshot=await openDocumentFile(c,params(req).id);return reply.type('application/pdf').header('cache-control','private, no-store').header('content-disposition',`attachment; filename="annotated.pdf"`).send(snapshot.file.createReadStream());});
}
