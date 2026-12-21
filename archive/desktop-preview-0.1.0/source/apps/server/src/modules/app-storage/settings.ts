import {constants} from 'node:fs';
import {access,lstat,readFile,stat} from 'node:fs/promises';
import {dirname,isAbsolute,join} from 'node:path';
import type {AppPaths} from '../../../../../scripts/app-paths.mjs';
import {canonicalPath,relativeWithin} from '../../core/platform-paths';
import {AppError} from '../../core/errors';
import {atomicJson} from '../projects/registry';

export class StorageSettings {
  private tail=Promise.resolve();
  constructor(private paths:AppPaths,private projects:()=>string[]){}
  private get file(){return join(this.paths.configDir,'settings.json');}

  private async read():Promise<Record<string,unknown>>{
    try{
      if(!(await lstat(this.file)).isFile())throw Error();
      const settings=JSON.parse(await readFile(this.file,'utf8'));
      if(!settings||typeof settings!=='object'||Array.isArray(settings))throw Error();
      return settings;
    }catch(error){
      if((error as NodeJS.ErrnoException).code==='ENOENT')return {};
      throw new AppError(409,'SETTINGS','个人设置不可读，已保留原文件');
    }
  }

  private async validate(path:string){
    if(!isAbsolute(path))throw new AppError(400,'ABSOLUTE_PATH','请选择完整目录');
    const root=await canonicalPath(path),p=this.paths;
    for(const dir of [p.appRoot,p.configDir,p.stateDir,p.registryDir,p.logDir,p.cacheDir]){
      const other=await canonicalPath(dir);
      if(relativeWithin(other,root)!==null||relativeWithin(root,other)!==null)throw new AppError(409,'RESERVED_PATH','请选择独立于程序和个人设置的目录');
    }
    for(const dir of this.projects()){
      const other=await canonicalPath(dir).catch(()=>dir);
      if(relativeWithin(other,root)!==null)throw new AppError(409,'PROJECT_PATH','请不要选择已有学习项目内部的目录');
    }
    try{
      let parent=root;
      for(;;){
        const info=await stat(parent).catch((error:NodeJS.ErrnoException)=>{
          if(error.code!=='ENOENT')throw error;
          return null;
        });
        if(info){
          if(!info.isDirectory())throw Error();
          await access(parent,constants.W_OK|constants.X_OK);
          break;
        }
        const next=dirname(parent);
        if(next===parent)throw Error();
        parent=next;
      }
    }catch{throw new AppError(409,'NOT_WRITABLE','位置不可用或无写入权限，请选择其他目录');}
    return root;
  }

  async current(){
    const value=(await this.read()).defaultProjectsDir??this.paths.defaultProjectsDir;
    if(value==null)return null;
    if(typeof value!=='string')throw new AppError(409,'SETTINGS','默认项目目录格式无效');
    return this.validate(value);
  }

  setDefaultProjectsDir(path:string|null){
    const operation=this.tail.then(async()=>{
      const settings=await this.read();
      if(path===null)delete settings.defaultProjectsDir;
      else settings.defaultProjectsDir=await this.validate(path);
      await atomicJson(this.file,settings);
    });
    this.tail=operation.catch(()=>{});
    return operation;
  }
}
