import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir,mkdtemp,readFile,rm,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../../apps/server/src/app';
import { ProjectRegistry } from '../../apps/server/src/modules/projects/registry';
import type { ProjectDTO } from '../../packages/shared/src';
import type { LegacyPreview } from '../../packages/shared/src/legacy-projects';

let root:string,registryRoot:string,legacyRoot:string,source:string,token:string,app:Awaited<ReturnType<typeof createApp>>;
let first:ProjectDTO,offline:ProjectDTO;
async function start(){
  app=await createApp({registryRoot,legacyRoot});token=(await app.inject('/api/session')).json().token;
}
beforeEach(async()=>{
  root=await mkdtemp(join(tmpdir(),'zhiye-apply-'));registryRoot=join(root,'state');legacyRoot=join(root,'旧版本');
  const registry=new ProjectRegistry(join(legacyRoot,'app-state'));await registry.init();
  first=await registry.create('教材',join(legacyRoot,'资料'));await registry.close();
  offline={...first,projectId:randomUUID(),rootPath:join(root,'offline')};source=registry.store.path;
  await writeFile(source,JSON.stringify([first,offline,{...first,projectId:randomUUID(),rootPath:join(first.rootPath,'嵌套')}]));
  await start();
});
afterEach(async()=>{vi.restoreAllMocks();await app.close();await rm(root,{recursive:true,force:true});});
const post=(operation:string,payload:object={})=>app.inject({method:'POST',url:'/api/legacy-projects/'+operation,payload,headers:{'x-zhiye-session':token}});
const status=async()=>(await app.inject('/api/legacy-projects/status')).json();
async function choice(){
  const {previewId,items,expiresAt}=(await post('preview')).json() as LegacyPreview;
  return {payload:{previewId,entryIds:[items[1].entryId,items[0].entryId]},expiresAt};
}
it('接入保留顺序、原清单和项目位置，重启可撤销到原缺失状态',async()=>{
  const original=await readFile(source);
  expect((await status()).suggest).toBe(true);
  expect((await post('defer')).statusCode).toBe(200);expect((await status()).suggest).toBe(false);
  await app.close();await start();expect((await status()).suggest).toBe(true);
  const {payload}=await choice();const result=await post('apply',payload);
  expect(result.json()).toMatchObject({added:2,offline:1,skipped:1,conflicts:1});
  expect((await app.inject('/api/projects')).json()).toEqual([first,offline]);
  expect((await post('apply',payload)).statusCode).toBe(409);
  await app.close();await start();
  const {migrationId}=result.json();
  expect(await status()).toEqual({lastMigrationId:migrationId,suggest:false,offlineIds:[offline.projectId],keepOldRoot:true});
  expect((await post('undo',{migrationId})).statusCode).toBe(200);
  expect(existsSync(join(registryRoot,'projects.json'))).toBe(false);
  expect(await readFile(source)).toEqual(original);expect(existsSync(offline.rootPath)).toBe(false);
});
it.each(['到期','新窗口注册','来源改变','项目改变','离线恢复','跨实例'])('%s后旧预览失效',async kind=>{
  const {payload,expiresAt}=await choice();
  if(kind==='到期')vi.spyOn(Date,'now').mockReturnValue(expiresAt);
  if(kind==='新窗口注册')await app.inject({method:'POST',url:'/api/projects',payload:{name:'新项目',rootPath:join(root,'new')},headers:{'x-zhiye-session':token}});
  if(kind==='来源改变')await writeFile(source,'[]');
  if(kind==='项目改变')await writeFile(join(first.rootPath,'project.json'),'{}');
  if(kind==='离线恢复')await mkdir(offline.rootPath);
  if(kind==='跨实例'){await app.close();await start();}
  const stale=await post('apply',payload);expect(stale.statusCode).toBe(409);expect(stale.json().code).toBe('PREVIEW_STALE');
});
it('拒绝伪造选择和被占用的旧服务',async()=>{
  const {payload}=await choice();
  for(const invalid of [{...payload,rootPath:root},{...payload,entryIds:[randomUUID()]},{...payload,entryIds:[...payload.entryIds,...payload.entryIds]}]){
    expect((await post('apply',invalid)).statusCode).toBe(400);
  }
  await mkdir(join(legacyRoot,'app-state','.zhiye-instance'));
  expect((await post('apply',payload)).statusCode).toBe(409);
});
it('移除过的项目不自动加回，后续变化不允许撤销',async()=>{
  const {migrationId}=(await post('apply',(await choice()).payload)).json();
  await app.inject({method:'DELETE',url:`/api/projects/${first.projectId}/registration`,headers:{'x-zhiye-session':token}});
  expect((await post('undo',{migrationId})).statusCode).toBe(409);
  await app.close();await start();
  expect((await status()).suggest).toBe(false);expect((await app.inject('/api/projects')).json()).toEqual([offline]);
});
