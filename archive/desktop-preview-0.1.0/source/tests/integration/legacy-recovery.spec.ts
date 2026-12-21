import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { mkdir,mkdtemp,readFile,rm,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ProjectRegistry } from '../../apps/server/src/modules/projects/registry';
import { previewLegacy } from '../../apps/server/src/modules/projects/legacy-preview';

const fault=vi.hoisted(()=>({path:'',after:false,code:''}));
vi.mock('node:fs/promises',async original=>{
  const fs=await original<typeof import('node:fs/promises')>();
  return {...fs,rename:async(from:string,to:string)=>{
    if(to!==fault.path)return fs.rename(from,to);
    if(fault.after)await fs.rename(from,to);
    throw Object.assign(new Error(fault.code),{code:fault.code});
  }};
});
let root:string,source:string,registry:ProjectRegistry,prior:string;
const start=async()=>{registry=new ProjectRegistry(join(root,'state'));await registry.init();};
beforeEach(async()=>{
  root=await mkdtemp(join(tmpdir(),'zhiye-recover-'));source=join(root,'source');
  await mkdir(join(source,'app-state'),{recursive:true});await mkdir(join(root,'state'));
  const project={name:'书',projectId:randomUUID(),rootPath:join(root,'missing'),lastOpenedAt:new Date().toISOString()};
  prior=JSON.stringify([{...project,name:'已有',projectId:randomUUID(),rootPath:join(root,'existing')}])+'\n';
  await writeFile(join(root,'state','projects.json'),prior);await writeFile(join(source,'app-state','projects.json'),JSON.stringify([project]));await start();
});
afterEach(async()=>{fault.path='';await registry.close();await rm(root,{recursive:true,force:true});});
async function interrupted(after:boolean,code:string){
  const preview=await previewLegacy(source,registry);Object.assign(fault,{after,code,path:registry.store.path});
  await expect(registry.applyLegacy(preview.previewId,[preview.items[0].entryId])).rejects.toThrow();fault.path='';
}
it.each(['EACCES','ENOSPC'])('替换前中断 %s，原件保持且重启两次',async code=>{
  await interrupted(false,code);await start();await start();expect(await readFile(registry.store.path,'utf8')).toBe(prior);
});
it('替换后中断，重启两次只追加一次并可精确撤销',async()=>{
  await interrupted(true,'EIO');await expect(registry.remove(registry.projects[0].projectId)).rejects.toThrow();
  await start();await start();expect(registry.projects.map(project=>project.name)).toEqual(['已有','书']);
  await registry.undoLegacy(registry.journal.latest!.migrationId);expect(await readFile(registry.store.path,'utf8')).toBe(prior);
});
it('未决清单又被编辑时阻止自动恢复',async()=>{
  await interrupted(true,'EIO');await writeFile(registry.store.path,'[]');await expect(start()).rejects.toMatchObject({code:'RECOVERY_REQUIRED'});
  expect(await readFile(registry.store.path,'utf8')).toBe('[]');
});
it.each([false,true])('撤销时中断，按实际清单完成恢复（已替换：%s）',async after=>{
  const preview=await previewLegacy(source,registry);
  const {migrationId}=await registry.applyLegacy(preview.previewId,[preview.items[0].entryId]);
  Object.assign(fault,{after,code:'EIO',path:registry.store.path});
  await expect(registry.undoLegacy(migrationId)).rejects.toThrow();fault.path='';
  await start();await start();
  if(after)expect(await readFile(registry.store.path,'utf8')).toBe(prior);
  else {expect(registry.projects.length).toBe(2);await registry.undoLegacy(migrationId);}
  expect(registry.journal.latest).toBeUndefined();
});
