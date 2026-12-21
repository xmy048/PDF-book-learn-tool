import {homedir} from 'node:os';
import {dirname,isAbsolute,join,parse,sep} from 'node:path';
import {readdir,realpath,stat} from 'node:fs/promises';
import type {FolderListing} from '../../../../packages/shared/src/app-storage';
import {AppError} from './errors';

async function places(){
  const home=homedir();
  const candidates=process.platform==='win32'
    ?Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ',letter=>({name:letter+':',path:letter+':\\'}))
    :[{name:'移动设备',path:'/media'},{name:'挂载目录',path:'/mnt'},{name:'文件系统',path:'/'}];
  const available=await Promise.all(candidates.map(async item=>(await stat(item.path).catch(()=>null))?.isDirectory()?item:null));
  return [{name:'主目录',path:home},...available.filter(item=>item!==null)];
}

export async function listFolders(requested=homedir()):Promise<FolderListing>{
  if(!isAbsolute(requested)||requested.includes('\0')||process.platform==='win32'&&!/^[A-Za-z]:[\\/]/.test(requested)){
    throw new AppError(400,'INVALID_FOLDER','请选择本机文件夹');
  }
  try{
    const path=await realpath(requested);
    const entries=await readdir(path,{withFileTypes:true});
    const folders=entries.filter(entry=>entry.isDirectory()).map(entry=>({name:entry.name,path:join(path,entry.name)}));
    const order=new Intl.Collator('zh-CN',{numeric:true});
    folders.sort((a,b)=>order.compare(a.name,b.name));
    return {path,parent:parse(path).root===path?null:dirname(path),separator:sep,empty:entries.length===0,folders,places:await places()};
  }catch(error){
    const code=(error as NodeJS.ErrnoException).code;
    throw new AppError(409,'FOLDER_UNAVAILABLE',code==='EACCES'||code==='EPERM'?'没有权限查看此文件夹，请选择其他位置。':'文件夹不存在或设备已断开，请选择其他位置。');
  }
}
