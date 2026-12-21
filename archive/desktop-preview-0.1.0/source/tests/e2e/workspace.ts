import {test as base,expect} from '@playwright/test';
import {fork,type ChildProcess} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import type {ProjectDTO} from '../../packages/shared/src';

export async function unusedPort(){
 const socket=createServer();
 socket.listen(0,'127.0.0.1');await once(socket,'listening');
 const address=socket.address();socket.close();await once(socket,'close');
 if(!address||typeof address==='string'||address.port===3210)throw Error('无法分配测试端口');
 return address.port;
}

type Workspace={root:string;url:string;legacy:string;book:ProjectDTO;offline:ProjectDTO;restart:()=>Promise<void>};
export const test=base.extend<{workspace:Workspace;legacyHint:boolean}>({
 legacyHint:[false,{option:true}],
 workspace:async({legacyHint},use)=>{
  const root=await mkdtemp(join(tmpdir(),'zhiye-ui-'));
  const legacy=join(root,'旧版 学习软件 '+ '资料'.repeat(12)),port=await unusedPort(),url=`http://127.0.0.1:${port}`;
  let child:ChildProcess|undefined;
  async function stop(){
   if(!child||child.exitCode!==null||child.signalCode)return;
   const closed=once(child,'exit');child.send({type:'zhiye:shutdown'});
   const [code]=await closed;expect(code).toBe(0);
  }
  async function start(profile:string,hint=false){
   const args=['--profile-root',join(root,profile),'--port',String(port)];
   if(hint)args.push('--legacy-root',legacy);
   child=fork('apps/server/src/main.ts',args,{execArgv:['--import','tsx'],silent:true});
   await new Promise<void>((resolve,reject)=>{
    let output='';
    child!.once('error',reject);
    child!.once('exit',code=>reject(Error(`测试服务已退出 (${code})：${output}`)));
    child!.stderr!.on('data',chunk=>{output+=chunk;});
    child!.stdout!.on('data',chunk=>{output+=chunk;if(output.includes(url))resolve();});
   });
  }
  try{
   await start('seed');
   const {token}=await (await fetch(url+'/api/session')).json();
   const created=await fetch(url+'/api/projects',{method:'POST',headers:{'content-type':'application/json','x-zhiye-session':token},body:JSON.stringify({name:'中文教材',rootPath:join(legacy,'原有教材')})});
   expect(created.ok).toBeTruthy();const book=await created.json() as ProjectDTO;
   await stop();
   const offline={...book,name:'移动磁盘',projectId:randomUUID(),rootPath:join(root,'离线 位置')};
   const conflict={...book,name:'重复位置',projectId:randomUUID(),rootPath:join(book.rootPath,'子目录')};
   await mkdir(join(legacy,'app-state'));
   await writeFile(join(legacy,'app-state','projects.json'),JSON.stringify([book,offline,conflict]));
   await start('profile',legacyHint);
   await use({root,url,legacy,book,offline,restart:async()=>{await stop();await start('profile',legacyHint);}});
  }finally{await stop();await rm(root,{recursive:true,force:true});}
 },
 baseURL:async({workspace},use)=>use(workspace.url),
});
export {expect};
