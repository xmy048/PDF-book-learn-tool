import {createHash} from 'node:crypto';
import {lstatSync,realpathSync,unlinkSync,type Stats} from 'node:fs';
import {readdir,lstat} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {z} from 'zod';
import {AppError} from '../../core/errors';
import {readJson,transaction} from '../../core/database';
import {withProjectWriteLock} from '../../core/project-write-lock';
import type {ProjectContext} from '../projects/registry';
import type {CleanupResult,StorageFile,StorageScan} from '../../../../../packages/shared/src/storage';

const activeDownloads=new Map<string,number>();
export function beginDownload(path:string){
 activeDownloads.set(path,(activeDownloads.get(path)??0)+1);
 return ()=>{const n=(activeDownloads.get(path)??1)-1;if(n)activeDownloads.set(path,n);else activeDownloads.delete(path);};
}
export const downloading=(path:string)=>activeDownloads.has(path);
export function backupSettings(c:ProjectContext){
 return readJson<{enabled:boolean;keep:number}>(c.db.prepare("SELECT data FROM settings WHERE key='backup'").get())??{enabled:true,keep:7};
}
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const partial=new RegExp(`^${uuid}(?:\\.zip)?\\.partial$`);
const serverStarted=Date.now()-process.uptime()*1000;
type Job={id:string;path:string;type:string;status:string;createdAt:string;automatic?:boolean;downloadName?:string};
type Entry={file:StorageFile;path:string;jobId?:string};
function fingerprint(c:ProjectContext,path:string,s:Stats,kind:string){
 return createHash('sha256').update(JSON.stringify([c.project.projectId,path,kind,s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs])).digest('hex');
}
// Walk without following links. Only direct children of the two managed folders
// can ever become candidates. Unknown files still count towards project size.
async function measure(c:ProjectContext){
 const sizes:StorageScan['sizes']={backups:0,database:0,pdf:0,assets:0,exports:0,temporary:0,other:0};
 const direct=new Map<string,Stats>();let skipped=0;
 async function walk(dir:string,top=''){
  for(const name of await readdir(dir)){
   const path=join(dir,name),group=top||name;
   try{
    const info=await lstat(path);
    if(info.isSymbolicLink()){skipped++;continue;}
    if(info.isDirectory()){await walk(path,group);continue;}
    if(!info.isFile()){skipped++;continue;}
    if((group==='backups'||group==='staging')&&dir===join(c.root,group)&&info.nlink===1)direct.set(path,info);
    const category=group==='backups'?'backups':group==='assets'?'assets':group==='documents'||group==='source'?'pdf':/^library\.sqlite(?:-wal|-shm|-journal)?$/.test(group)?'database':'other';
    sizes[category]+=info.size;
   }catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT'){skipped++;continue;}throw e;}
  }
 }
 await walk(c.root);return {sizes,direct,skipped};
}
async function scan(c:ProjectContext){
 const {sizes,direct,skipped}=await measure(c),{keep,enabled}=backupSettings(c);
 const entries:Entry[]=[],jobs:Job[]=[],busy=new Set<string>();
 for(const row of c.db.prepare('SELECT id,data FROM jobs').all()){
  const j=readJson<Job>(row)!;
  if(j.id!==row.id||!z.string().uuid().safeParse(j.id).success)continue;
  if(j.status==='running'){busy.add(j.id);continue;}
  if(j.status!=='completed'||!direct.has(j.path)||!Number.isFinite(Date.parse(j.createdAt)))continue;
  const folder=j.type==='backup'?'backups':'staging';
  if(j.type!=='backup'&&j.type!=='export')continue;
  if(j.path!==join(c.root,folder,j.id+'.zip')&&!(j.type==='export'&&j.path===join(c.root,folder,j.id+'.docx')))continue;
  jobs.push(j);
 }
 jobs.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt));
 const backups=jobs.filter(j=>j.type==='backup'),automatic=backups.filter(j=>j.automatic);
 const protectedIds=new Set(automatic.slice(0,keep).map(j=>j.id));
 if(!automatic.length&&backups.length)protectedIds.add(backups[0].id);
 function add(path:string,info:Stats,kind:StorageFile['kind'],job?:Job){
  if(downloading(path))return;
  const name=basename(path),id=fingerprint(c,path,info,kind);
  entries.push({path,jobId:job?.id,file:{id,kind,name,label:job?.downloadName||name,date:job?.createdAt??info.mtime.toISOString(),bytes:info.size}});
 }
 for(const j of jobs){
  const info=direct.get(j.path)!;
  if(j.type==='export'){sizes.other-=info.size;sizes.exports+=info.size;add(j.path,info,'export',j);}
  else if(!protectedIds.has(j.id))add(j.path,info,j.automatic?'automatic':'manual',j);
 }
 const cutoff=Math.min(serverStarted,Date.now()-86400000);
 for(const [path,info] of direct){
  const name=basename(path);
  if(!partial.test(name)||info.mtimeMs>=cutoff||busy.has(name.split('.')[0]))continue;
  if(dirname(path)===join(c.root,'backups')){if(!name.endsWith('.zip.partial'))continue;sizes.backups-=info.size;}
  else sizes.other-=info.size;
  sizes.temporary+=info.size;add(path,info,'temporary');
 }
 const report:StorageScan={name:c.project.name,root:c.root,total:Object.values(sizes).reduce((sum,n)=>sum+n,0),sizes,skipped,keep,enabled,
  automaticCount:automatic.length,manualCount:backups.length-automatic.length,files:entries.map(e=>e.file)};
 return {entries,report};
}
export async function storageReport(c:ProjectContext){return (await scan(c)).report;}
const request=z.object({ids:z.array(z.string().regex(/^[0-9a-f]{64}$/)).min(1).max(1000),manual:z.boolean(),confirm:z.literal(true)}).strict();
const stale=()=>new AppError(409,'STORAGE_CHANGED','文件或保留策略已变化，请重新扫描后再选择。');
export async function cleanup(c:ProjectContext,body:unknown){
 const {ids,manual}=request.parse(body);
 return withProjectWriteLock(c.project.projectId,async()=>{
  const {entries}=await scan(c),byId=new Map(entries.map(e=>[e.file.id,e]));
  const selected=[...new Set(ids)].map(id=>{const entry=byId.get(id);if(!entry)throw stale();return entry;});
  if(!manual&&selected.some(e=>e.file.kind==='manual'))throw new AppError(400,'MANUAL','请单独确认删除手动备份');
  const result:CleanupResult={count:0,bytes:0,failed:[]};
  // Recheck the entire selection before the first deletion. No client paths,
  // recursive removal or await between final validation and unlink.
  for(const {path,file} of selected){
   const s=lstatSync(path,{throwIfNoEntry:false});
   if(!s?.isFile()||s.nlink!==1||realpathSync(path)!==path||downloading(path)||fingerprint(c,path,s,file.kind)!==file.id)throw stale();
  }
  const remove=c.db.prepare('DELETE FROM jobs WHERE id=?');
  for(const {path,jobId,file} of selected){
   try{
    transaction(c.db,()=>{
     if(jobId&&remove.run(jobId).changes!==1)throw stale();
     unlinkSync(path);
    });
    result.count++;result.bytes+=file.bytes;
   }catch{result.failed.push(file.name);}
  }
  return result;
 });
}
