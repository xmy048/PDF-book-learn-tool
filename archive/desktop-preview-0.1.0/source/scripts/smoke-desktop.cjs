const {_electron}=require('playwright');
const {PDFDocument}=require('pdf-lib');
const {spawnSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {existsSync,mkdtempSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const {rmSync}=require('node:fs');
if (!process.argv[2]) throw Error('请指定已安装的知页桌面可执行文件');
const exe=resolve(process.argv[2]);
const root=mkdtempSync(join(tmpdir(),'zhiye-desktop-'));
const env={...process.env,XDG_CONFIG_HOME:join(root,'config'),XDG_CACHE_HOME:join(root,'cache')};
const project=mkdtempSync(join(root,'课程-'));
(async()=>{
 const app=await _electron.launch({executablePath:exe,args:[],cwd:root,timeout:12000,env});
 try{
 const page=await app.firstWindow({timeout:10000});
 page.setDefaultTimeout(6000);
 await page.getByRole('button',{name:'新建学习项目'}).waitFor();
 console.log('shelf',await page.title(),page.url());
 assert.equal((await fetch('http://127.0.0.1:33211/api/session')).status,403);
 const second=spawnSync(exe,[],{timeout:4000,env,cwd:root});
 assert.equal(second.status,0);
 await page.getByRole('button',{name:'新建学习项目'}).click();
 await page.getByLabel('项目名称').fill('示例');
 await page.getByLabel('保存位置').fill(project);
 await page.getByRole('button',{name:'创建项目'}).click();
 await page.getByText('导入 PDF',{exact:true}).first().waitFor();
 const pdf=await PDFDocument.create();pdf.addPage([600,800]).drawText('Book');
 await page.locator('input[type=file]').first().setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from(await pdf.save())});
 await page.getByText('sample',{exact:true}).first().waitFor();
 console.log('import ok');
 await page.getByText('sample',{exact:true}).first().click();
 await page.locator('.pdfViewer canvas').first().waitFor();
 console.log('pdf ok');
 }catch(e){console.log(await app.windows()[0]?.locator('body').innerText({timeout:1200}).catch(()=>''));throw e;}
 finally{await app.close()}
 assert(!existsSync(project+'/.zhiye-lock'));
 console.log('unlocked');
 rmSync(root,{recursive:true,force:true});
})().catch(e=>{console.error(e);process.exitCode=1})
