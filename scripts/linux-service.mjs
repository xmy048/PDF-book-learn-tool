import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {projectRoot,serviceRunning} from './launcher-utils.mjs';

export function serviceConfig(options,root=projectRoot,node=process.execPath){
 const registry=resolve(root,options.registry??'app-state');
 const hash=createHash('sha256').update(root+'\0'+registry).digest('hex').slice(0,12);
 const name=`zhiye-${hash}-${options.port}.service`;
 return {name,registry,start:{command:'systemd-run',args:['--user','--quiet','--collect',`--unit=${name}`,'--expand-environment=no',`--property=Description=知页学习工作台`,
  `--property=WorkingDirectory=${root}`,'--property=Restart=on-failure','--property=RestartSec=3s','--property=TimeoutStopSec=infinity',
  node,'--import','tsx',join(root,'apps','server','src','main.ts'),'--port',String(options.port),'--registry',registry]}};
}
export function managementCommand(options,action,root=projectRoot){
 if(!['stop','status','logs','restart'].includes(action))throw Error('不支持的后台管理动作');
 const quote=value=>"'"+value.replaceAll("'","'\\''")+"'";
 return `bash ${quote(join(root,'start.sh'))} --port ${options.port}${options.registry?' --registry '+quote(resolve(root,options.registry)):''} --${action}`;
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
 const result=execute('systemctl',['--user','show',name,'--property=LoadState','--property=ActiveState','--property=MainPID'],{allowFailure:true});
 const data=Object.fromEntries((result.stdout??'').trim().split('\n').filter(line=>line.includes('=')).map(line=>{const index=line.indexOf('=');return [line.slice(0,index),line.slice(index+1)];}));
 if(data.LoadState==='not-found')return {active:false,state:'inactive',pid:0};
 if(result.status!==0)throw Error(result.stderr?.trim()||'无法读取后台服务状态');
 return {active:['active','activating','reloading'].includes(data.ActiveState),state:data.ActiveState,pid:Number(data.MainPID)||0};
}
export async function manageLinuxService(options){
 manager();const config=serviceConfig(options),url=`http://127.0.0.1:${options.port}`;
 if(options.mode==='logs'){execute('journalctl',['--user',`--unit=${config.name}`,'--no-pager','--lines=50'],{inherit:true});return;}
 const status=unitStatus(config.name);
 if(options.mode==='status'){
  console.log(`知页后台：${status.active?'运行中':'未运行'}${status.pid?`（PID ${status.pid}）`:''}\n服务：${config.name}\n网页：${url}`);
  if(status.active)console.log(await serviceRunning(url)?'网页服务正常':'网页服务正在启动，请稍后重试');
  return;
 }
 if(options.mode==='stop'){
  if(status.state==='inactive'){console.log('知页后台当前未运行。');return;}
  console.log('正在正常停止知页，等待保存、备份和项目锁清理完成…');
  execute('systemctl',['--user','stop',config.name],{inherit:true});console.log('知页后台已停止。');return;
 }
 if(status.active&&options.mode==='restart'){
  console.log('正在正常重启知页后台…');execute('systemctl',['--user','restart',config.name],{inherit:true});
 }else if(!status.active){
  if(await serviceRunning(url))throw Error('该端口的知页仍在前台运行。请先在原启动终端按 Ctrl+C 正常停止，再运行 bash start.sh 切换到后台。');
  execute(config.start.command,config.start.args);
 }
 const deadline=Date.now()+60000;
 while(Date.now()<deadline){
  if(await serviceRunning(url)){console.log(`知页已在后台运行：${url}\n现在可以关闭终端，服务会继续运行。\n查看状态：${managementCommand(options,'status')}\n正常停止：${managementCommand(options,'stop')}`);return;}
  await delay(250);
 }
 throw Error(`后台启动超时，请运行以下命令查看原因：\n${managementCommand(options,'logs')}`);
}
