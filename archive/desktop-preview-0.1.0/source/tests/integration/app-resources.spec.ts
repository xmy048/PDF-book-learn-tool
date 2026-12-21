import {it,expect,afterEach,beforeEach} from 'vitest';
import {tmpdir} from 'node:os';
import {mkdtemp,rm,writeFile,readFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import Fastify from 'fastify';
import {PDFDocument,PDFHexString,PDFName} from 'pdf-lib';
import {projectRoot} from '../../scripts/launcher-utils.mjs';
import {preparePaths,resolveAppPaths,type AppPaths} from '../../scripts/app-paths.mjs';
import {registerResources,recordRuntimeEvent} from '../../apps/server/src/core/runtime-paths';

let profileRoot:string,paths:AppPaths;
beforeEach(async()=>{
 profileRoot=await mkdtemp(join(tmpdir(),'zhiye-资源 '));
 paths=resolveAppPaths({profileRoot,root:projectRoot,home:profileRoot,platform:process.platform==='win32'?'win32':'linux',layout:'source',env:{},documents:null});
});
afterEach(async()=>rm(profileRoot,{recursive:true,force:true}));

it('日志只记录事件、时间和错误码；不可写时仍可运行',async()=>{
 await preparePaths(paths);
 const error=Object.assign(new Error(`正文 ${profileRoot} 会话 secret`),{code:'EADDRINUSE'});
 await recordRuntimeEvent(paths,'startup-failed',error);
 const log=await readFile(join(paths.logDir,'runtime.jsonl'),'utf8');
 expect(JSON.parse(log)).toEqual({time:expect.any(String),event:'startup-failed',code:'EADDRINUSE'});
 expect(log).not.toContain(profileRoot);expect(log).not.toMatch(/正文|secret/);
 await expect(recordRuntimeEvent({...paths,logDir:join(profileRoot,'missing')},'stopped')).resolves.toBeUndefined();
});

it('配置不可写或缺少资源则中止，缓存和日志不可用仍能加载网页和 worker',async()=>{
 await writeFile(paths.configDir,'blocked');
 await expect(preparePaths(paths)).rejects.toThrow(/config/);
 await rm(paths.configDir);
 await expect(preparePaths({...paths,fontRoot:profileRoot})).rejects.toThrow(/UMingCN/);
 await writeFile(paths.cacheDir,'blocked');await writeFile(paths.logDir,'blocked');
 const {warnings}=await preparePaths(paths);expect(warnings).toHaveLength(2);
 if(process.platform!=='win32')expect((await stat(paths.stateDir)).mode&0o077).toBe(0);
 const app=Fastify();try{
  await registerResources(app,paths);
  expect((await app.inject('/')).statusCode).toBe(200);
  const worker=await app.inject('/pdfjs/build/pdf.worker.min.mjs');expect(worker.statusCode).toBe(200);
  expect(worker.rawPayload.equals(await readFile(join(paths.pdfjsRoot,'build/pdf.worker.min.mjs')))).toBe(true);
 }finally{await app.close();}
});

it('任意 cwd 下中文批注可读',async()=>{
 const pdf=await PDFDocument.create();
 const annot=pdf.context.obj({Type:'Annot',Subtype:'FreeText',Rect:[0,0,100,30],Contents:PDFHexString.fromText('中文批注')});
 pdf.addPage().node.set(PDFName.of('Annots'),pdf.context.obj([pdf.context.register(annot)]));
 const source=pathToFileURL(join(projectRoot,'apps/server/src/modules/pdf-annotations/appearance.ts')).href;
 const result=spawnSync(process.execPath,['--import',import.meta.resolve('tsx'),'--input-type=module','-e',`
  import {repairFreeTextAppearances} from ${JSON.stringify(source)};
  import {readFileSync} from 'node:fs';
  process.stdout.write(await repairFreeTextAppearances(readFileSync(0),process.argv[1]));`,paths.fontRoot],{cwd:profileRoot,input:await pdf.save()});
 expect(result.status,result.stderr.toString()).toBe(0);expect(result.stdout.toString('latin1')).toContain('/ZhiyeFont');
});
