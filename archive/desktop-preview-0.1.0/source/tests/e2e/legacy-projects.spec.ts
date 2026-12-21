import {test,expect} from './workspace';
import {readFile,rename} from 'node:fs/promises';
import {join} from 'node:path';

test('深链接与重试核对原项目身份，移除登记不删磁盘文件',async({page,workspace,request})=>{
 const headers={'x-zhiye-session':(await(await request.get('/api/session')).json()).token};
 const rootPath=join(workspace.root,'原来位置');
 const original=await(await request.post('/api/projects',{headers,data:{name:'原项目',rootPath}})).json();
 await workspace.restart();await rename(rootPath,join(workspace.root,'已移出'));await rename(workspace.book.rootPath,rootPath);
 const attempts:string[]=[];
 page.on('request',req=>{if(req.url().endsWith('/api/projects/open'))attempts.push(req.postDataJSON().expectedId);});
 await page.goto(`/?project=${original.projectId}`);
 await expect(page.getByText(/请检查项目位置和磁盘连接/)).toBeVisible();
 const retry=page.getByRole('button',{name:'重试',exact:true});await retry.click();await expect(retry).toBeEnabled();
 expect(attempts).toEqual([original.projectId,original.projectId]);
 page.once('dialog',dialog=>dialog.accept());await page.getByRole('button',{name:'仅从列表移除'}).click();
 await expect(page.getByText('0 个独立空间')).toBeVisible();
 expect(JSON.parse(await readFile(join(rootPath,'project.json'),'utf8')).projectId).toBe(workspace.book.projectId);
});

test('空用户手选旧目录，接入两项并跳过冲突，重启后保留警告，可撤销',async({page,workspace,request})=>{
 await page.goto('/');
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await expect(page.getByText('0 个独立空间')).toBeVisible();
 await page.setViewportSize({width:370,height:680});
 await button('接入旧版项目').click();
 await expect(page.getByLabel('旧程序目录')).toBeFocused();
 await page.getByLabel('旧程序目录').fill(workspace.legacy);
 await button('预览接入').click();
 await expect(page.getByRole('checkbox',{name:/重复位置/})).toBeDisabled();
 await expect(button('接入所选 2 项')).toBeEnabled();
 expect(await page.getByRole('dialog').evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
 await page.getByRole('checkbox',{name:/中文教材/}).uncheck();await page.getByRole('checkbox',{name:/移动磁盘/}).uncheck();
 await expect(button('接入所选 0 项')).toBeDisabled();
 await button('取消').click();
 expect(await (await request.get('/api/projects')).json()).toEqual([]);
 await button('接入旧版项目').click();await page.getByLabel('旧程序目录').fill(workspace.legacy);
 await button('预览接入').click();await button('接入所选 2 项').click();
 await expect(page.getByText('存储位置暂不可用',{exact:true})).toBeVisible();
 await expect(page.getByText(/已接入 2 项/)).toBeVisible();
 await workspace.restart();await page.reload();
 await expect(page.getByText('学习资料仍在旧程序文件夹内，请保留该文件夹')).toBeVisible();
 await expect(page.getByText('2 个独立空间')).toBeVisible();
 page.once('dialog',dialog=>dialog.accept());await button('撤销接入').click();
 await expect(page.getByText('0 个独立空间')).toBeVisible();
 expect(JSON.parse(await readFile(join(workspace.book.rootPath,'project.json'),'utf8')).projectId).toBe(workspace.book.projectId);
});

test.describe('明确升级来源',()=>{
 test.use({legacyHint:true});
 test('稍后处理仅在本次启动有效',async({page,workspace})=>{
  await page.goto('/');const defer=page.getByRole('button',{name:'稍后处理'});
  await defer.click();await expect(defer).toHaveCount(0);await page.reload();
  await expect(page.getByText('0 个独立空间')).toBeVisible();await expect(defer).toHaveCount(0);
  await workspace.restart();await page.reload();await expect(defer).toBeVisible();
 });
 test('重新定位身份不符并重试，打开已有项目需确认定位',async({page,workspace})=>{
  await page.goto('/');const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await button('接入所选 2 项').click();await button('重新定位').click();
  await page.getByLabel('保存位置').fill(workspace.book.rootPath);await button('确认重新定位').click();
  await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible();await button('取消').click();
  await expect(page.getByText(workspace.offline.rootPath)).toBeVisible();
  const moved=join(workspace.root,'移动后');await rename(workspace.book.rootPath,moved);
  await button('打开项目').click();await page.getByLabel('保存位置').fill(moved);
  await page.getByRole('dialog').getByRole('button',{name:'打开项目'}).click();
  await page.getByLabel('原项目').selectOption(workspace.book.projectId);
  await button('确认重新定位').click();await expect(page.getByText(moved,{exact:false})).toBeVisible();
 });
 test('预览失效必须刷新并重新确认',async({page,workspace,request})=>{
  await page.goto('/');const apply=page.getByRole('button',{name:'接入所选 2 项'});
  await expect(apply).toBeEnabled();
  const headers={'x-zhiye-session':(await(await request.get('/api/session')).json()).token};
  expect((await request.post('/api/projects',{headers,data:{name:'新增',rootPath:join(workspace.root,'新增')}})).ok()).toBe(true);
  await apply.click();await expect(page.getByRole('alert')).toContainText('重新预览');
  await expect(apply).toBeDisabled();await page.getByRole('button',{name:'重新预览'}).click();
  await expect(apply).toBeEnabled();await apply.click();await expect(page.getByText('3 个独立空间')).toBeVisible();
 });
});
