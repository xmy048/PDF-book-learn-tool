/** Tracks the entire image operation, including the editor's attribute update. */
export function createPendingImages(){
 const tasks=new Set<Promise<unknown>>();
 return {
  get size(){return tasks.size;},
  run<T>(action:()=>Promise<T>):Promise<T>{
   const task=Promise.resolve().then(action);tasks.add(task);
   void task.finally(()=>tasks.delete(task)).catch(()=>{});return task;
  },
  async flush(){
   while(tasks.size){const results=await Promise.allSettled([...tasks]);const failed=results.find(result=>result.status==='rejected');if(failed?.status==='rejected')throw failed.reason;}
  }
 };
}
