import { expect,it } from 'vitest';
import { existsSync } from 'node:fs';
import { readFile,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setup } from '../helpers';
import { createApp } from '../../apps/server/src/app';

async function prepare(helper:Awaited<ReturnType<typeof setup>>){
  const document=await helper.doc();
  const backup=(await helper.req('POST','/backups',{})).json();
  const archive=await helper.app.inject(helper.base+'/jobs/'+backup.id+'/download');
  expect(archive.statusCode).toBe(200);
  const preview=await helper.upload('/restores',archive.rawPayload,'备份.zip');
  expect(preview.statusCode,preview.body).toBe(200);
  return {document,restoreId:preview.json().restoreId,rootPath:join(helper.root,'恢复 副本')};
}
it('完整备份下载上传、确认、退出释放锁、重启后新旧项目均可打开',async()=>{
  const helper=await setup();
  try{
    const {document,restoreId,rootPath}=await prepare(helper);
    const response=await helper.req('POST','/restores/'+restoreId+'/confirm',{rootPath});
    expect(response.statusCode,response.body).toBe(200);
    const restored=response.json();
    expect(restored.projectId).not.toBe(helper.project.projectId);
    expect(JSON.parse(await readFile(join(rootPath,'project.json'),'utf8')).restoredFrom).toBe(helper.project.projectId);
    const source=join('source',document.id+'.pdf');
    expect(await readFile(join(rootPath,source))).toEqual(await readFile(join(helper.project.rootPath,source)));
    await helper.app.close();
    expect(existsSync(join(rootPath,'.zhiye-lock'))).toBe(false);
    const restarted=await createApp({registryRoot:join(helper.root,'registry')});
    try{
      for(const {projectId} of [restored,helper.project]){
        const documents=await restarted.inject('/api/projects/'+projectId+'/documents');
        expect(documents.json()).toMatchObject([{id:document.id,projectId}]);
      }
    }finally{await restarted.close();}
  }finally{await helper.close();}
});
it('确认前备份文件改变时不登记空白项目，不遗留目标锁',async()=>{
  const helper=await setup();
  try{
    const {restoreId,rootPath}=await prepare(helper);
    await writeFile(join(helper.project.rootPath,'staging','restore-'+restoreId,'library.sqlite'),'invalid');
    const response=await helper.req('POST','/restores/'+restoreId+'/confirm',{rootPath});
    expect(response.statusCode).toBe(400);
    expect((await helper.app.inject('/api/projects')).json()).toHaveLength(1);
    expect(existsSync(join(rootPath,'.zhiye-lock'))).toBe(false);
  }finally{await helper.close();}
});
