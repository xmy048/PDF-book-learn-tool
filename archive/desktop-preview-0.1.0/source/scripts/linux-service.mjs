import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {projectRoot,serverArgs} from './launcher-utils.mjs';
import {canonicalRegistry,probeInstance,conflictMessage} from './instance.mjs';
import {runtimePaths} from './app-paths.mjs';

export function serviceConfig(options,root=projectRoot,node=process.execPath){
 const registry=canonicalRegistry(runtimePaths(options,root,false).registryDir);
 const environment=['XDG_CONFIG_HOME','XDG_DATA_HOME','XDG_CACHE_HOME'].map(key=>`--setenv=${key}=${process.env[key]??''}`);
 const hash=createHash('sha256').update(registry).digest('hex').slice(0,12);
 const name=`zhiye-${hash}-${options.port}.service`;
 return {name,registry,start:{command:'systemd-run',args:['--user','--quiet','--collect',`--unit=${name}`,'--expand-environment=no',`--property=Description=知页学习工作台`,
  `--property=WorkingDirectory=${root}`,'--property=Restart=no','--property=TimeoutStopSec=infinity',
  ...environment,node,'--import','tsx',join(root,'apps','server','src','main.ts'),...serverArgs(options,root)]}};
}
export function managementCommand(options,action,root=projectRoot){
 if(!['stop','status','logs','restart'].includes(action))throw Error('不支持的后台管理动作');
 const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";
 const args=serverArgs(options,root).map((value,index)=>index%2&&index!==1?quote(value):value);
 return `bash ${quote(join(root,'start.sh'))} ${args.join(' ')} --${action}`;
}
function execute(command,args,{inherit=false,allowFailure=false}={}){
 const result=spawnSync(command,args,{encoding:'utf8',stdio:inherit?'inherit':'pipe'});
 if(result.error)throw Error(`无法使用 Linux 用户服务：${result.error.message}。可用 --foreground 前台启动。`);
 if(!allowFailure&&result.status!==0)throw Error((result.stderr??'').trim()||`${command} 执行失败。`);
 return result;
}
function manager(){
 if(process.platform!=='linux')throw Error('后台服务模式当前适用于 Linux；此系统请使用默认前台启动方式。');
 execute('systemctl',['--user','show','--property=SystemState']);
}
export function unitStatus(name){
 const result=execute('systemctl',['--user','show',name,'--property=Id','--property=Transient','--property=Description','--property=LoadState','--property=ActiveState','--property=MainPID'],{allowFailure:true});
 const data=Object.fromEntries((result.stdout??'').trim().split('\n').filter(line=>line.includes('=')).map(line=>{const index=line.indexOf('=');return [line.slice(0,index),line.slice(index+1)];}));
 if(data.LoadState==='not-found')return {active:false,state:'inactive',pid:0,owned:false,loaded:false};
 if(result.status!==0)throw Error(result.stderr?.trim()||'无法读取后台服务状态');
 const owned=data.Id===name&&data.Transient==='yes'&&data.Description==='知页学习工作台';
 return {owned,loaded:true,active:['active','activating','reloading'].includes(data.ActiveState),state:data.ActiveState,pid:Number(data.MainPID)||0};
}
export async function manageLinuxService(options){
 manager();const config=serviceConfig(options),url=`http://127.0.0.1:${options.port}`;
 const status=unitStatus(config.name);
 if(options.mode==='logs'){execute('journalctl',['--user',`--unit=${config.name}`,'--no-pager','--lines=50'],{inherit:true});return;}
 if(options.mode==='status'){
  console.log(`知页后台：${status.state}${status.pid?`（PID ${status.pid}）`:''}\n服务：${config.name}`);
  if(status.active&&status.owned&&status.pid&&await probeInstance(config.registry,options.port,status.pid)==='ready')console.log(`网页服务正常：${url}`);
  else console.log(`网页服务未就绪或无法确认归属。查看日志：${managementCommand(options,'logs')}`);
  return;
 }
 if(status.loaded&&!status.owned)throw Error(conflictMessage);
 const stopping=options.mode==='stop'||options.mode==='restart';
 if(options.mode==='stop'&&!status.loaded){console.log('知页后台当前未运行。');return;}
 if(status.pid&&await probeInstance(config.registry,options.port,status.pid)!=='ready')throw Error(conflictMessage);
 if(stopping&&status.loaded){
  console.log('正在正常停止知页，等待保存、备份和项目锁清理完成…');
  execute('systemctl',['--user','stop',config.name],{inherit:true});
  if(options.mode==='stop'){console.log('知页后台已停止。');return;}
  const until=Date.now()+5000;
  while(unitStatus(config.name).loaded){
   if(Date.now()>=until)throw Error('旧服务尚未卸载，请稍后重试。');
   await delay(100);
  }
 }
 if(!status.active||options.mode==='restart'){
  if(await probeInstance(config.registry,options.port)!=='absent')throw Error(conflictMessage);
  execute(config.start.command,config.start.args);
 }else if(!status.pid)throw Error(conflictMessage);
 const deadline=Date.now()+60000;
 while(Date.now()<deadline){
  const current=unitStatus(config.name);
  const result=await probeInstance(config.registry,options.port,current.pid);
  if(!current.active)throw Error(`后台启动失败，请查看日志：${managementCommand(options,'logs')}`);
  if(result==='conflict'||!current.owned)throw Error(conflictMessage);
  if(result==='ready'){console.log(`知页已在后台运行：${url}\n现在可以关闭终端，服务会继续运行。\n查看状态：${managementCommand(options,'status')}\n正常停止：${managementCommand(options,'stop')}`);return;}
  await delay(250);
 }
 throw Error(`后台启动超时，请运行以下命令查看原因：\n${managementCommand(options,'logs')}`);
}
