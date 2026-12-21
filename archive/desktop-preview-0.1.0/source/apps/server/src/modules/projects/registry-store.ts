import { createHash, randomUUID } from 'node:crypto';
import { lstat, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { ProjectDTO } from '../../../../../packages/shared/src';
import { AppError } from '../../core/errors';
import { overlaps, projectIdPattern } from './project-inspection';

export const projectSchema=z.object({
  projectId:z.string().regex(projectIdPattern),name:z.string().refine(value=>!!value.trim()),
  rootPath:z.string().refine(path=>isAbsolute(path)&&!path.includes('\0')),
  lastOpenedAt:z.string().min(1)
}).strict();
export function parseRegistry(bytes:Buffer|null):ProjectDTO[]{
  if(bytes===null)return [];
  try{
    const projects=z.array(projectSchema).parse(JSON.parse(bytes.toString('utf8')));
    for(const [index,project] of projects.entries()){
      if(projects.slice(0,index).some(old=>old.projectId===project.projectId||overlaps(old.rootPath,project.rootPath)))throw new Error();
    }
    return projects;
  }catch{throw new AppError(409,'INVALID_REGISTRY','项目清单损坏或包含重复记录，请检查原清单');}
}
export const digest=(bytes:Buffer|string|null)=>bytes===null?null:createHash('sha256').update(bytes).digest('hex');
export async function readOptional(path:string){
  const file=await lstat(path).catch((error:NodeJS.ErrnoException)=>{if(error.code!=='ENOENT')throw error;return null;});
  if(!file)return null;
  if(!file.isFile())throw new AppError(409,'INVALID_REGISTRY','清单或状态文件类型不受支持');
  return readFile(path);
}
export async function syncDirectory(path:string){
  if(process.platform==='win32')return;
  const directory=await open(path,'r');
  try{await directory.sync();}finally{await directory.close();}
}
export async function atomicBytes(path:string,bytes:Buffer,temporary=path+'.'+randomUUID()+'.partial',beforeRename?:()=>Promise<void>){
  const file=await open(temporary,'wx',0o600);
  try{
    try{await file.writeFile(bytes);await file.sync();}finally{await file.close();}
    if(!(await readFile(temporary)).equals(bytes))throw new Error('临时文件写入校验失败');
    await beforeRename?.();
    await rename(temporary,path);
  }catch(error){await unlink(temporary).catch(()=>{});throw error;}
  await syncDirectory(dirname(path));
}
export const atomicJson=(path:string,data:unknown)=>atomicBytes(path,Buffer.from(JSON.stringify(data,null,2)));

export class RegistryStore {
  private pending=Promise.resolve();
  private current:Buffer|null=null;
  projects:ProjectDTO[]=[];
  readonly path:string;
  blocked=false;
  constructor(root:string){this.path=join(root,'projects.json');}
  exclusive<T>(fn:()=>Promise<T>):Promise<T>{
    const result=this.pending.then(fn);
    this.pending=result.then(()=>{},()=>{});
    return result;
  }
  async init(){this.publish(await readOptional(this.path));}
  publish(bytes:Buffer|null){
    this.projects=parseRegistry(bytes);
    this.current=bytes;
  }
  async snapshot(){
    if(this.blocked)throw new AppError(409,'RECOVERY_REQUIRED','项目清单需要恢复，请重新启动');
    const bytes=await readOptional(this.path);
    if(digest(bytes)!==digest(this.current))throw new AppError(409,'REGISTRY_CHANGED','清单已改变，请重新启动后检查');
    return bytes;
  }
  async replace(next:ProjectDTO[]){
    const bytes=Buffer.from(JSON.stringify(next,null,2));
    parseRegistry(bytes);
    await atomicBytes(this.path,bytes,undefined,async()=>{await this.snapshot();});
    this.publish(bytes);
  }
}
