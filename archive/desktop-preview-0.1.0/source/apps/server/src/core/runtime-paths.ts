import {constants,createReadStream} from 'node:fs';
import {open} from 'node:fs/promises';
import {join} from 'node:path';
import type {FastifyInstance} from 'fastify';
import fastifyStatic from '@fastify/static';
import type {AppPaths} from '../../../../scripts/app-paths.mjs';
export {runtimePaths,preparePaths,type AppPaths} from '../../../../scripts/app-paths.mjs';

export async function recordRuntimeEvent(paths:AppPaths,event:'started'|'stopped'|'startup-failed',error?:unknown){
 const reason=(error as NodeJS.ErrnoException|undefined)?.code;
 const code=typeof reason==='string'&&/^[A-Z][A-Z0-9_]{1,40}$/.test(reason)?reason:undefined;
 try{
  const flags=constants.O_WRONLY|constants.O_APPEND|constants.O_CREAT|constants.O_NOFOLLOW|constants.O_NONBLOCK;
  const log=await open(join(paths.logDir,'runtime.jsonl'),flags,0o600);
  try{
   const info=await log.stat();
   if(info.isFile()&&info.nlink===1)await log.writeFile(JSON.stringify({time:new Date().toISOString(),event,code})+'\n');
  }finally{await log.close();}
 }catch{return;}
}

export async function registerResources(app:FastifyInstance,paths:AppPaths){
 await app.register(fastifyStatic,{root:paths.pdfjsRoot,prefix:'/pdfjs/',decorateReply:false});
 await app.register(fastifyStatic,{root:paths.webRoot,prefix:'/',decorateReply:false});
 app.setNotFoundHandler((request,reply)=>request.url.startsWith('/api/')||request.url.startsWith('/pdfjs/')
  ?reply.code(404).send({message:'接口或资源不存在'})
  :reply.type('text/html').send(createReadStream(join(paths.webRoot,'index.html'))));
}
