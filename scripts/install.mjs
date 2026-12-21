import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {assertNode,projectRoot,findNpmCli,installCommands,runCommand,checkDependencies,parseLaunchOptions,serviceRunning} from './launcher-utils.mjs';

try{
 process.chdir(projectRoot);assertNode();
 const args=process.argv.slice(2),checkOnly=args.includes('--check'),options=parseLaunchOptions(args.filter(arg=>arg!=='--check'));
 const npm=findNpmCli();
 console.log(`Node.js ${process.versions.node} · ${process.platform}/${process.arch}`);
 if(!checkOnly){
  if(await serviceRunning(`http://127.0.0.1:${options.port}`))throw Error('知页正在运行。请先在运行它的终端按 Ctrl+C 停止，再重新安装。');
  const commands=installCommands(process.execPath,npm,projectRoot);
  console.log('1/3 安装本机依赖，首次执行需要联网…');runCommand(commands[0]);
  console.log('2/3 构建网页…');runCommand(commands[1]);
 }
 console.log('3/3 检查 SQLite、图片处理及 TypeScript 运行依赖…');await checkDependencies();
 if(!checkOnly)await writeFile(join(projectRoot,'node_modules','.zhiye-install.json'),JSON.stringify({node:process.versions.node,platform:process.platform,arch:process.arch,installedAt:new Date().toISOString()},null,2));
 console.log(checkOnly?'环境检查通过。':'安装完成。日常使用请双击 start-windows.cmd。');
}catch(error){console.error('\n安装/检查未完成：'+error.message);process.exitCode=1;}
