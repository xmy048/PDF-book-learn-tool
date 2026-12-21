import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { ProjectDTO } from '../../../../../packages/shared/src';
import type { AppPaths } from '../../../../../scripts/app-paths.mjs';
import { suggestedPath } from '../../../../../packages/shared/src/app-storage';
import { openDatabase, verifyDatabase } from '../../core/database';
import { AppError, requireValue } from '../../core/errors';
import { canonicalPath } from '../../core/platform-paths';
import { databaseIdentity, inspectProject, offline, overlaps, registeredPath, samePath } from './project-inspection';
import { acquireProjectLock } from './project-lock';
import { LegacyJournal } from './legacy-journal';
import { applyLegacy } from './legacy-commit';
import { atomicJson, digest, readOptional, RegistryStore } from './registry-store';

export { atomicJson } from './registry-store';
export type ProjectContext={project:ProjectDTO;root:string;db:ReturnType<typeof openDatabase>};
type OpenContext=ProjectContext & {unlock:()=>Promise<void>;marker:string;rootId:string;fileId:string;verified:boolean};
type Restore={sourceId:string;copy:(root:string)=>Promise<void>;initialize:(context:ProjectContext)=>void};
const fileId=(identity:string)=>identity.split(':',2).join(':');

async function directoryId(root:string){
  const dir=await lstat(root,{bigint:true});
  if(!dir.isDirectory())throw new AppError(409,'PROJECT_CHANGED','项目目录已变化');
  return dir.dev+':'+dir.ino;
}

async function currentIdentity(context:OpenContext){
  const identity=await databaseIdentity(context.root).catch(()=>null);
  if(!identity||fileId(identity)!==context.fileId||await directoryId(context.root).catch(()=>null)!==context.rootId){
    throw new AppError(409,'PROJECT_CHANGED','项目目录或数据库已被替换或暂不可用，请正常关闭知页后检查存储位置');
  }
  return identity;
}

export class ProjectRegistry {
  readonly store:RegistryStore;
  readonly contexts=new Map<string,OpenContext>();
  readonly stateDir:string;
  readonly journal:LegacyJournal;
  onOpened?: (context:ProjectContext)=>Promise<void>|void;
  onClosing?: (context:ProjectContext)=>Promise<void>|void;
  constructor(public registryRoot:string,readonly paths?:AppPaths){
    this.store=new RegistryStore(registryRoot);
    this.stateDir=paths?.stateDir??registryRoot;
    this.journal=new LegacyJournal(this.store,this.stateDir);
  }
  get projects(){return this.store.projects;}
  set projects(value:ProjectDTO[]){this.store.projects=value;}
  async init(){
    await mkdir(this.registryRoot,{recursive:true,mode:0o700});
    await this.journal.recoverRegistry();
    await this.store.init();
  }
  applyLegacy(previewId:string,entryIds:string[]){return applyLegacy(this,previewId,entryIds);}
  undoLegacy(migrationId:string){return this.store.exclusive(()=>this.journal.undoLegacy(migrationId,this.contexts.size!==0));}
  persist(){return this.store.exclusive(()=>this.store.replace(this.projects));}
  async checkLocation(root:string,exceptId?:string){
    const paths=this.paths;
    const reserved=[this.registryRoot,...(paths?[paths.appRoot,paths.registryDir,paths.configDir,paths.stateDir,paths.cacheDir,paths.logDir]:[])];
    for(const path of new Set(reserved)){
      if(overlaps(root,await registeredPath(path)))throw new AppError(409,'RESERVED_PATH','项目目录不能与程序或应用存储目录重叠');
    }
    for(const project of this.projects){
      if(project.projectId!==exceptId&&overlaps(root,await registeredPath(project.rootPath)))throw new AppError(409,'OVERLAPPING_PROJECT','项目目录不能相同或互相嵌套');
    }
  }
  create(name:string,rootPath:string,restore?:Restore,readDefault?:()=>Promise<string|null>){
    return this.store.exclusive(async()=>{
      if(!name.trim()||!isAbsolute(rootPath))throw new AppError(400,'INVALID_PATH','请输入项目名称和绝对路径');
      await this.store.snapshot();
      if(readDefault){
        const expected=suggestedPath({defaultProjectsDir:await readDefault(),separator:sep},name);
        if(!expected||expected!==rootPath)throw new AppError(409,'STALE_SUGGESTION','默认目录或项目名称已变化，请刷新后重新选择位置');
      }
      const root=await canonicalPath(resolve(rootPath));
      if(readDefault&&!samePath(root,rootPath))throw new AppError(409,'REDIRECTED_PATH','建议目录指向其他位置，请更换名称或手动指定目录');
      await this.checkLocation(root);
      await mkdir(root,{recursive:true});
      if(!samePath(root,await realpath(root))||(await readdir(root)).length)throw new AppError(409,'NOT_EMPTY','请选择空目录，或使用“打开已有项目”');
      const project={projectId:randomUUID(),name:name.trim(),rootPath:root,lastOpenedAt:new Date().toISOString()};
      return this.register(project,true,restore);
    });
  }
  open(rootPath:string,expectedId?:string){return this.store.exclusive(()=>this.openExisting(rootPath,expectedId));}
  relocate(projectId:string,rootPath:string){
    return this.store.exclusive(async()=>{
      requireValue(this.projects.find(project=>project.projectId===projectId));
      if(this.contexts.has(projectId))throw new AppError(409,'PROJECT_OPEN','请先关闭项目再重新定位');
      return this.openExisting(rootPath,projectId,true);
    });
  }
  private async openExisting(path:string,expectedId?:string,relocating=false){
    await this.store.snapshot();
    const {id,root,name}=await inspectProject(path,expectedId).catch(error=>{
      if(offline(error))throw new AppError(409,'PROJECT_OFFLINE','存储位置暂不可用，请连接磁盘或重新定位');
      throw error;
    });
    const previous=this.projects.find(project=>project.projectId===id);
    if(!relocating&&previous&&!samePath(await registeredPath(previous.rootPath),root))throw new AppError(409,'DUPLICATE_ID','同一项目已登记在其他位置，请使用重新定位',{projectId:id});
    await this.checkLocation(root,id);
    return this.register({projectId:id,name,rootPath:root,lastOpenedAt:new Date().toISOString()},false);
  }
  private async register(project:ProjectDTO,create:boolean,restore?:Restore){
    const {projectId,rootPath:root}=project;
    const next=[project,...this.projects.filter(item=>item.projectId!==projectId)];
    const current=this.contexts.get(projectId);
    if(current){
      if(!samePath(current.root,root))throw new AppError(409,'DUPLICATE_ID','同一项目已从其他位置打开');
      await this.checkedContext(current);
      await this.store.replace(next);
      current.project=project;
      return project;
    }
    const rootId=await directoryId(root);
    const unlock=await acquireProjectLock(root);
    let context:OpenContext|undefined;
    try{
      const checks=join(this.stateDir,'database-checks');
      await mkdir(checks,{recursive:true,mode:0o700});
      const marker=join(checks,digest(JSON.stringify([projectId,root,1]))!+'.json');
      let verifiedFile:string|undefined;
      if(create){
        if((await readdir(root)).some(name=>name!=='.zhiye-lock'))throw new AppError(409,'NOT_EMPTY','请选择空目录');
        await restore?.copy(root);
        await writeFile(join(root,'project.json'),JSON.stringify({...project,formatVersion:1,restoredFrom:restore?.sourceId},null,2),{flag:'wx'});
      }
      if(!create||restore){
        const verified=await inspectProject(root,projectId);
        if(!samePath(verified.root,root))throw new AppError(409,'PROJECT_CHANGED','项目位置已改变');
        const identity=await databaseIdentity(root);
        const previous=await readOptional(marker);
        const wal=await lstat(join(root,'library.sqlite-wal')).catch((error:NodeJS.ErrnoException)=>{if(error.code!=='ENOENT')throw error;return null;});
        if(wal||previous?.toString()!==JSON.stringify(identity))await verifyDatabase(root);
        if(identity!==await databaseIdentity(root))throw new AppError(409,'PROJECT_CHANGED','项目数据库已改变，请重试');
        verifiedFile=fileId(identity);
      }
      await atomicJson(marker,null);
      context={project,root,db:openDatabase(root,create&&!restore),unlock,marker,rootId,fileId:verifiedFile??'',verified:verifiedFile!==undefined};
      // 新建库也要绑定文件身份，但首次重新打开仍需完整性检查。
      if(!verifiedFile)context.fileId=fileId(await databaseIdentity(root));
      await currentIdentity(context);
      restore?.initialize(context);
      for(const sub of ['source','documents','assets','staging','backups','logs'])await mkdir(join(root,sub),{recursive:true});
      await this.onOpened?.(context);
      await this.store.replace(next);
      this.contexts.set(projectId,context);
      return project;
    }catch(error){
      if(context)await this.release(context,false);
      else await unlock();
      throw error;
    }
  }
  async checkedContext(context:OpenContext):Promise<ProjectContext>{
    await currentIdentity(context);
    if(this.contexts.get(context.project.projectId)!==context)throw new AppError(409,'PROJECT_CLOSED','项目已关闭，请重新打开');
    return context;
  }
  async get(projectId:string):Promise<ProjectContext>{
    const context=this.contexts.get(projectId);
    if(context)return this.checkedContext(context);
    return this.store.exclusive(async()=>{
      const project=requireValue(this.projects.find(item=>item.projectId===projectId),'项目不存在，请从首页重新打开');
      if(!this.contexts.has(projectId))await this.openExisting(project.rootPath,projectId);
      return this.checkedContext(requireValue(this.contexts.get(projectId)));
    });
  }
  private async release(context:OpenContext,clean=true){
    this.contexts.delete(context.project.projectId);
    try{
      try{await this.onClosing?.(context);}finally{context.db.close();}
      if(clean&&context.verified){
        const identity=await currentIdentity(context).catch(()=>null);
        if(identity)await atomicJson(context.marker,identity).catch(()=>{});
      }
    }finally{await context.unlock();}
  }
  remove(id:string){
    return this.store.exclusive(async()=>{
      const context=this.contexts.get(id);
      if(context)await this.release(context);
      await this.store.replace(this.projects.filter(project=>project.projectId!==id));
      return {ok:true};
    });
  }
  close(){
    return this.store.exclusive(async()=>{
      const results=await Promise.allSettled([...this.contexts.values()].map(context=>this.release(context)));
      for(const result of results)if(result.status==='rejected')throw result.reason;
    });
  }
}
