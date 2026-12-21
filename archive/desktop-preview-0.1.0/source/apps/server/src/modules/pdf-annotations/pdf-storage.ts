import {createHash} from 'node:crypto';
import {createReadStream,existsSync} from 'node:fs';
import {copyFile,mkdir,readdir,rename,rm,rmdir,open,stat} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {platform} from 'node:process';
import type {ProjectContext} from '../projects/registry';
import type {DocumentDTO} from '../../../../../packages/shared/src';
import {AppError} from '../../core/errors';

export const workingPdf=(c:ProjectContext,id:string)=>join(c.root,'documents',id,'教材-批注.pdf');
export async function pdfHash(path:string){const hash=createHash('sha256');for await(const chunk of createReadStream(path))hash.update(chunk);return hash.digest('hex');}
export async function syncPath(path: string) {
 const windows = platform === 'win32';
 // Node cannot fsync a Windows directory. FlushFileBuffers requires a writable file handle.
 if (windows && (await stat(path)).isDirectory()) return;
 const handle = await open(path, windows ? 'r+' : 'r');
 try {
  await handle.sync();
 } finally {
  await handle.close();
 }
}

/** Publish only a fully written file. Staged saves and target share a filesystem. */
export async function publishPdf(c:ProjectContext,id:string,path:string){
 const target=workingPdf(c,id);await mkdir(join(c.root,'documents',id),{recursive:true});
 if(path===target)return;
 if(dirname(path)===join(c.root,'staging')){
  await rename(path,target);await syncPath(dirname(target));await syncPath(dirname(path));
 }else{
  const temp=target+'.partial';await copyFile(path,temp);await syncPath(temp);await rename(temp,target);await syncPath(dirname(target));
 }
}

/** Legacy projects keep their latest verified copy; remove managed history only. */
export async function compactPdfHistory(c:ProjectContext,document:DocumentDTO){
 const dir=join(c.root,'documents',document.id),history=join(dir,'revisions');
 if(!existsSync(history))return;
 const working=workingPdf(c,document.id);
 if(document.pdfRevision>0){
  const legacy=join(history,document.pdfRevision+'.pdf');
  if(!existsSync(working)){
   if(!existsSync(legacy)||await pdfHash(legacy)!==document.currentSha256)throw new AppError(409,'PDF_MISSING','最新 PDF 缺失或校验失败，历史文件已保留');
   await publishPdf(c,document.id,legacy);
  }
  if(await pdfHash(working)!==document.currentSha256)throw new AppError(409,'EXTERNAL_CHANGE','项目 PDF 已被外部修改，暂未清理历史文件');
  await syncPath(working);await syncPath(dir);
 }
 for(const name of await readdir(history))if(/^\d+\.pdf(?:\.partial)?$/.test(name))await rm(join(history,name));
 await syncPath(history);
 try{await rmdir(history);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOTEMPTY')throw error;}
 await syncPath(dir);
 await rm(working+'.partial',{force:true});
}
