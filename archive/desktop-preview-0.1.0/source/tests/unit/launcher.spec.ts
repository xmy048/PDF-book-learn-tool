import {it,expect} from 'vitest';
import {supportsNode,parseLaunchOptions,browserInvocation,npmCliCandidates,installCommands} from '../../scripts/launcher-utils.mjs';
import {serviceConfig} from '../../scripts/linux-service.mjs';

it('运行时满足项目固定的 Node 24.11+，错误版本有明确结果',()=>{
 expect(supportsNode('24.11.0')).toBe(true);expect(supportsNode('24.22.3')).toBe(true);
 for(const version of ['18.20.0','24.10.9','25.0.0','garbage'])expect(supportsNode(version)).toBe(false);
});
it('接受 Windows 中文空格项目路径与端口，拒绝缺少值或无效端口',()=>{
 expect(parseLaunchOptions(['--project','D:\\学习 资料\\教材 & 笔记','--port','3212','--no-open'])).toEqual({port:3212,project:'D:\\学习 资料\\教材 & 笔记',registry:null,openBrowser:false,mode:'foreground'});
 for(const args of [['--port'],['--port','0'],['--port','65536'],['--port','3210&bad'],['--project'],['--project','--no-open'],['--unknown']])expect(()=>parseLaunchOptions(args)).toThrow();
});
it('后台启动及管理模式参数明确，冲突动作会被拒绝',()=>{
 for(const [flag,mode] of [['--daemon','daemon'],['--foreground','foreground'],['--status','status'],['--stop','stop'],['--logs','logs'],['--restart','restart']])expect(parseLaunchOptions([flag,'--no-open']).mode).toBe(mode);
 expect(()=>parseLaunchOptions(['--stop','--daemon'])).toThrow(/只能/);
});
it('Linux 服务路径以独立参数传递，中文空格、百分号和美元符号保持原样',()=>{
 const root='/tmp/中文 空格 & 100% $教材',options={port:3215,profileRoot:'/tmp/知页测试',registry:null,mode:'daemon'},config=serviceConfig(options,root,'/opt/Node 24/node');
 expect(serviceConfig(options,'/tmp/新版').name).toBe(config.name);
 expect(serviceConfig({...options,profileRoot:'/tmp/另一个测试'},root).name).not.toBe(config.name);
 expect(config.name).toMatch(/^zhiye-[a-f0-9]{12}-3215\.service$/);
 expect(config.start.args).toContain('--property=WorkingDirectory='+root);
 expect(config.start.args).toContain(root+'/apps/server/src/main.ts');expect(config.start.args).toContain('--expand-environment=no');
 expect(config.start.args).toContain('--property=TimeoutStopSec=infinity');expect(config.start.args).not.toContain('--scope');
 expect(serviceConfig({port:3216,registry:null,mode:'daemon'},root).name).not.toBe(config.name);
});
it('Windows 浏览器使用固定 PowerShell 命令，URL 作为环境变量而非脚本代码',()=>{
 const url='http://127.0.0.1:3210/?project=a&document=b',command=browserInvocation(url,'win32');
 expect(command.command.toLowerCase()).toBe('powershell.exe');expect(command.args.join(' ')).not.toContain(url);
 expect(command.env.ZHIYE_BROWSER_URL).toBe(url);expect(command.args).toContain('-NoProfile');
 expect(browserInvocation(url,'linux').command).toBe('xdg-open');expect(browserInvocation(url,'darwin').command).toBe('open');
 expect(()=>browserInvocation('file:///C:/Windows/system32/calc.exe','win32')).toThrow();
});
it('Windows npm 通过 node 执行 npm-cli.js，不把 npm.cmd 当可执行文件',()=>{
 const candidates=npmCliCandidates('C:\\Program Files\\nodejs\\node.exe','win32');
 expect(candidates).toContain('C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js');
 expect(candidates.every(path=>path.endsWith('npm-cli.js'))).toBe(true);
 const steps=installCommands('C:\\Program Files\\nodejs\\node.exe',candidates[0],'D:\\中文 空格\\知页','win32');
 expect(steps[0]).toMatchObject({command:'C:\\Program Files\\nodejs\\node.exe',args:[candidates[0],'ci','--no-bin-links','--include=dev','--include=optional']});
 expect(steps[1].args).toContain('D:\\中文 空格\\知页\\node_modules\\vite\\bin\\vite.js');
});
