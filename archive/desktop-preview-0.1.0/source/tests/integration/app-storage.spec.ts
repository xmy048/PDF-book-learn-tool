import {it,expect,afterEach,beforeEach,vi} from 'vitest';
import {join} from 'node:path';
import {cp,mkdir,readdir,readFile,symlink,writeFile,rename,realpath} from 'node:fs/promises';
import {isolatedRoot} from '../isolation';
import {createApp} from '../../apps/server/src/app';
import * as transfer from '../../apps/server/src/modules/transfer/service';
import {CacheCatalog} from '../../apps/server/src/modules/app-storage/cache';

let env:Awaited<ReturnType<typeof isolatedRoot>>;
beforeEach(async()=>{env=await isolatedRoot()});
afterEach(async()=>env.cleanup());

it('空书架可查看存储和设置建议目录，清理拒绝路径参数',async()=>{
 const app=await createApp({registryRoot:env.registry});
 try{
  const headers={'x-zhiye-session':(await app.inject('/api/session')).json().token};
  const get=async()=> (await app.inject('/api/app-storage')).json();
  const report=await get();
  expect(report.bytes).toBe(0);expect(report.items).toEqual([]);
  expect(report.registryFile).toBe(join(env.registry,'projects.json'));
  const url='/api/app-storage/cleanup';
  expect((await app.inject({method:'POST',url,payload:{}})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url,headers,payload:{previewId:report.previewId,categories:[],path:env.root}})).statusCode).toBe(400);
  const book=join(env.root,'教材'),folder=join(env.root,'学习 笔记');await mkdir(folder);
  const added=await app.inject({method:'POST',url:'/api/projects',headers,payload:{name:'课程',rootPath:book}});
  expect(added.statusCode).toBe(200);
  const settings=(defaultProjectsDir:string|null)=>app.inject({method:'PUT',url:'/api/app-storage/settings',headers,payload:{defaultProjectsDir}});
  await writeFile(join(report.configDir,'settings.json'),JSON.stringify({theme:'light'}));
  for(const reserved of [report.appRoot,env.registry,book,report.cacheDir])expect((await settings(reserved)).statusCode).toBe(409);
  expect((await settings(folder)).statusCode).toBe(200);
  expect((await get()).defaultProjectsDir).toBe(await realpath(folder));
  expect(JSON.parse(await readFile(join(report.configDir,'settings.json'),'utf8')).theme).toBe('light');
  expect((await app.inject('/api/projects')).json()[0].rootPath).toBe(await realpath(book));
  expect((await settings(null)).statusCode).toBe(200);
  expect((await get()).defaultProjectsDir).toBeNull();
  await writeFile(join(report.configDir,'settings.json'),'{');
  expect((await settings(folder)).statusCode).toBe(409);
  expect(await readFile(join(report.configDir,'settings.json'),'utf8')).toBe('{');
 }finally{await app.close()}
});

it('预览后根目录被联接点替换，不能误删学习项目',async()=>{
 const root=join(env.root,'cache'),book=join(env.root,'项目');await mkdir(root);await mkdir(book);
 for(const dir of [root,book])await writeFile(join(dir,'known.bin'),'123');
 const cache=new CacheCatalog(root,()=>[book],[{category:'demo',name:'known.bin',busy:()=>false}]);
 const scan=await cache.scan();expect(scan.bytes).toBe(3);
 await rename(root,root+'-old');await symlink(book,root,'junction');
 const result=await cache.cleanup(scan.previewId,['demo']);
 expect(result.removedBytes).toBe(0);expect(result.skipped).toHaveLength(1);
 expect(await readFile(join(book,'known.bin'),'utf8')).toBe('123');
});

it('仅清理本次预览中可重建的已知文件，跳过占用、替换与未知项，预览不可重放',async()=>{
 const root=env.root;let busy=false;
 const names=['taken','known','replaced','unknown'];
 for(const n of names)await writeFile(join(root,n),'123');
 const cache=new CacheCatalog(root,()=>[],names.slice(0,3).map(name=>({name,category:'demo',busy:()=>name==='taken'&&busy})));
 const scan=await cache.scan();expect(scan.bytes).toBe(9);busy=true;
 await rename(join(root,'replaced'),join(root,'orig'));await writeFile(join(root,'replaced'),'abc');
 const result=await cache.cleanup(scan.previewId,['demo']);
 expect(result.removedBytes).toBe(3);expect(result.skipped.reduce((n,s)=>n+s.count,0)).toBe(2);
 for(const n of ['taken','unknown','replaced'])expect(await readFile(join(root,n),'utf8')).toHaveLength(3);
 await expect(cache.cleanup(scan.previewId,['demo'])).rejects.toMatchObject({statusCode:409});
});

it('只允许当前默认目录下的直接子目录作为建议路径，手动位置可自选',async()=>{
 const app=await createApp({registryRoot:env.registry});
 try{
  const headers={'x-zhiye-session':(await app.inject('/api/session')).json().token};
  const base=join(env.root,'默认'),outside=join(env.root,'外部');
  await mkdir(base);await mkdir(outside);
  const change=(defaultProjectsDir:string)=>app.inject({method:'PUT',url:'/api/app-storage/settings',headers,payload:{defaultProjectsDir}});
  const create=(name:string,rootPath:string,suggested=true)=>app.inject({method:'POST',url:'/api/projects',headers,payload:{name,rootPath,suggested}});
  expect((await change(base)).statusCode).toBe(200);
  await symlink(outside,join(base,'课程'),'junction');
  expect((await create('课程',join(base,'课程'))).statusCode).toBe(409);
  expect(await readdir(outside)).toEqual([]);
  expect((await create('../外部',outside)).statusCode).toBe(409);
  expect((await create('正常 项目',join(base,'正常 项目'))).statusCode).toBe(200);
  expect((await change(join(env.root,'新默认'))).statusCode).toBe(200);
  expect((await create('旧建议',join(base,'旧建议'))).statusCode).toBe(409);
  await expect(readdir(join(base,'旧建议'))).rejects.toMatchObject({code:'ENOENT'});
  expect((await create('自选',outside,false)).statusCode).toBe(200);
 }finally{await app.close()}
});

it.skipIf(process.platform==='win32')('已打开的同 ID 项目被副本替换，接口拒绝读取且定时任务跳过备份',async()=>{
 const backup=vi.spyOn(transfer,'maybeAutoBackup').mockResolvedValue(undefined);
 const warning=vi.spyOn(console,'error').mockImplementation(()=>{});
 vi.useFakeTimers({toFake:['setInterval','clearInterval']});
 try{
  const app=await createApp({registryRoot:env.registry});
  try{
   const headers={'x-zhiye-session':(await app.inject('/api/session')).json().token};
   const rootPath=join(env.root,'原址'),moved=join(env.root,'移走');
   const {projectId}= (await app.inject({method:'POST',url:'/api/projects',headers,payload:{name:'合成',rootPath}})).json();
   const url='/api/projects/'+projectId+'/documents';
   expect((await app.inject(url)).statusCode).toBe(200);
   await vi.advanceTimersByTimeAsync(60000);
   await vi.waitFor(()=>expect(backup).toHaveBeenCalledTimes(2));
   await rename(rootPath,moved);await cp(moved,rootPath,{recursive:true});
   expect((await app.inject(url)).statusCode).toBe(409);
   await vi.advanceTimersByTimeAsync(60000);
   await vi.waitFor(()=>expect(warning).toHaveBeenCalledWith(expect.stringContaining('跳过自动备份')));
   expect(backup).toHaveBeenCalledTimes(2);
  }finally{await app.close()}
 }finally{vi.useRealTimers();vi.restoreAllMocks()}
});
