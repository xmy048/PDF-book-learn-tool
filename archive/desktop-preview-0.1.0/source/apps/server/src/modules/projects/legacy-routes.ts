import type { FastifyInstance } from 'fastify';
import { realpath } from 'node:fs/promises';
import { z } from 'zod';
import type { LegacyStatus } from '../../../../../packages/shared/src/legacy-projects';
import { AppError } from '../../core/errors';
import { relativeWithin } from '../../core/platform-paths';
import type { ProjectRegistry } from './registry';
import { inspectProject, samePath } from './project-inspection';
import { previewLegacy, previews, readSource } from './legacy-preview';

export async function legacyRoutes(app:FastifyInstance,registry:ProjectRegistry,legacyRoot?:string){
  const timer=setInterval(()=>previews(registry),60000);
  let deferred=false;
  timer.unref();
  app.addHook('onClose',async()=>{clearInterval(timer);previews(registry).clear();});
  app.post('/api/legacy-projects/preview',async request=>{
    const {sourceRoot}=z.strictObject({sourceRoot:z.string().min(1).optional()}).parse(request.body);
    const root=sourceRoot??legacyRoot;
    if(!root)throw new AppError(400,'SOURCE_REQUIRED','请选择旧版程序目录');
    return previewLegacy(root,registry);
  });
  app.post('/api/legacy-projects/apply',async request=>{
    const body=z.strictObject({previewId:z.string().min(1),entryIds:z.array(z.string().min(1)).min(1)}).parse(request.body);
    return registry.applyLegacy(body.previewId,body.entryIds);
  });
  app.post('/api/legacy-projects/undo',async request=>{
    const {migrationId}=z.strictObject({migrationId:z.string().min(1)}).parse(request.body);
    await registry.undoLegacy(migrationId);
    return {ok:true};
  });
  app.post('/api/legacy-projects/defer',async request=>{
    z.strictObject({}).parse(request.body);
    deferred=true;
    return {ok:true};
  });
  app.get('/api/legacy-projects/status',async():Promise<LegacyStatus>=>{
    const {history,latest}=registry.journal;
    const roots=new Set(history.map(record=>record.sourceRoot));
    let suggest=false;
    if(legacyRoot){
      const root=await realpath(legacyRoot).catch(()=>legacyRoot);
      if(!deferred&&![...roots].some(path=>samePath(path,root))){
        suggest=await readSource(legacyRoot,registry).then(source=>source.entries.length>0,()=>false);
      }
      roots.add(root);
    }
    const offlineIds:string[]=[];
    let keepOldRoot=false;
    for(const project of registry.projects){
      const current=await inspectProject(project.rootPath,project.projectId).catch(()=>null);
      if(!current)offlineIds.push(project.projectId);
      if([...roots].some(root=>relativeWithin(root,current?.root??project.rootPath)!==null))keepOldRoot=true;
    }
    return {suggest,lastMigrationId:latest?.migrationId??null,keepOldRoot,offlineIds};
  });
}
