import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { LegacyResult } from '../../../../../packages/shared/src/legacy-projects';
import { AppError } from '../../core/errors';
import { previews, scanLegacy } from './legacy-preview';
import { samePath } from './project-inspection';
import type { ProjectRegistry } from './registry';

const stale=()=>new AppError(409,'PREVIEW_STALE','预览已失效或项目已改变，请重新预览');
const invalid=()=>new AppError(400,'INVALID_SELECTION','请选择预览中的可接入项目，不要重复选择');

async function ensureUnlocked(path:string){
  try{await lstat(path);}
  catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;}
  throw new AppError(409,'SOURCE_IN_USE','请先在原浏览器保存笔记和 PDF，关闭旧页面并正常退出旧版知页，再重新预览');
}
export function applyLegacy(registry:ProjectRegistry,previewId:string,entryIds:string[]):Promise<LegacyResult>{
  return registry.store.exclusive(async()=>{
    const records=previews(registry);
    const preview=records.get(previewId);
    if(!preview)throw stale();
    const ids=new Set(entryIds);
    if(!ids.size||ids.size!==entryIds.length)throw invalid();
    const indexes=preview.items.flatMap((item,index)=>ids.has(item.entryId)?[index]:[]);
    if(indexes.length!==ids.size)throw invalid();
    const selected=indexes.map(index=>{
      const {project,status}=preview.items[index];
      if(status!=='ready'&&status!=='offline')throw invalid();
      return {project,status} as const;
    });
    const current=await scanLegacy(preview.requestedRoot,registry).catch(()=>{throw stale();});
    if(!samePath(preview.sourceRoot,current.sourceRoot)||current.sourceDigest!==preview.sourceDigest||current.targetDigest!==preview.targetDigest)throw stale();
    for(const index of indexes){
      const before=preview.items[index],now=current.items[index];
      if(!now||now.status!==before.status||now.identity!==before.identity||!samePath(now.project.rootPath,before.project.rootPath))throw stale();
    }
    await ensureUnlocked(join(current.sourceRoot,'app-state','.zhiye-instance'));
    for(const {project,status} of current.items){
      if(status==='ready'||status==='duplicate'&&!registry.contexts.has(project.projectId))await ensureUnlocked(join(project.rootPath,'.zhiye-lock'));
    }
    if(Date.now()>=preview.expiresAt)throw stale();
    const next=[...registry.projects,...selected.map(item=>item.project)];
    const migrationId=await registry.journal.commit({sourceRoot:current.sourceRoot,sourceDigest:current.sourceDigest,selected,undoOf:null},Buffer.from(JSON.stringify(next,null,2)),preview.targetDigest);
    records.delete(previewId);
    return {migrationId,added:selected.length,offline:selected.filter(item=>item.status==='offline').length,
      skipped:preview.items.length-selected.length,conflicts:preview.items.filter(item=>item.status==='conflict').length};
  });
}
