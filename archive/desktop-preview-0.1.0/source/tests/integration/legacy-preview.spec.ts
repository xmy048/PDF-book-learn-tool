import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createApp } from '../../apps/server/src/app';
import { ProjectRegistry } from '../../apps/server/src/modules/projects/registry';

let root:string,sourceRoot:string,source:string,app:Awaited<ReturnType<typeof createApp>>,token:string;
function project(name:string){return {name,rootPath:join(sourceRoot,'data',name),projectId:randomUUID(),lastOpenedAt:new Date().toISOString()};}
beforeEach(async()=>{
  root=await mkdtemp(join(tmpdir(),'zhiye-preview-'));
  sourceRoot=join(root,'旧版 知页');source=join(sourceRoot,'app-state','projects.json');
  await mkdir(join(sourceRoot,'app-state'),{recursive:true});
  app=await createApp({registryRoot:join(root,'state')});token=(await app.inject('/api/session')).json().token;
});
afterEach(async()=>{vi.restoreAllMocks();await app.close();await rm(root,{recursive:true,force:true});});
const post=(payload:object,url='/api/legacy-projects/preview')=>app.inject({method:'POST',url,payload,headers:{'x-zhiye-session':token}});
async function tree(){
  const entries=await readdir(root,{recursive:true,withFileTypes:true});
  return Promise.all(entries.map(async entry=>{
    const path=join(entry.parentPath,entry.name);return [path,entry.isFile()?await readFile(path,'base64'):null];
  }));
}
it('只读预览中文旧目录，所有分类均不打开项目',async()=>{
  const ready=project('教材'),offline=project('未连接'),invalid=project('缺库');
  await mkdir(ready.rootPath,{recursive:true});await mkdir(invalid.rootPath);
  await writeFile(join(ready.rootPath,'project.json'),JSON.stringify({...ready,formatVersion:1}));
  await writeFile(join(ready.rootPath,'library.sqlite'),'preview must not parse sqlite');
  const existing=(await post({name:'已有',rootPath:join(root,'已有')},'/api/projects')).json();
  const conflict={...project('冲突'),projectId:existing.projectId};
  await writeFile(source,JSON.stringify([ready,offline,existing,conflict,invalid]));
  const before=await tree();const openSpy=vi.spyOn(ProjectRegistry.prototype,'open');
  const response=await post({sourceRoot});expect(response.statusCode).toBe(200);
  expect(response.json().items.map((item:{status:string})=>item.status)).toEqual(['ready','offline','duplicate','conflict','invalid']);
  expect(response.json().keepOldRoot).toBe(true);expect(openSpy).not.toHaveBeenCalled();expect(await tree()).toEqual(before);
});
it.each([true,false])('同批同 ID 在线和离线位置全部冲突，在线优先：%s',async onlineFirst=>{
  const ready=project('在线'),missing={...ready,rootPath:join(root,'离线')};
  await mkdir(ready.rootPath,{recursive:true});
  await writeFile(join(ready.rootPath,'project.json'),JSON.stringify({...ready,formatVersion:1}));
  await writeFile(join(ready.rootPath,'library.sqlite'),'preview');
  await writeFile(source,JSON.stringify(onlineFirst?[ready,missing]:[missing,ready]));
  const response=await post({sourceRoot});
  expect(response.json().items.map((item:{status:string})=>item.status)).toEqual(['conflict','conflict']);
});
it('批内同 ID 异址及嵌套不可替换选择',async()=>{
  const first=project('A'),second=project('B');
  await writeFile(source,JSON.stringify([first,{...project('C'),projectId:first.projectId},second,{...project('D'),rootPath:join(second.rootPath,'D')}]));
  const response=await post({sourceRoot});expect(response.statusCode).toBe(200);
  expect(response.json().items.map((item:{status:string})=>item.status)).toEqual(Array(4).fill('conflict'));
  expect(new Set(response.json().items.map((item:{entryId:string})=>item.entryId)).size).toBe(4);
});
it('写会话校验、空清单、损坏清单和自身清单',async()=>{
  await writeFile(source,'[]');
  expect((await app.inject({method:'POST',url:'/api/legacy-projects/preview',payload:{sourceRoot}})).statusCode).toBe(403);
  expect((await post({sourceRoot})).json().items).toEqual([]);
  await writeFile(source,'{');expect((await post({sourceRoot})).statusCode).toBe(400);
  await writeFile(source,'[]');await app.close();app=await createApp({registryRoot:join(sourceRoot,'app-state')});
  token=(await app.inject('/api/session')).json().token;
  expect((await post({sourceRoot})).statusCode).toBe(409);
});
