import {resolve} from 'node:path';
import {createApp} from './app';
import {assertNode,parseLaunchOptions} from '../../../scripts/launcher-utils.mjs';
import {acquireInstance,conflictMessage} from '../../../scripts/instance.mjs';
import {runtimePaths,preparePaths,registerResources,recordRuntimeEvent} from './core/runtime-paths';

async function main(){
 assertNode();
 const options=parseLaunchOptions(process.argv.slice(2)),paths=runtimePaths(options);
 const {warnings}=await preparePaths(paths);
 const legacyRoot=options.legacyRoot&&!options.registry?resolve(paths.appRoot,options.legacyRoot):undefined;
 const instance=await acquireInstance(paths.registryDir,options.port);
 let app:Awaited<ReturnType<typeof createApp>>|undefined;
 let requestStop!:()=>void;
 const stopped=new Promise<void>(done=>{requestStop=done;});
 process.on('SIGINT',requestStop);process.on('SIGTERM',requestStop);
 process.on('message',message=>{if(message&&typeof message==='object'&&'type' in message&&message.type==='zhiye:shutdown')requestStop();});
 if(process.connected)process.on('disconnect',requestStop);
 try{
  app=await createApp({registryRoot:paths.registryDir,paths,legacyRoot,warnings,instanceId:instance.id});
  await registerResources(app,paths);
  const url=await app.listen({host:'127.0.0.1',port:options.port});
  await recordRuntimeEvent(paths,'started');
  console.log(`知页学习工作台 ${url}`);
  if(process.env.ZHIYE_DESKTOP_SESSION)process.send?.({type:'zhiye:ready'});
  await stopped;
 }catch(error){
  await recordRuntimeEvent(paths,'startup-failed',error);
  throw error;
 }finally{
  try{await app?.close();}
  finally{await instance.release();}
 }
 await recordRuntimeEvent(paths,'stopped');
}

try{await main();}
catch(error){
 const failure=error as NodeJS.ErrnoException;
 console.error('知页启动或停止失败：',failure.code==='EADDRINUSE'?conflictMessage:failure.message);
 process.exitCode=1;
}finally{if(process.connected)process.disconnect?.();}
