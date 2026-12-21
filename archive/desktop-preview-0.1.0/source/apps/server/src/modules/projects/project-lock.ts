import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rmdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { AppError } from '../../core/errors';

type FileId={dev:bigint;ino:bigint};
async function matches(path:string,created:FileId){
  const current=await lstat(path,{bigint:true}).catch(()=>null);
  return current?.dev===created.dev&&current.ino===created.ino;
}

export async function acquireProjectLock(root:string){
  const lock=join(root,'.zhiye-lock');
  const owner=join(lock,'owner.json');
  const identity=JSON.stringify({pid:process.pid,instanceId:randomUUID()});
  try{await mkdir(lock,{mode:0o700});}
  catch(error){
    if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
    throw new AppError(409,'PROJECT_LOCKED','项目已打开或锁状态不明，请正常退出其他服务后检查 .zhiye-lock');
  }
  const directory=await lstat(lock,{bigint:true});
  if(!directory.isDirectory())throw new AppError(409,'PROJECT_LOCKED','项目锁目录发生变化');
  let created:FileId|undefined;
  async function cleanup(){
    if(!await matches(lock,directory))return;
    if(created){
      if(!await matches(owner,created))return;
      await unlink(owner);
    }
    if(await matches(lock,directory))await rmdir(lock);
  }
  try{
    const handle=await open(owner,'wx',0o600);
    try{
      created=await handle.stat({bigint:true});
      await handle.writeFile(identity);
      await handle.sync();
    }finally{await handle.close();}
    if(!await matches(lock,directory)||!await matches(owner,created))throw new AppError(409,'PROJECT_LOCKED','项目锁已被替换');
  }catch(error){await cleanup().catch(()=>{});throw error;}
  return async()=>{
    if(await readFile(owner,'utf8').catch(()=>null)===identity)await cleanup();
  };
}
