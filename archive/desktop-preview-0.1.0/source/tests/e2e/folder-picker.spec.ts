import {test,expect} from './workspace';
import {join} from 'node:path';
import {mkdir,writeFile,readdir} from 'node:fs/promises';

test('无桌面窗口也能浏览文件夹、取消和选择项目位置',async({page,workspace,request})=>{
 const base=join(workspace.root,'本地 选择');await mkdir(base);
 await mkdir(join(base,'空目录'));await writeFile(join(base,'不应展示.txt'),'');
 expect((await request.post('/api/projects/folders',{data:{path:base}})).status()).toBe(403);
 await page.route('**/api/projects/pick-directory',r=>r.fulfill({json:{browse:true,path:null}}));
 await page.goto('/');
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await button('新建学习项目').click();await page.getByLabel('项目名称').fill('课程');
 const input=page.getByLabel('保存位置');await input.fill(base);await button('选择文件夹').click();
 const modal=page.getByRole('dialog',{name:'浏览本机文件夹'});
 await expect(modal.getByText('不应展示.txt')).toHaveCount(0);
 await button('空目录').click();await expect(modal.getByText('这是空文件夹')).toBeVisible();await button('上一级').click();await button('空目录').click();
 await page.keyboard.press('Escape');await expect(input).toHaveValue(base);
 await button('选择文件夹').click();await button('空目录').click();await button('选择此文件夹').click();
 await expect(input).toHaveValue(join(base,'空目录'));expect(await readdir(join(base,'空目录'))).toEqual([]);
 await input.fill(base);await button('选择文件夹').click();await button('使用项目名新建子目录').click();
 await expect(input).toHaveValue(join(base,'课程'));expect(await readdir(base)).not.toContain('课程');
 await button('创建项目').click();await expect.poll(()=>readdir(base)).toContain('课程');
});
