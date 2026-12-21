import {join,sep} from 'node:path';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import type {AppPaths} from '../../../../../scripts/app-paths.mjs';
import type {AppStorageReport} from '../../../../../packages/shared/src/app-storage';
import type {ProjectRegistry} from '../projects/registry';
import {AppError} from '../../core/errors';
import {StorageSettings} from './settings';
import {CacheCatalog} from './cache';

export function appStorageRoutes(app:FastifyInstance,registry:ProjectRegistry,paths:AppPaths,warnings:string[]=[]){
  const projects=()=>registry.projects.map(p=>p.rootPath);
  const settings=new StorageSettings(paths,projects);
  const {appRoot,configDir,logDir,cacheDir,stateDir,registryDir}=paths;
  const cache=new CacheCatalog(cacheDir,()=>[appRoot,configDir,logDir,stateDir,registryDir,...projects()]);
  const defaultPath=async(messages:string[])=>settings.current().catch(error=>{
    messages.push(error instanceof AppError?error.message:'默认项目目录暂不可用');return null;
  });
  app.get('/api/app-storage',async():Promise<AppStorageReport>=>{
    const messages=[...warnings];
    return {appRoot,configDir,logDir,cacheDir,registryFile:join(registryDir,'projects.json'),separator:sep,
      defaultProjectsDir:await defaultPath(messages),warnings:messages,...await cache.scan()};
  });
  app.put('/api/app-storage/settings',async req=>{
    const {defaultProjectsDir}=z.strictObject({defaultProjectsDir:z.string().min(1).nullable()}).parse(req.body);
    await registry.store.exclusive(()=>settings.setDefaultProjectsDir(defaultProjectsDir));
    return {defaultProjectsDir:await defaultPath([])};
  });
  app.post('/api/app-storage/cleanup',async req=>{
    const {previewId,categories}=z.strictObject({previewId:z.uuid(),categories:z.array(z.string())}).parse(req.body);
    return cache.cleanup(previewId,categories);
  });
  return settings;
}
