import {it,expect} from 'vitest';
import {resolveAppPaths,type PathInput} from '../../scripts/app-paths.mjs';
import {parseLaunchOptions,serverArgs} from '../../scripts/launcher-utils.mjs';
import {serviceConfig,managementCommand} from '../../scripts/linux-service.mjs';

const input:PathInput={root:'/opt/知页',platform:'linux',home:'/home/test',env:{},documents:null,layout:'source'};

it('忽略相对 XDG 值，不猜测文档目录',()=>{
 const paths=resolveAppPaths({...input,env:{XDG_DATA_HOME:'relative',XDG_CACHE_HOME:'../cache',XDG_CONFIG_HOME:'/etc/test'}});
 expect(paths).toMatchObject({registryDir:'/home/test/.local/share/zhiye',stateDir:'/home/test/.local/share/zhiye',configDir:'/etc/test/zhiye',cacheDir:'/home/test/.cache/zhiye',logDir:'/home/test/.local/share/zhiye/logs',defaultProjectsDir:null});
 expect(Object.isFrozen(paths)).toBe(true);
});

it('Windows 中文含空格路径、发行布局、系统文档位置',()=>{
 const paths=resolveAppPaths({...input,platform:'win32',root:'D:\\知 页',home:'D:\\测试',layout:'release',env:{LOCALAPPDATA:'E:\\本地 资料'},documents:'F:\\我的文档'});
 expect(paths).toMatchObject({webRoot:'D:\\知 页\\web',pdfjsRoot:'D:\\知 页\\resources\\pdfjs',fontRoot:'D:\\知 页\\resources\\fonts',stateDir:'E:\\本地 资料\\ZhiYe\\state',logDir:'E:\\本地 资料\\ZhiYe\\logs',defaultProjectsDir:'F:\\我的文档\\知页项目'});
 expect(()=>resolveAppPaths({...input,root:'D:\\知页',platform:'win32'})).toThrow(/LOCALAPPDATA/);
});

it('显式 registry 从脚本根解析，隔离根覆盖所有个人目录',()=>{
 const paths=resolveAppPaths({...input,registry:'custom',profileRoot:'temp',documents:'/real'});
 expect(paths).toMatchObject({registryDir:'/opt/知页/custom',configDir:'/opt/知页/temp/config',stateDir:'/opt/知页/temp/state',cacheDir:'/opt/知页/temp/cache',logDir:'/opt/知页/temp/logs'});
 expect(paths.defaultProjectsDir?.startsWith('/real')).not.toBe(true);
});

it('前台和后台传递绝对路径，默认清单不伪装成显式覆盖',()=>{
 const options=parseLaunchOptions(['--profile-root','临时 测试','--legacy-root','旧 版','--port','3201']);
 const args=serverArgs(options,input.root);
 expect(args).toContain('/opt/知页/临时 测试');expect(args).toContain('/opt/知页/旧 版');expect(args).not.toContain('--registry');
 expect(serviceConfig(options,input.root).start.args.slice(-args.length)).toEqual(args);
 expect(managementCommand(options,'status',input.root)).toContain("--profile-root '/opt/知页/临时 测试'");
 expect(serverArgs({...options,registry:'custom'},input.root)).toContain('/opt/知页/custom');
 for(const flag of ['--profile-root','--legacy-root'])expect(()=>parseLaunchOptions([flag])).toThrow();
});
