import {posix,win32,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {homedir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {access,mkdir,open,stat,unlink} from 'node:fs/promises';
import {constants} from 'node:fs';
import {randomUUID} from 'node:crypto';

export function resolveAppPaths({root,platform,env,home,documents,registry,profileRoot,layout}){
 const windows=platform==='win32',api=windows?win32:posix;
 const absolute=value=>value&&api.isAbsolute(value)&&(!windows||/^(?:[a-z]:[\\/]|\\\\)/i.test(value));
 if(!absolute(root))throw Error('程序目录必须是绝对路径');
 const appRoot=api.resolve(root),source=layout==='source';
 const webRoot=api.join(root,source?'dist/web':'web');
 const pdfjsRoot=api.join(root,source?'node_modules/pdfjs-dist':'resources/pdfjs');
 const fontRoot=api.join(root,source?'assets/fonts':'resources/fonts');
 let configDir,stateDir,cacheDir,logDir;
 if(profileRoot||windows){
  if(!profileRoot&&!absolute(env.LOCALAPPDATA))throw Error('无法定位 LOCALAPPDATA，请检查当前用户的本地应用目录。');
  const base=profileRoot?api.resolve(root,profileRoot):api.join(env.LOCALAPPDATA,'ZhiYe');
  [configDir,stateDir,cacheDir,logDir]=['config','state','cache','logs'].map(name=>api.join(base,name));
 }else{
  if(!absolute(home))throw Error('无法定位当前用户目录');
  const xdg=(value,fallback)=>api.join(absolute(value)?value:api.join(home,fallback),'zhiye');
  configDir=xdg(env.XDG_CONFIG_HOME,'.config');stateDir=xdg(env.XDG_DATA_HOME,'.local/share');
  cacheDir=xdg(env.XDG_CACHE_HOME,'.cache');logDir=api.join(stateDir,'logs');
 }
 const registryDir=registry?api.resolve(appRoot,registry):stateDir;
 const defaultProjectsDir=!profileRoot&&absolute(documents)?api.join(documents,'知页项目'):null;
 return Object.freeze({appRoot,webRoot,pdfjsRoot,fontRoot,configDir,stateDir,registryDir,cacheDir,logDir,defaultProjectsDir});
}

function userDocuments(){
 const [command,...args]=process.platform==='win32'
  ?['powershell.exe','-NoProfile','-NonInteractive','-Command',"[Console]::OutputEncoding=[Text.Encoding]::UTF8; [Environment]::GetFolderPath('MyDocuments')"]
  :['xdg-user-dir','DOCUMENTS'];
 const result=spawnSync(command,args,{encoding:'utf8',timeout:3000,windowsHide:true});
 const value=result.status===0?result.stdout.trim():null;
 return value&&value!==homedir()?value:null;
}

export function runtimePaths(options,root=fileURLToPath(new URL('../',import.meta.url)),discoverDocuments=true){
 const {registry,profileRoot}=options;
 return resolveAppPaths({root,platform:process.platform,home:homedir(),env:process.env,registry,profileRoot,layout:'source',
  documents:profileRoot||!discoverDocuments?null:userDocuments()});
}

async function ensureWritable(directory){
 await mkdir(directory,{recursive:true,mode:0o700});
 const probe=join(directory,`.zhiye-write-${randomUUID()}`);
 const handle=await open(probe,'wx',0o600);
 try{await handle.close();}finally{await unlink(probe);}
}

export async function preparePaths(paths){
 const {webRoot,pdfjsRoot,fontRoot,configDir,stateDir,registryDir,logDir,cacheDir}=paths;
 const files=[join(webRoot,'index.html'),join(pdfjsRoot,'build/pdf.worker.min.mjs'),join(fontRoot,'UMingCN.ttf')];
 const directories=['cmaps','standard_fonts','wasm'].map(name=>join(pdfjsRoot,name));
 for(const path of [...files,...directories]){
  try{
   const info=await stat(path);
   if(files.includes(path)?!info.isFile()||!info.size:!info.isDirectory())throw Error();
   await access(path,constants.R_OK);
  }catch{throw Error(`缺少或无法读取程序资源 ${path}，请修复程序。`);}
 }
 for(const directory of new Set([configDir,stateDir,registryDir])){
  try{await ensureWritable(directory);}catch(error){throw Error(`无法写入目录 ${directory}（${error.code}），请检查位置和权限。`);}
 }
 const warnings=[];
 for(const [label,directory] of [['应用缓存',cacheDir],['应用日志',logDir]]){
  try{await ensureWritable(directory);}catch(error){warnings.push(`${label}目录不可用（${error.code}）`);}
 }
 return {warnings};
}
