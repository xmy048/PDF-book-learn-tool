import {legacyRoutes} from './modules/projects/legacy-routes';
import {resolveAppPaths,type AppPaths} from '../../../scripts/app-paths.mjs';
import {projectRoot} from '../../../scripts/launcher-utils.mjs';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {appStorageRoutes} from './modules/app-storage/service';
import Fastify from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ProjectRegistry } from './modules/projects/registry';
import { AppError } from './core/errors';
import { listFolders } from './core/directory-browser';
import { pickDirectory } from './core/directory-picker';
import multipart from '@fastify/multipart';
import {documentRoutes} from './modules/documents/service';
import {pdfAnnotationRoutes} from './modules/pdf-annotations/service';
import {noteRoutes} from './modules/notes/service';
import {assetRoutes} from './modules/assets/service';
import {searchRoutes} from './modules/search/service';
import {knowledgeRoutes} from './modules/knowledge/service';
import {transferRoutes} from './modules/transfer/service';
import {maybeAutoBackup} from './modules/transfer/service';
import {recoverPendingPdfPublishes,withProjectWriteLock} from './modules/pdf-annotations/service';
export async function createApp(options:{registryRoot:string;paths?:AppPaths;instanceId?:string;legacyRoot?:string;warnings?:string[]}){
  const paths=options.paths??resolveAppPaths({root:projectRoot,profileRoot:join(options.registryRoot,'profile'),
    registry:options.registryRoot,home:options.registryRoot,documents:null,layout:'source',env:{},
    platform:process.platform==='win32'?'win32':'linux'});
  if(!options.paths)await mkdir(paths.configDir,{recursive:true,mode:0o700});
  const app=Fastify({logger:false,bodyLimit:16*1024*1024});
  const token=randomBytes(32).toString('hex');const registry=new ProjectRegistry(options.registryRoot,paths);await registry.init();
  await app.register(multipart,{limits:{fileSize:1024**3,files:1}});
  app.setErrorHandler((error,_request,reply)=>{const e=error as AppError; const status=error instanceof z.ZodError?400:(e.statusCode||500);reply.code(status).send({code:e.code||'ERROR',message:status===500?'操作失败：'+e.message:e.message,details:e.details});});
  const desktopKey=process.env.ZHIYE_DESKTOP_SESSION;
  app.addHook('onRequest',async(req)=>{
    if(desktopKey&&req.headers['x-zhiye-desktop']!==desktopKey)throw new AppError(403,'DESKTOP','请使用知页桌面窗口访问');
    const host=req.headers.host?.split(':')[0];if(host&&!['localhost','127.0.0.1'].includes(host))throw new AppError(403,'HOST','仅允许本机访问');
    if(!['GET','HEAD','OPTIONS'].includes(req.method)){
      if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)throw new AppError(403,'ORIGIN','请求来源无效');
      if(req.headers['x-zhiye-session']!==token)throw new AppError(403,'SESSION','请刷新页面后重试');
    }
  });
  app.get('/api/health',async()=>({ok:true,app:'zhiye',version:'0.1.0',instanceId:options.instanceId}));
  app.get('/api/session',async()=>({token}));
  const settings=appStorageRoutes(app,registry,paths,options.warnings);
  await legacyRoutes(app,registry,options.legacyRoot);
  app.get('/api/projects',async()=>registry.projects);
  app.post('/api/projects',async req=>{
    const d=z.object({name:z.string().min(1).max(100),rootPath:z.string().min(1),suggested:z.boolean().optional(),chosenParent:z.string().min(1).optional()}).parse(req.body);
    return registry.create(d.name,d.rootPath,undefined,d.suggested?()=>settings.current():d.chosenParent?async()=>d.chosenParent!:undefined);
  });
  app.post('/api/projects/open',async req=>{
    const input=z.object({rootPath:z.string(),expectedId:z.string().optional()}).parse(req.body);
    return registry.open(input.rootPath,input.expectedId);
  });
  app.post<{Params:{projectId:string}}>('/api/projects/:projectId/relocate',async req=>{
    const {rootPath}=z.strictObject({rootPath:z.string()}).parse(req.body);
    return registry.relocate(req.params.projectId,rootPath);
  });
  app.post('/api/projects/pick-directory',async req=>{
    const {purpose}=z.strictObject({purpose:z.enum(['legacy','project','default']).optional()}).parse(req.body??{});
    if(process.platform==='linux'&&!process.env.DISPLAY&&!process.env.WAYLAND_DISPLAY)return {path:null,browse:true};
    try{return {path:await pickDirectory(purpose)};}
    catch{return {path:null,browse:true};}
  });
  app.post('/api/projects/folders',async(req,reply)=>{
    const {path}=z.strictObject({path:z.string().min(1).max(4096).optional()}).parse(req.body??{});
    reply.header('Cache-Control','no-store');
    return listFolders(path);
  });
  app.delete<{Params:{projectId:string}}>('/api/projects/:projectId/registration',async req=>registry.remove(req.params.projectId));
  app.get<{Params:{projectId:string}}>('/api/projects/:projectId/documents',async req=>{const c=await registry.get(req.params.projectId);return c.db.prepare('SELECT data FROM documents').all().map(row=>JSON.parse((row as {data:string}).data));});
  await documentRoutes(app,registry);
  await pdfAnnotationRoutes(app,registry,paths.fontRoot);
  await noteRoutes(app,registry);
  await assetRoutes(app,registry);
  await searchRoutes(app,registry);
  await knowledgeRoutes(app,registry);
  await transferRoutes(app,registry);
  const backupRuns=new Map<string,Promise<void>>();
  const scheduleBackup=(c:import('./modules/projects/registry').ProjectContext)=>{if(!backupRuns.has(c.project.projectId)){const run=maybeAutoBackup(c).catch(e=>console.error('项目自动备份失败', e instanceof AppError?e.code:'BACKUP_FAILED')).finally(()=>backupRuns.delete(c.project.projectId));backupRuns.set(c.project.projectId,run);}};
  registry.onOpened=async c=>{await withProjectWriteLock(c.project.projectId,()=>recoverPendingPdfPublishes(c));scheduleBackup(c);};
  registry.onClosing=async c=>{await backupRuns.get(c.project.projectId);};
  const backupTimer=setInterval(()=>{for(const c of registry.contexts.values()){
    void registry.checkedContext(c).then(scheduleBackup).catch(()=>console.error('项目位置发生变化，已跳过自动备份'));
  }},60000);backupTimer.unref();
  app.addHook('onClose',async()=>{clearInterval(backupTimer);await registry.close();});
  return app;
}
