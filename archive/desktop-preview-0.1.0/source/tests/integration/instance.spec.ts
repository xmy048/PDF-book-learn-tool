import {afterEach,beforeEach,expect,it} from 'vitest';
import {mkdtemp,rm,rename,mkdir,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {acquireInstance,probeInstance} from '../../scripts/instance.mjs';
import {projectRoot} from '../../scripts/launcher-utils.mjs';

let root:string,registry:string;
beforeEach(async()=>{root=await mkdtemp(join(tmpdir(),'zhiye-instance-'));registry=join(root,'state');});
afterEach(async()=>rm(root,{recursive:true,force:true}));

it('旧服务同样返回 ok 时禁止发出项目路径，只有本地记录和实际服务匹配才可复用',async()=>{
 const requests:string[]=[];let instanceId:string|undefined;
 const server=createServer((request,response)=>{requests.push(request.url!);response.end(JSON.stringify({app:'zhiye',ok:true,instanceId}));});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();if(!address||typeof address==='string')throw Error();
 const port=address.port;
 try{
  expect(await probeInstance(registry,port)).toBe('conflict');
  await expect(promisify(execFile)(process.execPath,[join(projectRoot,'scripts/start.mjs'),'--no-open','--profile-root',root,'--port',String(port),'--project',join(root,'project')],{cwd:root,timeout:5000})).rejects.toThrow(/原浏览器/);
  expect(requests.filter(url=>url!=='/api/health')).toHaveLength(0);
  const owner=await acquireInstance(registry,port);
  expect(await probeInstance(registry,port)).toBe('conflict');
  instanceId=owner.id;
  expect(await probeInstance(registry,port)).toBe('ready');
  const reused=await promisify(execFile)(process.execPath,[join(projectRoot,'scripts/start.mjs'),'--no-open','--profile-root',root,'--port',String(port),'--legacy-root',join(root,'new-source')],{cwd:root,timeout:5000});
  expect(reused.stderr).toMatch(/首次启动.*正常退出.*重新启动/);
  expect(await probeInstance(join(root,'other'),port)).toBe('conflict');
  await owner.release();expect(await probeInstance(registry,port)).toBe('conflict');
 }finally{server.close();server.closeAllConnections();}
});

it('同一清单不同端口同时启动只有一个拥有者，重复释放不能解除后继锁',async()=>{
 const results=await Promise.allSettled([acquireInstance(registry,34100),acquireInstance(registry,34101)]);
 expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
 const owner=results.find(result=>result.status==='fulfilled')!.value;
 await owner.release();const next=await acquireInstance(registry,34102);await owner.release();
 await expect(acquireInstance(registry,34103)).rejects.toThrow();await next.release();
});

it('锁被替换后旧拥有者不能释放新锁，记录不完整时拒绝接管',async()=>{
 const owner=await acquireInstance(registry,34100);
 await rename(registry,join(root,'previous'));const next=await acquireInstance(registry,34101);
 await owner.release();await expect(acquireInstance(registry,34102)).rejects.toThrow();await next.release();
 const lock=join(registry,'.zhiye-instance');await mkdir(lock);await writeFile(join(lock,'invalid.json'),'{}');
 await expect(acquireInstance(registry,34100)).rejects.toThrow();
});

it('持锁进程退出后可原子回收，竞争回收不能双写',async()=>{
 const child=spawn(process.execPath,['--input-type=module','-e',"import {acquireInstance} from './scripts/instance.mjs'; await acquireInstance(process.argv[1],34102);" ,registry],{cwd:projectRoot});
 expect((await once(child,'exit'))[0]).toBe(0);
 const results=await Promise.allSettled(Array.from({length:5},(_,index)=>acquireInstance(registry,34103+index)));
 expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
 await results.find(result=>result.status==='fulfilled')!.value.release();
});

it('真实服务在不同 cwd 启停并释放清单锁',async()=>{
 const profile=join(root,'isolated profile'),server=createServer();
 server.listen(0,'127.0.0.1');await once(server,'listening');const address=server.address();
 if(!address||typeof address==='string')throw Error();const port=address.port;
 await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 const child=spawn(process.execPath,['--import',import.meta.resolve('tsx'),join(projectRoot,'apps/server/src/main.ts'),'--profile-root',profile,'--port',String(port)],{cwd:root,stdio:['ignore','ignore','pipe','ipc']});
 let output='';child.stderr?.setEncoding('utf8').on('data',text=>output+=text);
 const exited=once(child,'exit');
 try{
  for(let tries=0;tries<60;tries++){
   if(await probeInstance(join(profile,'state'),port)==='ready')break;
   if(child.exitCode!==null)throw Error(output);
   await delay(100);
  }
  expect(await probeInstance(join(profile,'state'),port)).toBe('ready');
  const health=await(await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  expect(health).toMatchObject({app:'zhiye',ok:true,instanceId:expect.any(String)});
  expect(JSON.stringify(health)).not.toContain(profile);
 }finally{
  if(child.connected)child.send({type:'zhiye:shutdown'});
  await exited;
 }
 expect(await probeInstance(join(profile,'state'),port)).toBe('absent');
});
