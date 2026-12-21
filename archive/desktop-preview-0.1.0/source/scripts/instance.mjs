import {randomUUID} from 'node:crypto';
import {realpathSync} from 'node:fs';
import {mkdir,lstat,readdir,readFile,rmdir,unlink,writeFile} from 'node:fs/promises';
import {basename,dirname,join,resolve} from 'node:path';

export const conflictMessage='无法确认知页实例归属，或端口已被占用。请先在原浏览器保存笔记和 PDF，关闭旧页面并正常退出旧版知页。';

export function canonicalRegistry(directory){
 let parent=resolve(directory);
 const suffix=[];
 for(;;){
  try{return join(realpathSync.native(parent),...suffix);}
  catch(error){
   if(error.code!=='ENOENT'||parent===dirname(parent))throw error;
   suffix.unshift(basename(parent));parent=dirname(parent);
  }
 }
}

function alive(pid){
 try{process.kill(pid,0);return true;}
 catch(error){if(error.code==='ESRCH')return false;throw Error(conflictMessage);}
}

function verifyPrivate(info){
 if(process.platform!=='win32'&&(info.uid!==process.getuid()||(info.mode&0o077)!==0))throw Error(conflictMessage);
}

async function record(lock){
 let info;
 try{info=await lstat(lock);}catch(error){if(error.code==='ENOENT')return null;throw error;}
 if(!info.isDirectory())throw Error(conflictMessage);
 verifyPrivate(info);
 const entries=await readdir(lock);
 if(entries.length!==1||!/^[a-f0-9-]{36}\.json$/.test(entries[0]))throw Error(conflictMessage);
 const path=join(lock,entries[0]),file=await lstat(path);
 if(!file.isFile()||file.size>512)throw Error(conflictMessage);
 verifyPrivate(file);
 const {id,pid,port}=JSON.parse(await readFile(path,'utf8'));
 if(`${id}.json`!==entries[0]||!Number.isInteger(pid)||pid<1||pid>2147483647||!Number.isInteger(port)||port<1||port>65535)throw Error(conflictMessage);
 return {id,pid,port};
}

async function removeOwner(lock,owner){
 const current=await record(lock);
 if(!current||current.id!==owner.id||current.pid!==owner.pid||current.port!==owner.port)return false;
 await unlink(join(lock,owner.id+'.json'));
 await rmdir(lock);
 return true;
}

export async function acquireInstance(registryDir,port){
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('无效端口');
 await mkdir(registryDir,{recursive:true,mode:0o700});
 const lock=join(canonicalRegistry(registryDir),'.zhiye-instance');
 const owner={id:randomUUID(),pid:process.pid,port};
 try{await mkdir(lock,{mode:0o700});}catch(error){
  if(error.code!=='EEXIST')throw error;
  const current=await record(lock).catch(()=>null);
  if(!current||alive(current.pid)||!await removeOwner(lock,current))throw Error(conflictMessage);
  await mkdir(lock,{mode:0o700});
 }
 const path=join(lock,owner.id+'.json');
 const created=await lstat(lock);
 try{await writeFile(path,JSON.stringify(owner),{mode:0o600,flag:'wx',flush:true});}
 catch(error){
  const current=await lstat(lock).catch(()=>null);
  if(error.code!=='EEXIST'&&current?.isDirectory()&&current.dev===created.dev&&current.ino===created.ino){
   await unlink(path).catch(()=>{});
   await rmdir(lock).catch(()=>{});
  }
  throw error;
 }
 let releasing;
 return {id:owner.id,release(){return releasing??=removeOwner(lock,owner).then(()=>{});}};
}

export async function probeInstance(registryDir,port,expectedPid){
 try{
  const lock=join(canonicalRegistry(registryDir),'.zhiye-instance');
  const owner=await record(lock),live=owner&&alive(owner.pid);
  if(live&&(owner.port!==port||expectedPid!==undefined&&owner.pid!==expectedPid))return 'conflict';
  let response;
  try{response=await fetch(`http://127.0.0.1:${port}/api/health`,{signal:AbortSignal.timeout(1500),redirect:'error',headers:{connection:'close'}});}
  catch(error){if(error.cause?.code==='ECONNREFUSED')return live?'starting':'absent';return 'conflict';}
  if(!live||!response.ok){await response.body?.cancel();return 'conflict';}
  const health=await response.json();
  if(health?.app!=='zhiye'||health.ok!==true||health.instanceId!==owner.id)return 'conflict';
  const latest=await record(lock);
  return latest?.id===owner.id&&latest.pid===owner.pid&&latest.port===port&&alive(owner.pid)?'ready':'conflict';
 }catch{return 'conflict';}
}
