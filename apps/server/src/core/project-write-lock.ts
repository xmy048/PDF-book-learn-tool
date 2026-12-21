const locks=new Map<string,Promise<unknown>>();
/** Serialize PDF publication, file opening and backup snapshot creation. */
export async function withProjectWriteLock<T>(projectId:string,fn:()=>Promise<T>):Promise<T>{
 const previous=locks.get(projectId)??Promise.resolve();
 const next=previous.catch(()=>{}).then(fn);locks.set(projectId,next);
 try{return await next;}finally{if(locks.get(projectId)===next)locks.delete(projectId);}
}
