import {spawn} from 'node:child_process';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {assertNode,parseLaunchOptions,projectRoot,openBrowser,checkDependencies,serverArgs} from './launcher-utils.mjs';
import {runtimePaths} from './app-paths.mjs';
import {probeInstance,conflictMessage} from './instance.mjs';
import {manageLinuxService} from './linux-service.mjs';

async function main(){
 process.chdir(projectRoot);assertNode();
 const options=parseLaunchOptions(process.argv.slice(2)),url=`http://127.0.0.1:${options.port}`;
 const {registryDir}=runtimePaths(options,projectRoot,false);
 async function probe(){
  const state=await probeInstance(registryDir,options.port);
  if(state==='conflict')throw Error(conflictMessage);
  return state;
 }
 async function ensureReady(){if(await probe()!=='ready')throw Error(conflictMessage);}
 async function entryUrl(){
  if(!options.project)return url;
  await ensureReady();
  const session=await(await fetch(url+'/api/session',{redirect:'error'})).json();
  await ensureReady();
  const response=await fetch(url+'/api/projects/open',{method:'POST',redirect:'error',headers:{'content-type':'application/json','x-zhiye-session':session.token},body:JSON.stringify({rootPath:resolve(options.project)})});
  const project=await response.json();if(!response.ok)throw Error(project.message);return url+'/?project='+encodeURIComponent(project.projectId);
 }
 async function show(){const target=await entryUrl();await ensureReady();console.log(`浏览器入口：${target}`);if(options.openBrowser)openBrowser(target);}
 if(['stop','status','logs'].includes(options.mode)){await manageLinuxService(options);return;}
 let state=await probe();
 const deadline=Date.now()+60000;
 while(state==='starting'&&Date.now()<deadline){await delay(250);state=await probe();}
 if(state==='starting')throw Error(conflictMessage);
 if(state==='ready'&&options.mode!=='restart'&&options.legacyRoot&&!options.registry){
  console.warn('--legacy-root 仅在首次启动时生效，本次复用未应用新参数。请先保存笔记和 PDF，正常退出后带上该参数重新启动。');
 }
 if(options.mode==='foreground'&&state==='ready'){console.log(`知页已经运行：${url}`);await show();return;}
 try{await checkDependencies();}catch(error){throw Error(error.message+'\n首次使用请先执行 install-windows.cmd，或按 README 安装依赖。');}
 if(options.mode==='daemon'||options.mode==='restart'){await manageLinuxService(options);await show();return;}
 console.log('正在启动知页，请保留这个终端；按 Ctrl+C 可正常停止。');
 const args=['--import','tsx',join(projectRoot,'apps','server','src','main.ts'),...serverArgs(options)];
 const child=spawn(process.execPath,args,{cwd:projectRoot,stdio:['inherit','inherit','inherit','ipc']});
 let spawnError=null,closing=false,forced=false;
 const closed=new Promise(resolveClose=>{child.once('error',error=>{spawnError=error;resolveClose(1);});child.once('exit',(code,signal)=>resolveClose(forced?1:(code??1)));});
 const stop=()=>{
  if(closing)return;closing=true;
  console.log('正在等待保存、备份和项目锁清理完成… 再次按 Ctrl+C 会强制停止。');
  const fallback=()=>{if(child.exitCode===null&&!child.killed)child.kill('SIGTERM');};
  if(child.connected)child.send({type:'zhiye:shutdown'},error=>{if(error)fallback();});else fallback();
 };
 const interrupt=()=>{if(!closing){stop();return;}forced=true;console.error('已请求强制停止，未完成的操作可能需要下次启动恢复。');child.kill('SIGKILL');};
 process.on('SIGINT',interrupt);process.on('SIGTERM',interrupt);
 const parentMessage=message=>{if(message?.type==='zhiye:shutdown')stop();};
 if(process.connected)process.on('message',parentMessage);
 try{
  const deadline=Date.now()+60000;let started=false;
  while(Date.now()<deadline&&!closing){
   if(spawnError||child.exitCode!==null||child.signalCode!==null)throw Error('后台启动失败，请查看上方错误。'+(spawnError?.message??''));
   if(await probe()==='ready'){started=true;break;}
   await delay(250);
  }
  if(!started&&!closing)throw Error('后台启动超时，请检查上方日志和端口占用。');
  if(started&&!closing)await show();
  process.exitCode=await closed;
 }catch(error){stop();await closed;throw error;}
 finally{process.removeListener('SIGINT',interrupt);process.removeListener('SIGTERM',interrupt);process.removeListener('message',parentMessage);if(process.connected)process.disconnect();}
}
main().catch(error=>{console.error('\n启动失败：'+error.message);process.exitCode=1;});
