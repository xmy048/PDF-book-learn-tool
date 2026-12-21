import { randomUUID } from 'node:crypto';
import { access, mkdir, readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { constants,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync } from 'node:fs';
import { isAbsolute, join, parse, resolve } from 'node:path';
import { platform } from 'node:process';
import { openDatabase } from '../../core/database';
import { AppError, requireValue } from '../../core/errors';
import { canonicalPath, relativeWithin } from '../../core/platform-paths';
import type { ProjectDTO } from '../../../../../packages/shared/src';
export type ProjectContext={project:ProjectDTO;root:string;db:ReturnType<typeof openDatabase>};
export async function atomicJson(path:string,data:unknown){const tmp=path+'.'+randomUUID()+'.partial';await writeFile(tmp,JSON.stringify(data,null,2));await rename(tmp,path);}
const unavailableVolumeErrors = new Set([
  'ENOENT', 'ENODEV', 'ENETDOWN', 'ENETUNREACH', 'EHOSTUNREACH', 'ENOTCONN', 'ECONNRESET', 'ETIMEDOUT', 'UNKNOWN',
]);
async function registeredPath(path: string): Promise<string> {
  try {
    return await canonicalPath(path);
  } catch (error) {
    if (platform !== 'win32' || !unavailableVolumeErrors.has((error as NodeJS.ErrnoException).code ?? '')) throw error;
    // Windows can report some disconnected drives and shares as UNKNOWN.
    // Confirm the volume itself is unavailable before using the stored path.
    try {
      await realpath(parse(path).root);
    } catch (rootError) {
      if (unavailableVolumeErrors.has((rootError as NodeJS.ErrnoException).code ?? '')) return path;
      throw rootError;
    }
    throw error;
  }
}
function nested(a:string,b:string){return relativeWithin(a,b)!==null;}
export class ProjectRegistry {
  projects:ProjectDTO[]=[];contexts=new Map<string,ProjectContext>();
  private instanceId=randomUUID();
  onOpened?: (context:ProjectContext)=>Promise<void>|void;
  onClosing?: (context:ProjectContext)=>Promise<void>|void;
  constructor(public registryRoot:string){}
  async init(){await mkdir(this.registryRoot,{recursive:true});try{this.projects=JSON.parse(await readFile(join(this.registryRoot,'projects.json'),'utf8'));}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}
  async persist(){await atomicJson(join(this.registryRoot,'projects.json'),this.projects);}
  async create(name:string,rootPath:string){
    if(!name.trim()||!isAbsolute(rootPath))throw new AppError(400,'INVALID_PATH','请输入项目名称和绝对路径');
    const root=await canonicalPath(resolve(rootPath));
    for(const p of this.projects){const old=await registeredPath(p.rootPath);if(nested(root,old)||nested(old,root))throw new AppError(409,'OVERLAPPING_PROJECT','项目目录不能相同或互相嵌套');}
    try{if((await readdir(root)).length)throw new AppError(409,'NOT_EMPTY','请选择空目录，或使用“打开已有项目”');}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
    await mkdir(root,{recursive:true});await access(root,constants.W_OK);
    const project={projectId:randomUUID(),name:name.trim(),rootPath:root,lastOpenedAt:new Date().toISOString()};
    await atomicJson(join(root,'project.json'),{...project,formatVersion:1});
    return this.register(project);
  }
  async open(rootPath:string){
    if(!isAbsolute(rootPath))throw new AppError(400,'INVALID_PATH','请选择绝对路径');
    const root=await realpath(rootPath);const data=JSON.parse(await readFile(join(root,'project.json'),'utf8'));
    if(data.formatVersion!==1||typeof data.name!=='string'||!/^[-\da-f]{36}$/i.test(data.projectId))throw new AppError(400,'INVALID_PROJECT','无法识别项目格式');
    const existing=this.contexts.get(data.projectId);if(existing&&existing.root!==root)throw new AppError(409,'DUPLICATE_ID','同一项目已经从另一位置打开，请先关闭它');
    for(const p of this.projects.filter(p=>p.projectId!==data.projectId)){const old=await registeredPath(p.rootPath);if(nested(root,old)||nested(old,root))throw new AppError(409,'OVERLAPPING_PROJECT','与其他项目目录重叠');}
    return this.register({projectId:data.projectId,name:data.name,rootPath:root,lastOpenedAt:new Date().toISOString()});
  }
  private async register(project:ProjectDTO){
    for(const sub of ['source','documents','assets','staging','backups','logs'])await mkdir(join(project.rootPath,sub),{recursive:true});
    if(!this.contexts.has(project.projectId)){
      const lock=join(project.rootPath,'.zhiye-lock');
      if(existsSync(lock)){let owner;try{owner=JSON.parse(readFileSync(join(lock,'owner.json'),'utf8'));}catch{throw new AppError(409,'PROJECT_LOCKED','项目锁异常，请确认其他程序已退出后检查 .zhiye-lock');}if(owner.instanceId!==this.instanceId){let alive=true;try{process.kill(owner.pid,0);}catch(e){if((e as NodeJS.ErrnoException).code==='ESRCH')alive=false;}if(alive)throw new AppError(409,'PROJECT_LOCKED','此项目已被另一个服务打开');rmSync(lock,{recursive:true});}}
      if(!existsSync(lock))mkdirSync(lock);writeFileSync(join(lock,'owner.json'),JSON.stringify({pid:process.pid,instanceId:this.instanceId}));
      this.contexts.set(project.projectId,{project,root:project.rootPath,db:openDatabase(project.rootPath)});
    }
    this.projects=this.projects.filter(p=>p.projectId!==project.projectId);this.projects.unshift(project);await this.persist();await this.onOpened?.(this.contexts.get(project.projectId)!);return project;
  }
  async get(projectId:string){const context=this.contexts.get(projectId);if(context)return context;const p=requireValue(this.projects.find(p=>p.projectId===projectId),'项目不存在，请从首页重新打开');await this.open(p.rootPath);return requireValue(this.contexts.get(projectId));}
  private release(c:ProjectContext){c.db.close();const lock=join(c.root,'.zhiye-lock');if(existsSync(lock))rmSync(lock,{recursive:true,force:true});}
  async remove(id:string){const context=this.contexts.get(id);if(context){await this.onClosing?.(context);this.release(context);this.contexts.delete(id);}this.projects=this.projects.filter(p=>p.projectId!==id);await this.persist();return {ok:true};}
  async close(){for(const c of this.contexts.values()){await this.onClosing?.(c);this.release(c);}this.contexts.clear();}
}
