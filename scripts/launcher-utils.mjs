import {existsSync,realpathSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';

export const projectRoot=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
export const supportsNode=version=>/^24\.(\d+)\.\d+$/.test(version)&&Number(version.split('.')[1])>=11;
export function assertNode(){if(!supportsNode(process.versions.node))throw Error(`当前 Node.js ${process.versions.node} 不适用。请安装 Node.js 24 系列（24.11 或更高的 24.x），然后重新打开启动脚本。下载：https://nodejs.org/en/download`);}
export function parseLaunchOptions(args){
 const options={port:3210,project:null,registry:null,openBrowser:true,mode:'foreground'};let action=null;
 for(let i=0;i<args.length;i++){
  const flag=args[i];if(flag==='--no-open'){options.openBrowser=false;continue;}
  if(['--daemon','--foreground','--stop','--status','--logs','--restart'].includes(flag)){if(action&&action!==flag)throw Error('只能指定一个启动或管理动作');action=flag;options.mode=flag.slice(2);continue;}
  if(!['--port','--project','--registry'].includes(flag))throw Error(`无法识别参数：${flag}`);
  const value=args[++i];if(!value||value.startsWith('--'))throw Error(`${flag} 后面需要填写值`);
  if(flag==='--port'){if(!/^\d+$/.test(value)||Number(value)<1||Number(value)>65535)throw Error('端口必须是 1–65535 的整数');options.port=Number(value);}
  else options[flag.slice(2)]=value;
 }
 return options;
}
export function browserInvocation(url,platform=process.platform){
 const parsed=new URL(url);
 if(parsed.protocol!=='http:'||!['127.0.0.1','localhost'].includes(parsed.hostname)||parsed.username||parsed.password)throw Error('浏览器入口必须是本机网页地址');
 if(platform==='win32')return {command:'powershell.exe',args:['-NoLogo','-NoProfile','-NonInteractive','-Command','Start-Process -FilePath $env:ZHIYE_BROWSER_URL'],env:{ZHIYE_BROWSER_URL:url}};
 return {command:platform==='darwin'?'open':'xdg-open',args:[url],env:{}};
}
export function openBrowser(url){
 const invocation=browserInvocation(url),child=spawn(invocation.command,invocation.args,{stdio:'ignore',detached:true,windowsHide:true,env:{...process.env,...invocation.env}});
 const fallback=()=>console.warn(`浏览器未能自动打开，请手动访问：${url}`);
 child.once('error',fallback);child.once('exit',code=>{if(code)fallback();});child.unref();
}
export function npmCliCandidates(execPath,platform=process.platform,npmExecPath=process.env.npm_execpath){
 const api=platform==='win32'?path.win32:path.posix,bin=api.dirname(execPath);
 return [...new Set([npmExecPath,api.join(bin,'node_modules','npm','bin','npm-cli.js'),api.resolve(bin,'..','lib','node_modules','npm','bin','npm-cli.js')].filter(candidate=>candidate&&api.basename(candidate).toLowerCase()==='npm-cli.js'))];
}
export function findNpmCli(){
 const choices=npmCliCandidates(process.execPath);
 const preferred=choices.find(existsSync);if(preferred)return preferred;
 for(const directory of (process.env.PATH??'').split(path.delimiter)){
  if(!directory)continue;
  choices.push(path.join(directory,'node_modules','npm','bin','npm-cli.js'));
  const wrapper=path.join(directory,process.platform==='win32'?'npm.cmd':'npm');
  try{if(existsSync(wrapper)){const resolved=realpathSync(wrapper);if(path.basename(resolved)==='npm-cli.js')choices.push(resolved);}}catch{}
 }
 const cli=choices.find(existsSync);if(!cli)throw Error('找不到 npm。请使用包含 npm 的官方 Node.js 24 安装包，安装后重新打开此窗口。');return cli;
}
export function installCommands(node,npm,root,platform=process.platform){
 const api=platform==='win32'?path.win32:path.posix;
 return [{command:node,args:[npm,'ci','--no-bin-links','--include=dev','--include=optional']},{command:node,args:[api.join(root,'node_modules','vite','bin','vite.js'),'build','--config',api.join(root,'apps','web','vite.config.ts')]}];
}
export function runCommand(command){
 const env={...process.env},pathKey=Object.keys(env).find(key=>key.toLowerCase()==='path')??'PATH';
 env[pathKey]=path.dirname(process.execPath)+path.delimiter+(env[pathKey]??'');
 const result=spawnSync(command.command,command.args,{cwd:projectRoot,stdio:'inherit',env});
 if(result.error)throw result.error;if(result.status!==0)throw Error(`执行失败（退出码 ${result.status??result.signal}），请查看上方信息后重试。`);
}
export async function checkDependencies(){
 if(!existsSync(path.join(projectRoot,'node_modules','tsx')))throw Error('尚未安装程序依赖');
 try{
  const {DatabaseSync}=await import('node:sqlite'),db=new DatabaseSync(':memory:');try{db.exec('CREATE TABLE runtime_check(id INTEGER)');}finally{db.close();}
  const sharp=(await import('sharp')).default;await sharp({create:{width:1,height:1,channels:3,background:'white'}}).png().toBuffer();
  const {transformSync}=await import('esbuild');transformSync('const value: number = 1',{loader:'ts'});
 }catch(error){throw Error(`本机依赖检查失败：${error.message}\n请在这台电脑重新安装依赖；Windows 请双击 install-windows.cmd。`);}
}
export async function serviceRunning(url){
 let response;try{response=await fetch(url+'/api/health',{signal:AbortSignal.timeout(1500)});}catch(error){if(error.cause?.code==='ECONNREFUSED')return false;throw Error(`无法检查本机端口：${error.message}`);}
 const health=await response.json().catch(()=>null);if(!response.ok||health?.app!=='zhiye'||health.ok!==true)throw Error(`端口已被其他程序占用，请使用 --port 指定其他端口：${url}`);return true;
}
