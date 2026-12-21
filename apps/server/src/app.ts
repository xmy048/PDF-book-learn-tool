import Fastify from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { ProjectRegistry } from './modules/projects/registry';
import { AppError } from './core/errors';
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
export async function createApp(options:{registryRoot:string}){
  const app=Fastify({logger:false,bodyLimit:16*1024*1024});
  const token=randomBytes(32).toString('hex');const registry=new ProjectRegistry(options.registryRoot);await registry.init();
  await app.register(multipart,{limits:{fileSize:1024**3,files:1}});
  app.setErrorHandler((error,_request,reply)=>{const e=error as AppError; const status=error instanceof z.ZodError?400:(e.statusCode||500);reply.code(status).send({code:e.code||'ERROR',message:status===500?'操作失败：'+e.message:e.message,details:e.details});});
  app.addHook('onRequest',async(req)=>{
    const host=req.headers.host?.split(':')[0];if(host&&!['localhost','127.0.0.1'].includes(host))throw new AppError(403,'HOST','仅允许本机访问');
    if(!['GET','HEAD','OPTIONS'].includes(req.method)){
      if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)throw new AppError(403,'ORIGIN','请求来源无效');
      if(req.headers['x-zhiye-session']!==token)throw new AppError(403,'SESSION','请刷新页面后重试');
    }
  });
  app.get('/api/health',async()=>({ok:true,app:'zhiye',version:'0.1.0'}));
  app.get('/api/session',async()=>({token}));
  app.get('/api/projects',async()=>registry.projects);
  app.post('/api/projects',async req=>{const d=z.object({name:z.string().min(1).max(100),rootPath:z.string().min(1)}).parse(req.body);return registry.create(d.name,d.rootPath);});
  app.post('/api/projects/open',async req=>registry.open(z.object({rootPath:z.string()}).parse(req.body).rootPath));
  app.post('/api/projects/pick-directory',async()=>{try{return {path:await pickDirectory()};}catch{return {path:null,message:'可直接输入文件夹的完整路径'};}});
  app.delete<{Params:{projectId:string}}>('/api/projects/:projectId/registration',async req=>registry.remove(req.params.projectId));
  app.get<{Params:{projectId:string}}>('/api/projects/:projectId/documents',async req=>{const c=await registry.get(req.params.projectId);return c.db.prepare('SELECT data FROM documents').all().map(row=>JSON.parse((row as {data:string}).data));});
  await documentRoutes(app,registry);
  await pdfAnnotationRoutes(app,registry);
  await noteRoutes(app,registry);
  await assetRoutes(app,registry);
  await searchRoutes(app,registry);
  await knowledgeRoutes(app,registry);
  await transferRoutes(app,registry);
  const backupRuns=new Map<string,Promise<void>>();
  const scheduleBackup=(c:import('./modules/projects/registry').ProjectContext)=>{if(!backupRuns.has(c.project.projectId)){const run=maybeAutoBackup(c).catch(e=>console.error('项目自动备份失败：',c.project.name,String(e))).finally(()=>backupRuns.delete(c.project.projectId));backupRuns.set(c.project.projectId,run);}};
  registry.onOpened=async c=>{await withProjectWriteLock(c.project.projectId,()=>recoverPendingPdfPublishes(c));scheduleBackup(c);};
  registry.onClosing=async c=>{await backupRuns.get(c.project.projectId);};
  const backupTimer=setInterval(()=>{for(const c of registry.contexts.values())scheduleBackup(c);},60000);backupTimer.unref();
  app.addHook('onClose',async()=>{clearInterval(backupTimer);await registry.close();});
  return app;
}
