import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import {manageLinuxService,serviceConfig} from '../../scripts/linux-service.mjs';
import {projectRoot} from '../../scripts/launcher-utils.mjs';
import {acquireInstance} from '../../scripts/instance.mjs';

const fake=vi.hoisted(()=>({command:vi.fn(),probe:vi.fn(),failWrite:false}));
vi.mock('node:child_process',async original=>({...await original<typeof import('node:child_process')>(),spawnSync:fake.command}));
vi.mock('../../scripts/instance.mjs',async original=>({...await original<typeof import('../../scripts/instance.mjs')>(),probeInstance:fake.probe}));
vi.mock('node:fs/promises',async original=>{
 const files=await original<typeof import('node:fs/promises')>();
 return {...files,writeFile:async(...args:Parameters<typeof files.writeFile>)=>{
  await files.writeFile(...args);
  if(fake.failWrite)throw Error('模拟刷盘失败');
 }};
});

let profileRoot:string;
beforeEach(async()=>{profileRoot=await mkdtemp(join(tmpdir(),'zhiye-unit-'));});
afterEach(async()=>{vi.restoreAllMocks();fake.command.mockReset();fake.probe.mockReset();fake.failWrite=false;await rm(profileRoot,{recursive:true,force:true});});

it('实例记录刷盘失败后清理本次 UUID，下一次能重新获取锁',async()=>{
 fake.failWrite=true;
 await expect(acquireInstance(profileRoot,34301)).rejects.toThrow('刷盘失败');
 fake.failWrite=false;
 const owner=await acquireInstance(profileRoot,34301);await owner.release();
});

function simulate(state:string,pid:number,owned=true){
 const options={port:34301,profileRoot,registry:null,mode:'daemon'};
 const config=serviceConfig(options);
 vi.spyOn(console,'log').mockImplementation(()=>{});
 fake.command.mockImplementation((command:string,args:string[])=>{
  if(args[1]==='stop'){state='inactive';pid=0;}
  if(command==='systemd-run'){state='active';pid=200;}
  const stdout=state==='inactive'?'LoadState=not-found':`Id=${config.name}\nDescription=${owned?'知页学习工作台':'other'}\nTransient=yes\nLoadState=loaded\nActiveState=${state}\nMainPID=${pid}`;
  return {status:0,stdout};
 });
 fake.probe.mockImplementation(async()=>pid?'ready':'absent');
 return {options,config};
}

it.runIf(process.platform==='linux')('旧单元重启循环仍可查日志、状态并停止；新单元不循环重启',async()=>{
 const {options,config}=simulate('activating',0);
 fake.probe.mockResolvedValue('conflict');
 for(const mode of ['status','logs','stop'])await manageLinuxService({...options,mode});
 expect(fake.command).toHaveBeenCalledWith('journalctl',expect.arrayContaining([`--unit=${config.name}`]),expect.anything());
 expect(fake.command).toHaveBeenCalledWith('systemctl',['--user','stop',config.name],expect.anything());
 expect(config.start.args).not.toContain('--property=Restart=on-failure');
});

it.runIf(process.platform==='linux')('不停止身份未知的同名单元',async()=>{
 const {options}=simulate('activating',0,false);
 await expect(manageLinuxService({...options,mode:'stop'})).rejects.toThrow(/归属/);
 expect(fake.command.mock.calls.some(([,args])=>args.includes('stop'))).toBe(false);
});

it.runIf(process.platform==='linux')('重启先正常退出旧实例，确认端口释放，用新目录和参数重建临时单元',async()=>{
 const {options,config}=simulate('active',100);
 await manageLinuxService({...options,mode:'restart',legacyRoot:'new-source'});
 const changes=fake.command.mock.calls.filter(([cmd,args])=>cmd==='systemd-run'||args[1]!=='show');
 expect(changes.map(([cmd,args])=>[cmd,args[1]])).toEqual([['systemctl','stop'],['systemd-run','--quiet']]);
 expect(changes[1][1]).toContain(`--property=WorkingDirectory=${projectRoot}`);
 expect(changes[1][1]).toContain(join(projectRoot,'new-source'));
 expect(fake.probe.mock.calls.some(([registry,,pid])=>registry===config.registry&&!pid)).toBe(true);
});
