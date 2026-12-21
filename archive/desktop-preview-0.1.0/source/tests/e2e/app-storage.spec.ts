import {test,expect} from './workspace';
import {mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {PDFDocument} from 'pdf-lib';

function draft(write:boolean){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('zhiye-recovery-v1',1);
  request.onupgradeneeded=()=>request.result.createObjectStore('drafts');
  request.onerror=()=>reject(request.error);
  request.onsuccess=()=>{
   const store=request.result.transaction('drafts','readwrite').objectStore('drafts');
   const operation=write?store.put('示例草稿','test/draft'):store.get('test/draft');
   operation.onsuccess=()=>resolve(operation.result);operation.onerror=()=>reject(operation.error);
   request.result.close();
  };
 });
}

test('首页无项目也能查看应用目录，默认建议只更新未手填的路径',async({page,workspace,request})=>{
 const next=join(workspace.root,'未来的项目');await mkdir(next);
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await page.addInitScript(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}));
 await page.setViewportSize({width:390,height:750});
 await page.goto('/');await button('存储管理').click();
 await expect(button('当前项目')).toHaveCount(0);await expect(button('清理所选缓存')).toBeDisabled();
 await expect(button('复制路径')).toHaveCount(5);
 const registry=page.locator('dl>div').filter({hasText:'项目清单'});
 await registry.getByRole('button',{name:'复制路径'}).click();await expect(registry.getByText('请手动复制')).toBeVisible();
 expect(await page.evaluate(()=>window.getSelection()?.toString())).toBe((await(await request.get('/api/app-storage')).json()).registryFile);
 await page.getByLabel('新项目默认目录').fill(next);await button('保存默认目录').click();
 await expect(page.getByText('默认目录已更新，已有项目位置不变。')).toBeVisible();
 expect(await page.getByRole('dialog').evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
 await button('关闭存储管理').click();await button('新建学习项目').click();
 const path=page.getByLabel('保存位置'),name=page.getByLabel('项目名称');
 await name.fill('教材');await expect(path).toHaveValue(join(next,'教材'));
 for(const invalid of ['../逃逸','子目录\\教材','..','CON.txt']){await name.fill(invalid);await expect(path).toHaveValue('');}
 await path.fill(join(workspace.root,'手填'));await name.fill('新书');await expect(path).toHaveValue(join(workspace.root,'手填'));
 await button('取消').click();expect(await(await request.get('/api/projects')).json()).toEqual([]);
});

test('阅读页清理不触碰草稿或备份，切换视图清空选择，默认目录不移动项目',async({page,request,workspace})=>{
 const headers={'x-zhiye-session':(await(await request.get('/api/session')).json()).token};
 const rootPath=join(workspace.root,'阅读中的书');
 const project=await(await request.post('/api/projects',{headers,data:{name:'示例',rootPath}})).json();
 const base=`/api/projects/${project.projectId}`;
 await request.put(base+'/settings',{headers,data:{enabled:false,keep:7}});
 const pdf=await PDFDocument.create();pdf.addPage([600,800]).drawText('Book');
 const book=await(await request.post(base+'/documents/import',{headers,multipart:{file:{name:'book.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())}}})).json();
 for(let index=0;index<2;index++)expect((await request.post(base+'/backups',{headers,data:{}})).ok()).toBe(true);
 const backups=await(await request.get(base+'/backups')).json();let projectCleanupRequests=0,appCleanupRequests=0;
 page.on('request',req=>{if(req.url().endsWith('/storage/cleanup'))projectCleanupRequests++;});
 await page.route('**/api/app-storage',async route=>{
  const report=await (await route.fetch()).json();
  await route.fulfill({json:appCleanupRequests?report:{...report,bytes:1024,items:[{category:'测试缓存',bytes:1024}]}});
 });
 await page.route('**/api/app-storage/cleanup',async route=>{
  expect(route.request().postDataJSON()).toEqual({previewId:expect.any(String),categories:['测试缓存']});
  appCleanupRequests++;await route.fulfill({json:{removedBytes:768,skipped:[{reason:'正在使用',count:1}]}});
 });
 await page.goto(`/?project=${project.projectId}&document=${book.id}`);
 const button=(name:string)=>page.getByRole('button',{name,exact:true});
 await button('导出 / 备份').click();await button('存储管理').click();
 await page.evaluate(draft,true);
 await page.locator('summary').filter({hasText:'手动备份'}).click();await page.locator('details').filter({hasText:'手动备份'}).getByRole('checkbox').check();
 await expect(button('预览清理')).toBeEnabled();await button('应用存储').click();
 const next=join(workspace.root,'建议');await mkdir(next);
 await page.getByLabel('新项目默认目录').fill(next);await button('保存默认目录').click();
 await expect(page.getByText('默认目录已更新，已有项目位置不变。')).toBeVisible();
 await page.getByRole('checkbox',{name:/测试缓存/}).check();await button('清理所选缓存').click();
 await expect(page.getByText(/已释放 768 B/)).toBeVisible();await expect(page.getByText(/正在使用/)).toBeVisible();
 await expect(button('清理所选缓存')).toBeDisabled();await button('当前项目').click();
 await expect(button('预览清理')).toBeDisabled();await button('关闭数据面板').click();
 expect(appCleanupRequests).toBe(1);expect(projectCleanupRequests).toBe(0);
 expect(await(await request.get(base+'/backups')).json()).toEqual(backups);
 expect((await(await request.get('/api/projects')).json())[0].rootPath).toBe(rootPath);
 expect(await page.evaluate(draft,false)).toBe('示例草稿');
 await expect(page).toHaveURL(new RegExp(`document=${book.id}`));
});
