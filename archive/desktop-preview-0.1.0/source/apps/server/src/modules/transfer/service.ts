import {constants} from 'node:fs';
import {transaction} from '../../core/database';
import {backupSettings,beginDownload,downloading,storageReport,cleanup} from './storage';
import {backup,DatabaseSync} from 'node:sqlite';import {randomUUID,createHash} from 'node:crypto';import {mkdir,readdir,readFile,writeFile,copyFile,rename,rm,stat,lstat,realpath} from 'node:fs/promises';import {createReadStream,createWriteStream,existsSync} from 'node:fs';import {join,isAbsolute,basename,dirname,resolve} from 'node:path';import {pipeline} from 'node:stream/promises';import {ZipArchive} from 'archiver';import unzipper from 'unzipper';import {z} from 'zod';import type {FastifyInstance,FastifyRequest} from 'fastify';
import {AppError,requireValue} from '../../core/errors';import {readJson} from '../../core/database';import {atomicJson,type ProjectContext,type ProjectRegistry} from '../projects/registry';import {ensureNotes} from '../notes/service';import {ensureAssets} from '../assets/service';import {ensureKnowledge} from '../knowledge/service';import {ensurePdf,withProjectWriteLock,recoverPendingPdfPublishes} from '../pdf-annotations/service';import {getDocument,prefix,params} from '../documents/service';import {toMarkdown} from '../../../../../packages/shared/src/content';import type {NoteDTO,SectionDTO} from '../../../../../packages/shared/src';
import {exportNoteFiles,markdownFileLink} from './export-filenames';
import {chapterFor,sourceAnchorIds} from '../../../../../packages/shared/src/chapters';
import {createWordExport} from './docx-export';
import {normalizeHeadingNumbering} from '../../../../../packages/shared/src/heading-numbering';
import {canonicalPath,relativeWithin} from '../../core/platform-paths';
type Job={id:string;type:string;status:string;stage:string;path:string;createdAt:string;automatic?:boolean;error?:string;format?:string;downloadName?:string;mime?:string;summary?:{documentCount:number;imageCount:number;mindMapCount:number;warnings:string[]}};
function isManagedJobPath(root: string, path: string) {
 return ['backups', 'staging'].some(directory => Boolean(relativeWithin(join(root, directory), path)));
}
async function jobPath(c: ProjectContext, job: Job, operation: 'download' | 'remove') {
 const path = resolve(job.path);
 if (!isManagedJobPath(c.root, path)) throw new AppError(404, 'JOB_PATH', '任务文件不属于当前项目');
 const root = await realpath(c.root);
 const entry = join(await canonicalPath(dirname(path)), basename(path));
 if (!isManagedJobPath(root, entry)) throw new AppError(404, 'JOB_PATH', '任务文件不属于当前项目');
 const target = await canonicalPath(entry);
 if (!isManagedJobPath(root, target)) throw new AppError(404, 'JOB_PATH', '任务文件不属于当前项目');
 return operation === 'remove' ? entry : target;
}
const hash=async(path:string)=>{const h=createHash('sha256');for await(const chunk of createReadStream(path))h.update(chunk);return h.digest('hex');};
async function zipFolder(root:string,target:string){const archive=new ZipArchive({zlib:{level:3}});const output=createWriteStream(target+'.partial');const done=new Promise<void>((yes,no)=>{output.on('close',yes);output.on('error',no);archive.on('error',no);});archive.pipe(output);archive.directory(root,false);await archive.finalize();await done;await rename(target+'.partial',target);}
async function fileList(root:string,sub=''):Promise<string[]>{const result:string[]=[];for(const name of await readdir(join(root,sub))){const rel=sub?sub+'/'+name:name;const info=await lstat(join(root,rel));if(info.isSymbolicLink())throw new AppError(400,'SYMLINK','备份中不能含符号链接');if(info.isDirectory())result.push(...await fileList(root,rel));else result.push(rel);}return result;}
function ensureTransfer(c:ProjectContext){ensureNotes(c);ensureAssets(c);ensureKnowledge(c);ensurePdf(c);c.db.exec('CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,data TEXT NOT NULL);CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,data TEXT NOT NULL)');}
export async function createBackup(c:ProjectContext,automatic=false):Promise<Job>{
 ensureTransfer(c);const id=randomUUID(),dir=join(c.root,'staging','backup-'+id);await mkdir(dir);const job:Job={id,type:'backup',status:'running',stage:'创建快照',path:join(c.root,'backups',id+'.zip'),createdAt:new Date().toISOString(),automatic};c.db.prepare('INSERT INTO jobs VALUES(?,?)').run(id,JSON.stringify(job));
 try{
 await withProjectWriteLock(c.project.projectId,async()=>{await recoverPendingPdfPublishes(c);await backup(c.db,join(dir,'library.sqlite'));await copyFile(join(c.root,'project.json'),join(dir,'project.json'));const files=new Set<string>();for(const row of c.db.prepare('SELECT data FROM documents').all()){const d=readJson<any>(row)!;files.add(`source/${d.id}.pdf`);if(d.pdfRevision)files.add(`documents/${d.id}/教材-批注.pdf`);}for(const row of c.db.prepare('SELECT data FROM assets').all()){const asset=readJson<any>(row)!;files.add('assets/'+asset.path);}for(const rel of files){await mkdir(dirname(join(dir,rel)),{recursive:true});await copyFile(join(c.root,rel),join(dir,rel));}});
 const files=await fileList(dir);const manifest={formatVersion:1,projectId:c.project.projectId,createdAt:new Date().toISOString(),databaseSchemaVersion:1,files:await Promise.all(files.map(async path=>({path,size:(await stat(join(dir,path))).size,sha256:await hash(join(dir,path))})))};await atomicJson(join(dir,'manifest.json'),manifest);job.stage='压缩备份';await zipFolder(dir,job.path);job.status='completed';job.stage='完成';c.db.prepare('UPDATE jobs SET data=? WHERE id=?').run(JSON.stringify(job),id);return job;
 }catch(e){job.status='failed';job.error=String(e);c.db.prepare('UPDATE jobs SET data=? WHERE id=?').run(JSON.stringify(job),id);throw e;}finally{await rm(dir,{recursive:true,force:true});}
}
export async function maybeAutoBackup(c:ProjectContext){ensureTransfer(c);const setting=backupSettings(c);if(!setting.enabled||!c.db.prepare('SELECT 1 FROM documents LIMIT 1').get())return;const today=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'});const jobs=c.db.prepare('SELECT data FROM jobs').all().map(r=>readJson<Job>(r)!).filter(j=>j.type==='backup'&&j.automatic&&j.status==='completed');if(jobs.some(j=>new Date(j.createdAt).toLocaleDateString('en-CA',{timeZone:'Asia/Shanghai'})===today))return;await createBackup(c,true);const sorted=c.db.prepare('SELECT data FROM jobs').all().map(r=>readJson<Job>(r)!).filter(j=>j.type==='backup'&&j.automatic&&j.status==='completed').sort((a,b)=>b.createdAt.localeCompare(a.createdAt));for(const job of sorted.slice(setting.keep)){if(downloading(job.path))continue;await rm(await jobPath(c,job,'remove'),{force:true});c.db.prepare('DELETE FROM jobs WHERE id=?').run(job.id);}}
async function createExport(c:ProjectContext,documentId:string,sectionId?:string,noteId?:string){
 ensureTransfer(c);const d=getDocument(c,documentId);
 const id=randomUUID(),dir=join(c.root,'staging','export-'+id);await mkdir(join(dir,'assets'),{recursive:true});
 let notes=c.db.prepare('SELECT data FROM notes WHERE documentId=? AND deletedAt IS NULL').all(documentId).map(r=>readJson<NoteDTO>(r)!).map(note=>({...note,content:normalizeHeadingNumbering(note.content)}));
 const sections=c.db.prepare('SELECT data FROM sections WHERE documentId=?').all(d.id).map(r=>readJson<SectionDTO>(r)!);
 const chapterId=chapterFor(sections,sectionId)?.id??sectionId;
 if(sectionId)requireValue(sections.find(section=>section.id===sectionId));
 const filenames=exportNoteFiles(notes,sections);
 if(noteId)notes=[requireValue(notes.find(note=>note.id===noteId))];
 if(chapterId)notes=notes.filter(note=>chapterFor(sections,note.sectionId)?.id===chapterId);
 const noteIds=new Set(notes.map(n=>n.id)),noteFiles=new Map(notes.map(note=>[note.id,filenames.get(note.id)!]));
 const sectionPath=(id:string|null)=>{const labels:string[]=[],seen=new Set<string>();while(id&&!seen.has(id)){seen.add(id);const section=sections.find(s=>s.id===id);if(!section)break;labels.unshift(section.title);id=section.parentId;}return labels.join(' / ')||'未归属';};
 const exportAssets=new Set<string>();
 for(const n of notes){
  const assetUrls=new Map<string,string>();
  for(const row of c.db.prepare('SELECT assetId FROM note_assets WHERE noteId=?').all(n.id) as {assetId:string}[]){
   const asset=readJson<{id:string;path:string}>(c.db.prepare('SELECT data FROM assets WHERE id=?').get(row.assetId));
   if(asset){exportAssets.add(asset.path);assetUrls.set(asset.id,'assets/'+markdownFileLink(asset.path));}
  }
  let text=`# ${n.title}\n\n笔记 ID：${n.id}\n\n所属章节：${sectionPath(n.sectionId)}\n\n`;
  const sourceIds=new Set(sourceAnchorIds(n.content));
  for(const a of n.anchors.filter(anchor=>!sourceIds.has(anchor.id)))text+=`> ${a.quote||'区域引用'}\n> PDF 第 ${a.pageIndex+1} 页\n\n`;
  text+=toMarkdown(n.content,{
   assetUrl:assetId=>assetUrls.get(assetId),
   noteUrl:noteId=>noteFiles.has(noteId)?markdownFileLink(noteFiles.get(noteId)!):`zhiye://note/${encodeURIComponent(noteId)}`,
  });
  await writeFile(join(dir,noteFiles.get(n.id)!),text);
 }
 for(const path of exportAssets)await copyFile(join(c.root,'assets',path),join(dir,'assets',path));
 const meta:Record<string,unknown>={'document.json':d,'sections.json':sections,'notes.json':notes,'anchors.json':notes.flatMap(n=>n.anchors),'relations.json':c.db.prepare('SELECT * FROM note_relations').all().filter((r:any)=>noteIds.has(r.sourceId)&&noteIds.has(r.targetId)),'pdf-annotations.json':readJson(c.db.prepare('SELECT data FROM pdf_annotations WHERE documentId=?').get(d.id))};
 for(const [name,value]of Object.entries(meta))await atomicJson(join(dir,name),value);
 await atomicJson(join(dir,'manifest.json'),{formatVersion:1,projectId:c.project.projectId,createdAt:new Date().toISOString(),noteFiles:Object.fromEntries(noteFiles)});
 const path=join(c.root,'staging',id+'.zip');await zipFolder(dir,path);await rm(dir,{recursive:true,force:true});
 const job:Job={id,type:'export',status:'completed',stage:'完成',path,createdAt:new Date().toISOString()};c.db.prepare('INSERT INTO jobs VALUES(?,?)').run(id,JSON.stringify(job));return job;
}
export async function inspectRestore(c:ProjectContext,bytes:Buffer){const id=randomUUID(),dir=join(c.root,'staging','restore-'+id);await mkdir(dir);try{const archive=await unzipper.Open.buffer(bytes);const paths=new Set<string>();let total=0;for(const file of archive.files){if(file.type==='Directory')continue;const path=file.path;if(isAbsolute(path)||path.includes('\\')||path.split('/').some(x=>x==='..'||x==='')||paths.has(path)||((file.externalFileAttributes>>>16)&0xf000)===0xa000)throw new AppError(400,'ARCHIVE_PATH','备份文件路径无效');paths.add(path);total+=file.uncompressedSize;if(total>10*1024**3||file.uncompressedSize>2*1024**3)throw new AppError(400,'ARCHIVE_SIZE','备份解压大小超过限制');await mkdir(dirname(join(dir,path)),{recursive:true});await pipeline(file.stream(),createWriteStream(join(dir,path)));if((await stat(join(dir,path))).size!==file.uncompressedSize)throw new AppError(400,'ARCHIVE_SIZE','文件大小与清单不符');}
 const manifest=z.object({formatVersion:z.literal(1),projectId:z.string(),files:z.array(z.object({path:z.string(),sha256:z.string(),size:z.number()}))}).parse(JSON.parse(await readFile(join(dir,'manifest.json'),'utf8')));for(const f of manifest.files){if(!paths.has(f.path)||f.path.includes('..')||isAbsolute(f.path)||(await stat(join(dir,f.path))).size!==f.size||await hash(join(dir,f.path))!==f.sha256)throw new AppError(400,'HASH','备份文件不完整或校验不一致');}if(paths.size!==manifest.files.length+1||!manifest.files.some(f=>f.path==='library.sqlite')||!manifest.files.some(f=>f.path==='project.json'))throw new AppError(400,'MANIFEST','备份清单缺失文件或有未声明文件');const db=new DatabaseSync(join(dir,'library.sqlite'),{readOnly:true});try{const check=db.prepare('PRAGMA integrity_check').get() as any;if(check.integrity_check!=='ok')throw new AppError(400,'DATABASE','备份数据库损坏');}finally{db.close();}return {restoreId:id,manifest,dir};
 }catch(e){await rm(dir,{recursive:true,force:true});if(e instanceof AppError)throw e;throw new AppError(400,'INVALID_BACKUP','不是可恢复的完整备份：'+String(e));}}
export async function transferRoutes(app:FastifyInstance,registry:ProjectRegistry){
 const previews=new Map<string,{projectId:string;dir:string;manifest:any}>();const context=async(req:FastifyRequest)=>{const c=await registry.get(params(req).projectId);ensureTransfer(c);return c;};const publicJob=(job:Job)=>({...job,path:undefined,downloadReady:job.status==='completed'});
 app.post(prefix+'/backups',async req=>publicJob(await createBackup(await context(req))));
 app.get(prefix+'/backups',async req=>{const c=await context(req);return c.db.prepare('SELECT data FROM jobs').all().map(r=>readJson<Job>(r)!).filter(j=>j.type==='backup').map(publicJob);});
 app.get(prefix+'/storage',async req=>storageReport(await context(req)));
 app.post(prefix+'/storage/cleanup',async req=>cleanup(await context(req),req.body));
 app.get(prefix+'/settings',async req=>{const c=await context(req);return backupSettings(c);});
 app.put(prefix+'/settings',async req=>{const c=await context(req),b=z.object({enabled:z.boolean(),keep:z.number().int().min(1).max(30)}).parse(req.body);c.db.prepare("INSERT OR REPLACE INTO settings VALUES('backup',?)").run(JSON.stringify(b));return b;});
 app.post(prefix+'/exports',async req=>{const c=await context(req),b=z.object({documentId:z.string(),sectionId:z.string().optional(),noteId:z.string().optional(),format:z.enum(['markdown','docx']).default('markdown')}).refine(b=>!(b.noteId&&b.sectionId),'请选择一种导出范围').parse(req.body);if(b.format==='docx'){const job=await createWordExport(c,b,zipFolder);c.db.prepare('INSERT INTO jobs VALUES(?,?)').run(job.id,JSON.stringify(job));return publicJob(job);}return publicJob(await createExport(c,b.documentId,b.sectionId,b.noteId));});
 app.get(prefix+'/jobs/:id',async req=>{const c=await context(req);return publicJob(requireValue(readJson<Job>(c.db.prepare('SELECT data FROM jobs WHERE id=?').get(params(req).id))));});
 app.get(prefix+'/jobs/:id/download',async(req,reply)=>{const c=await context(req);const job=requireValue(readJson<Job>(c.db.prepare('SELECT data FROM jobs WHERE id=?').get(params(req).id)));if(job.status!=='completed')throw new AppError(409,'JOB','任务尚未完成');const path=await jobPath(c,job,'download');const release=beginDownload(path);const stream=createReadStream(path);stream.once('close',release);return reply.type(job.mime??'application/zip').header('content-disposition',`attachment; filename="zhiye-${job.type}-${job.id.slice(0,8)}.${job.mime?.includes('wordprocessingml')?'docx':'zip'}"${job.downloadName?"; filename*=UTF-8''"+encodeURIComponent(job.downloadName).replace(/['()*]/g,ch=>'%'+ch.charCodeAt(0).toString(16)):''}`).send(stream);});
 app.post(prefix+'/restores',async req=>{const c=await context(req);const part=await req.file({limits:{fileSize:2*1024**3}});if(!part)throw new AppError(400,'BACKUP','请选择完整备份 ZIP');const result=await inspectRestore(c,await part.toBuffer());previews.set(result.restoreId,{projectId:c.project.projectId,dir:result.dir,manifest:result.manifest});return {restoreId:result.restoreId,manifest:result.manifest};});
 app.post(prefix+'/restores/:id/confirm',async req=>{
  const current=await context(req),id=params(req).id,preview=requireValue(previews.get(id));
  if(preview.projectId!==current.project.projectId)throw new AppError(404,'RESTORE','此恢复任务不属于当前项目');
  const {rootPath}=z.object({rootPath:z.string()}).parse(req.body);
  const meta=z.object({name:z.string(),projectId:z.string()}).parse(JSON.parse(await readFile(join(preview.dir,'project.json'),'utf8')));
  const files=preview.manifest.files as {path:string;sha256:string}[];
  const changed=()=>new AppError(400,'HASH','备份文件已改变，请重新校验完整备份');
  if(meta.projectId!==preview.manifest.projectId||await hash(join(preview.dir,'project.json'))!==files.find(file=>file.path==='project.json')?.sha256)throw changed();
  const restored=await registry.create(meta.name+'（恢复）',rootPath,{
    sourceId:meta.projectId,
    async copy(root){
      for(const file of files){
        if(file.path==='project.json')continue;
        if(file.path!=='library.sqlite'&&!/^(source|documents|assets)\//.test(file.path))throw new AppError(400,'MANIFEST','备份文件位置无效');
        const target=join(root,file.path);
        await mkdir(dirname(target),{recursive:true});
        await copyFile(join(preview.dir,file.path),target,constants.COPYFILE_EXCL);
        if(await hash(target)!==file.sha256)throw changed();
      }
    },
    initialize({db,project}){
      transaction(db,()=>{
        db.exec('DELETE FROM jobs; DELETE FROM pdf_publish_journal; DELETE FROM pdf_receipts; DELETE FROM mutation_receipts;');
        const visit=(node:any)=>{
          if(node.type==='image'&&node.attrs?.assetId)node.attrs.src='/api/projects/'+project.projectId+'/assets/'+node.attrs.assetId;
          for(const child of node.content??[])visit(child);
        };
        for(const row of db.prepare('SELECT id,data FROM notes').all()){
          const note=JSON.parse(String(row.data));visit(note.content);
          db.prepare('UPDATE notes SET data=? WHERE id=?').run(JSON.stringify(note),row.id);
        }
        for(const row of db.prepare('SELECT id,data FROM documents').all()){
          const document=JSON.parse(String(row.data));document.projectId=project.projectId;
          db.prepare('UPDATE documents SET data=? WHERE id=?').run(JSON.stringify(document),row.id);
        }
      });
    }
  });
  previews.delete(id);await rm(preview.dir,{recursive:true,force:true});return restored;
 });
}
