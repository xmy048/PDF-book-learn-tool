import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { ProjectRegistry } from '../../apps/server/src/modules/projects/registry';
import { resolveAppPaths } from '../../scripts/app-paths.mjs';
import * as database from '../../apps/server/src/core/database';
import type { ProjectDTO } from '../../packages/shared/src';

let root:string, registry:ProjectRegistry, project:ProjectDTO, dbPath:string;
beforeEach(async()=>{
  root=await mkdtemp(join(tmpdir(),'zhiye-safe-'));
  registry=new ProjectRegistry(join(root,'state'));
  await registry.init();
  project=await registry.create('已有',join(root,'项目'));
  dbPath=join(project.rootPath,'library.sqlite');
  await registry.close();
});
afterEach(async()=>{vi.restoreAllMocks();await registry.close();await rm(root,{recursive:true,force:true});});

it('首次重新打开在只读检查后才能使用，同一上下文不重复检查',async()=>{
  const check=vi.spyOn(database,'verifyDatabase');
  await registry.open(project.rootPath);
  await registry.open(project.rootPath);
  await registry.get(project.projectId);
  expect(check).toHaveBeenCalledTimes(1);
});

it('已登记位置换成另一项目时深链接和重新定位均拒绝',async()=>{
  const other=await registry.create('另一项目',join(root,'other'));
  await registry.close();
  await rename(project.rootPath,join(root,'moved'));
  await rename(other.rootPath,project.rootPath);
  await expect(registry.get(project.projectId)).rejects.toMatchObject({statusCode:409});
  await expect(registry.relocate(project.projectId,project.rootPath)).rejects.toMatchObject({statusCode:409});
  expect(registry.contexts.size).toBe(0);
});
it('已打开的库被换掉时，正常关闭不为替换库签发检查标记',async()=>{
  await registry.open(project.rootPath);
  const marker=registry.contexts.get(project.projectId)!.marker;
  await rename(dbPath,join(root,'original.sqlite'));
  const replacement=new DatabaseSync(dbPath);
  replacement.exec("CREATE TABLE meta(key TEXT,value TEXT); INSERT INTO meta VALUES('schemaVersion','1')");
  replacement.close();
  await registry.close();
  expect(JSON.parse(await readFile(marker,'utf8'))).toBeNull();
  await expect(registry.open(project.rootPath)).rejects.toMatchObject({code:'INVALID_DATABASE'});
  expect(existsSync(join(project.rootPath,'.zhiye-lock'))).toBe(false);
});
it('缺库不重建',async()=>{
  await rm(dbPath);
  await expect(registry.open(project.rootPath)).rejects.toThrow();
  expect(existsSync(dbPath)).toBe(false);
});
it.each(['损坏','新版本'])('%s库只读退出',async kind=>{
  if(kind==='损坏')await writeFile(dbPath,'invalid');
  else {const db=new DatabaseSync(dbPath);db.exec("UPDATE meta SET value='2'");db.close();}
  const before=await readFile(dbPath);
  registry.onOpened=vi.fn();
  await expect(registry.open(project.rootPath)).rejects.toThrow();
  expect(registry.onOpened).not.toHaveBeenCalled();
  expect(existsSync(join(project.rootPath,'.zhiye-lock'))).toBe(false);
  expect(await readFile(dbPath)).toEqual(before);
});
it('项目打开回调失败释放本次锁，保持清单',async()=>{
  registry.onOpened=()=>{throw new Error('callback');};
  const before=await readFile(join(root,'state','projects.json'));
  await expect(registry.open(project.rootPath)).rejects.toThrow('callback');
  expect(registry.contexts.has(project.projectId)).toBe(false);
  expect(existsSync(join(project.rootPath,'.zhiye-lock'))).toBe(false);
  expect(await readFile(join(root,'state','projects.json'))).toEqual(before);
});
it('保留路径、联接点与循环链接不允许创建项目',async()=>{
  await symlink(registry.registryRoot,join(root,'alias'),'junction');
  await symlink(join(root,'loop'),join(root,'loop'),'junction');
  for(const path of ['state','alias','loop'])await expect(registry.create('新项目',join(root,path,'new'))).rejects.toThrow();
});
it('程序、配置、状态、日志和缓存与新项目禁止双向嵌套',async()=>{
  const paths=resolveAppPaths({root:join(root,'app'),platform:'linux',home:root,env:{},documents:null,layout:'source'});
  const guarded=new ProjectRegistry(registry.registryRoot,paths);
  await guarded.init();
  for(const path of [paths.appRoot,paths.stateDir,paths.logDir,paths.configDir,paths.cacheDir,root]){
    await expect(guarded.create('项目',path)).rejects.toMatchObject({code:'RESERVED_PATH'});
    await expect(guarded.create('项目',join(path,'app','new'))).rejects.toMatchObject({code:'RESERVED_PATH'});
  }
});
it('移动后显式重新定位并保持数据',async()=>{
  const db=new DatabaseSync(dbPath);db.exec("INSERT INTO documents VALUES('id','sha','{}')");db.close();
  const moved=join(root,'移动');await rename(project.rootPath,moved);
  await expect(registry.open(moved)).rejects.toMatchObject({statusCode:409});
  expect((await registry.relocate(project.projectId,moved)).rootPath).toBe(moved);
  const context=await registry.get(project.projectId);
  expect(context.db.prepare('SELECT id FROM documents').get()?.id).toBe('id');
  await expect(registry.relocate(project.projectId,moved)).rejects.toMatchObject({statusCode:409});
});
it('清单损坏不覆盖，已有清单外部变化也不覆盖',async()=>{
  const target=join(root,'state','projects.json');
  const invalid=JSON.stringify([project,project]);
  await writeFile(target,invalid);
  await expect(new ProjectRegistry(registry.registryRoot).init()).rejects.toThrow();
  await expect(registry.remove(project.projectId)).rejects.toThrow();
  expect(await readFile(target,'utf8')).toBe(invalid);
});

it.skipIf(process.platform==='win32')('同 ID 副本替换已打开目录后拒绝重开和访问，保留副本的锁',async()=>{
  const copy=join(root,'副本');
  await cp(project.rootPath,copy,{recursive:true});
  await registry.open(project.rootPath);
  await rename(project.rootPath,join(root,'原件'));
  await rename(copy,project.rootPath);
  await cp(join(root,'原件','.zhiye-lock'),join(project.rootPath,'.zhiye-lock'),{recursive:true});
  const owner=join(project.rootPath,'.zhiye-lock','owner.json');
  const contents=await readFile(owner,'utf8'),db=await readFile(dbPath);
  await expect(registry.open(project.rootPath)).rejects.toMatchObject({code:'PROJECT_CHANGED'});
  await expect(registry.get(project.projectId)).rejects.toMatchObject({code:'PROJECT_CHANGED'});
  await registry.close();
  expect(await readFile(owner,'utf8')).toBe(contents);
  expect(await readFile(dbPath)).toEqual(db);
});

it.skipIf(process.platform==='win32')('新建项目也拒绝复用已被替换的数据库',async()=>{
  const fresh=await registry.create('新项目',join(root,'新项目'));
  const file=join(fresh.rootPath,'library.sqlite');
  await rename(file,file+'.old');await cp(dbPath,file);
  await expect(registry.get(fresh.projectId)).rejects.toMatchObject({code:'PROJECT_CHANGED'});
});
