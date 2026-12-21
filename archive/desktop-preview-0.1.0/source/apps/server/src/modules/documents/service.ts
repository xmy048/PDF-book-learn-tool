import { createHash,randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir,open,rename,rm } from 'node:fs/promises';
import {join} from 'node:path';
import {Transform, type Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {z} from 'zod';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import type {DocumentDTO,SectionDTO} from '../../../../../packages/shared/src';
import {readJson,transaction} from '../../core/database';
import {AppError,requireValue} from '../../core/errors';
import type {ProjectContext,ProjectRegistry} from '../projects/registry';
import {withProjectWriteLock} from '../../core/project-write-lock';
export const prefix='/api/projects/:projectId';
export type Params={projectId:string;id:string};
export const params=(req:FastifyRequest)=>req.params as Params;
export function getDocument(c:ProjectContext,id:string){return requireValue(readJson<DocumentDTO>(c.db.prepare('SELECT data FROM documents WHERE id=?').get(id)));}
export function updateDocument(c:ProjectContext,d:DocumentDTO){c.db.prepare('UPDATE documents SET data=? WHERE id=?').run(JSON.stringify(d),d.id);return d;}
export function documentPath(c:ProjectContext,d:DocumentDTO,revision=d.pdfRevision){return revision===0?join(c.root,'source',d.id+'.pdf'):join(c.root,'documents',d.id,'教材-批注.pdf');}
/** Hold an open descriptor so a later atomic save cannot mix PDF range bytes. */
export async function openDocumentFile(c:ProjectContext,id:string,requestedRevision?:number){
 return withProjectWriteLock(c.project.projectId,async()=>{
  const d=getDocument(c,id),revision=requestedRevision??d.pdfRevision;
  if(!Number.isInteger(revision)||revision<0||revision>d.pdfRevision)throw new AppError(404,'REVISION','PDF 版本不存在');
  if(revision!==0&&revision!==d.pdfRevision)throw new AppError(409,'REVISION_REPLACED','旧 PDF 已替换，请重新打开教材以读取最新文件');
  if(revision!==0&&c.db.prepare('SELECT 1 FROM pdf_publish_journal WHERE documentId=?').get(id))throw new AppError(409,'PDF_PENDING','PDF 保存尚未完成，请重试保存或重新打开项目');
  const file=await open(documentPath(c,d,revision),'r');
  try{return {file,size:(await file.stat()).size,revision};}catch(error){await file.close();throw error;}
 });
}
export async function importPdf(c:ProjectContext,input:Readable,filename:string){
 const id=randomUUID(),temp=join(c.root,'staging',id+'.partial');let size=0;const hash=createHash('sha256');
 try{
  await pipeline(input,new Transform({transform(chunk,_enc,cb){size+=chunk.length;if(size>1024**3)return cb(new AppError(413,'FILE_TOO_LARGE','PDF 最大为 1 GiB'));hash.update(chunk);cb(null,chunk);}}),createWriteStream(temp));
  const fh=await open(temp,'r');const head=Buffer.alloc(1024);await fh.read(head,0,1024,0);await fh.close();
  if(!head.includes(Buffer.from('%PDF-')))throw new AppError(400,'INVALID_PDF','文件不是可识别的 PDF');
  const sourceSha256=hash.digest('hex');const old=readJson<DocumentDTO>(c.db.prepare('SELECT data FROM documents WHERE sourceSha256=?').get(sourceSha256));if(old){await rm(temp);return old;}
  await rename(temp,join(c.root,'source',id+'.pdf'));await mkdir(join(c.root,'documents',id),{recursive:true});
  const d:DocumentDTO={id,projectId:c.project.projectId,title:filename.replace(/\.pdf$/i,''),sourceSha256,currentSha256:sourceSha256,pdfRevision:0,byteSize:size,pageCount:0,importStatus:'pending',indexedPages:0};
  c.db.prepare('INSERT INTO documents VALUES(?,?,?)').run(id,sourceSha256,JSON.stringify(d));return d;
 }catch(e){await rm(temp,{force:true});throw e;}
}
export function ensureSections(c:ProjectContext){c.db.exec(`CREATE TABLE IF NOT EXISTS sections(id TEXT PRIMARY KEY,documentId TEXT NOT NULL REFERENCES documents(id),data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS reading_states(documentId TEXT PRIMARY KEY REFERENCES documents(id),data TEXT NOT NULL);`);}
export async function documentRoutes(app:FastifyInstance,registry:ProjectRegistry){
 const context=async(req:FastifyRequest)=>{const c=await registry.get(params(req).projectId);ensureSections(c);return c;};
 app.post(prefix+'/documents/import',async req=>{const c=await context(req);const part=await req.file({limits:{fileSize:1024**3}});if(!part)throw new AppError(400,'MISSING_FILE','请选择 PDF 文件');const d=await importPdf(c,part.file,part.filename);if(part.file.truncated)throw new AppError(413,'FILE_TOO_LARGE','PDF 最大为 1 GiB');return d;});
 app.get(prefix+'/documents/:id',async req=>getDocument(await context(req),params(req).id));
 app.get(prefix+'/documents/:id/file',async(req,reply)=>{
  const c=await context(req),q=req.query as {revision?:string};const {file,size,revision}=await openDocumentFile(c,params(req).id,q.revision===undefined?undefined:Number(q.revision));
  reply.header('accept-ranges','bytes').header('content-type','application/pdf').header('cache-control',revision===0?'private, max-age=31536000, immutable':'private, no-store');
  if(req.headers.range){const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.range);if(!match){await file.close();return reply.code(416).header('content-range',`bytes */${size}`).send();}const start=Number(match[1]),end=match[2]?Math.min(Number(match[2]),size-1):size-1;if(start>=size||end<start){await file.close();return reply.code(416).header('content-range',`bytes */${size}`).send();}return reply.code(206).header('content-range',`bytes ${start}-${end}/${size}`).header('content-length',end-start+1).send(file.createReadStream({start,end}));}
  return reply.header('content-length',size).send(file.createReadStream());
 });
 app.put(prefix+'/documents/:id/metadata',async req=>{
  const c=await context(req),d=getDocument(c,params(req).id);const b=z.object({validation:z.enum(['ok','failed']),pageCount:z.number().int().min(1).optional(),pageLabels:z.array(z.string()).optional(),outline:z.array(z.object({id:z.string(),parentId:z.string().nullable(),title:z.string(),order:z.number(),destination:z.object({pageIndex:z.number().int().min(0),topPdf:z.number().nullable()}).nullable()})).optional()}).parse(req.body);
  if(b.validation==='failed')return updateDocument(c,{...d,importStatus:'failed'});
  if(!b.pageCount)throw new AppError(400,'PAGE_COUNT','缺少 PDF 页数');
  return transaction(c.db,()=>{if(d.importStatus!=='ready'||Number((c.db.prepare('SELECT count(*) AS n FROM sections WHERE documentId=?').get(d.id) as {n:number}).n)===0)for(const s of b.outline??[]){if(s.destination&&s.destination.pageIndex>=b.pageCount!)throw new AppError(400,'DESTINATION','书签页码超出范围');c.db.prepare('INSERT INTO sections VALUES(?,?,?)').run(s.id,d.id,JSON.stringify({...s,documentId:d.id,sourceTitle:s.title}));}return updateDocument(c,{...d,pageCount:b.pageCount!,pageLabels:b.pageLabels,importStatus:'ready'});});
 });
 app.get(prefix+'/documents/:id/sections',async req=>{const c=await context(req);getDocument(c,params(req).id);return c.db.prepare('SELECT data FROM sections WHERE documentId=?').all(params(req).id).map(row=>readJson<SectionDTO>(row)!).sort((a,b)=>a.order-b.order);});
 app.post(prefix+'/documents/:id/sections',async req=>{const c=await context(req),d=getDocument(c,params(req).id);const b=z.object({title:z.string().min(1),parentId:z.string().nullable(),destination:z.object({pageIndex:z.number().int().min(0),topPdf:z.number().nullable()}).nullable()}).parse(req.body);if(b.parentId){const p=requireValue(readJson<SectionDTO>(c.db.prepare('SELECT data FROM sections WHERE id=?').get(b.parentId)));if(p.documentId!==d.id)throw new AppError(400,'SECTION','目录不属于此教材');}if(b.destination&&b.destination.pageIndex>=d.pageCount)throw new AppError(400,'DESTINATION','页码超出范围');const s={...b,id:randomUUID(),documentId:d.id,sourceTitle:b.title,order:Date.now()};c.db.prepare('INSERT INTO sections VALUES(?,?,?)').run(s.id,d.id,JSON.stringify(s));return s;});
 app.patch(prefix+'/sections/:id',async req=>{const c=await context(req),s=requireValue(readJson<SectionDTO>(c.db.prepare('SELECT data FROM sections WHERE id=?').get(params(req).id)));const b=z.object({title:z.string().min(1).optional(),parentId:z.string().nullable().optional(),order:z.number().optional(),destination:z.object({pageIndex:z.number().int().min(0),topPdf:z.number().nullable()}).nullable().optional()}).parse(req.body);if(b.destination&&b.destination.pageIndex>=getDocument(c,s.documentId).pageCount)throw new AppError(400,'DESTINATION','页码超出范围');let p=b.parentId;const seen=new Set([s.id]);while(p){if(seen.has(p))throw new AppError(422,'CYCLE','目录不能形成循环');seen.add(p);const parent=requireValue(readJson<SectionDTO>(c.db.prepare('SELECT data FROM sections WHERE id=?').get(p)));if(parent.documentId!==s.documentId)throw new AppError(400,'SECTION','目录不属于此教材');p=parent.parentId;}const updated={...s,...b};c.db.prepare('UPDATE sections SET data=? WHERE id=?').run(JSON.stringify(updated),s.id);return updated;});
 app.get(prefix+'/documents/:id/reading-state',async req=>{const c=await context(req);getDocument(c,params(req).id);return readJson(c.db.prepare('SELECT data FROM reading_states WHERE documentId=?').get(params(req).id))??{};});
 app.put(prefix+'/documents/:id/reading-state',async req=>{const c=await context(req);getDocument(c,params(req).id);c.db.prepare('INSERT OR REPLACE INTO reading_states VALUES(?,?)').run(params(req).id,JSON.stringify(req.body));return {ok:true};});
}
