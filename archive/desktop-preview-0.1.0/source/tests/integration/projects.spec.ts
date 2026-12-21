import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, realpath, rename, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../apps/server/src/app';
describe('独立项目与本机接口', () => {
  let root: string; let app: Awaited<ReturnType<typeof createApp>>;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'zhiye-')); app = await createApp({ registryRoot: join(root,'registry') }); });
  afterEach(async () => { await app.close(); await rm(root,{recursive:true,force:true}); });
  async function post(url:string, payload:Record<string,unknown>) { const {token}= (await app.inject('/api/session')).json(); return app.inject({method:'POST',url,headers:{'x-zhiye-session':token},payload}); }
  it('不同自定义目录各自保存数据库，重开身份不变', async () => {
    const a=(await post('/api/projects',{name:'驱动',rootPath:join(root,'中文 空格','A')})).json();
    const b=(await post('/api/projects',{name:'网络',rootPath:join(root,'B')})).json();
    expect(a.projectId).toBeTruthy(); expect(a.projectId).not.toBe(b.projectId);
    expect(a.rootPath).toBe(join(await realpath(root),'中文 空格','A'));
    expect(JSON.parse(await readFile(join(a.rootPath,'project.json'),'utf8')).projectId).toBe(a.projectId);
    const reopen=(await post('/api/projects/open',{rootPath:a.rootPath})).json(); expect(reopen.projectId).toBe(a.projectId);
    expect((await app.inject(`/api/projects/${a.projectId}/documents`)).json()).toEqual([]);
  });
  it('拒绝嵌套和符号链接别名，不覆盖非空目录', async () => {
    const path=join(root,'A'); await post('/api/projects',{name:'A',rootPath:path});
    expect((await post('/api/projects',{name:'nested',rootPath:join(path,'nested')})).statusCode).toBe(409);
    await symlink(path,join(root,'alias'),'junction');
    expect((await post('/api/projects',{name:'alias',rootPath:join(root,'alias')})).statusCode).toBe(409);
    await mkdir(join(root,'nonempty')); await mkdir(join(root,'nonempty','keep'));
    expect((await post('/api/projects',{name:'bad',rootPath:join(root,'nonempty')})).statusCode).toBe(409);
  });
  it('将 .. 开头的普通目录识别为项目子目录', async () => {
    const path=join(root,'A');
    expect((await post('/api/projects',{name:'A',rootPath:path})).statusCode).toBe(200);
    const response=await post('/api/projects',{name:'nested',rootPath:join(path,'..资料')});
    expect(response.statusCode).toBe(409);
    expect(response.json().code).toBe('OVERLAPPING_PROJECT');
  });
  it('拒绝外站写请求和无效 session；只移除注册不删除项目', async () => {
    expect((await app.inject({method:'POST',url:'/api/projects',payload:{name:'bad',rootPath:join(root,'bad')}})).statusCode).toBe(403);
    const token=(await app.inject('/api/session')).json().token;
    expect((await app.inject({method:'POST',url:'/api/projects',headers:{origin:'https://evil.example','x-zhiye-session':token},payload:{name:'bad',rootPath:join(root,'bad')}})).statusCode).toBe(403);
    const a=(await post('/api/projects',{name:'A',rootPath:join(root,'A')})).json();
    await app.inject({method:'DELETE',url:`/api/projects/${a.projectId}/registration`,headers:{'x-zhiye-session':token}});
    expect(JSON.parse(await readFile(join(root,'A','project.json'),'utf8')).projectId).toBe(a.projectId);
  });
  it('关闭后移动项目目录仍能打开',async()=>{
    const a=(await post('/api/projects',{name:'A',rootPath:join(root,'A')})).json();
    await app.close(); await rename(join(root,'A'),join(root,'moved'));
    app=await createApp({registryRoot:join(root,'registry')});
    const duplicate=await post('/api/projects/open',{rootPath:join(root,'moved')});
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().details.projectId).toBe(a.projectId);
    const moved=(await post(`/api/projects/${a.projectId}/relocate`,{rootPath:join(root,'moved')})).json();
    expect(moved).toMatchObject({projectId:a.projectId,rootPath:await realpath(join(root,'moved'))});
    expect(JSON.parse(await readFile(join(moved.rootPath,'project.json'),'utf8')).name).toBe('A');
  });
  it('其他本机端口的网页不能写入，同项目拒绝第二个服务并发打开',async()=>{
    const {token}=(await app.inject('/api/session')).json();
    expect((await app.inject({method:'POST',url:'/api/projects',headers:{origin:'http://127.0.0.1:9999','x-zhiye-session':token},payload:{name:'bad',rootPath:join(root,'bad')}})).statusCode).toBe(403);
    const a=(await post('/api/projects',{name:'A',rootPath:join(root,'A')})).json();
    const second=await createApp({registryRoot:join(root,'registry2')});
    try{const other=(await second.inject('/api/session')).json().token;expect((await second.inject({method:'POST',url:'/api/projects/open',headers:{'x-zhiye-session':other},payload:{rootPath:a.rootPath}})).statusCode).toBe(409);}finally{await second.close();}
  });
});
