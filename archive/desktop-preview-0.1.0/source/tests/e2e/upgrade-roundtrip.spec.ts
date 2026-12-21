import {test,expect} from '@playwright/test';
import {fork,type ChildProcess} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {existsSync} from 'node:fs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PDFDocument,PDFHexString,PDFName} from 'pdf-lib';
import sharp from 'sharp';
import {unusedPort} from './workspace';

const baseline=process.env.ZHIYE_TEST_LEGACY;
const hash=(data:Uint8Array)=>createHash('sha256').update(data).digest('hex');

test('旧版 → 接入与恢复草稿 → 新版保存 → 回退后仍可搜索、阅读、跳转',async({page,request})=>{
 test.skip(!baseline,'请将 ZHIYE_TEST_LEGACY 指向预先构建的 f9d60a6 隔离副本');
 test.setTimeout(60000);
 const root=await mkdtemp(join(tmpdir(),'zhiye-roundtrip-'));
 const port=await unusedPort(),url='http://127.0.0.1:'+port;
 const legacy=join(root,'旧版 教材'),registry=join(legacy,'app-state'),profile=join(root,'profile');
 let child:ChildProcess|undefined,headers:Record<string,string>={};
 async function stop(){
  if(!child||child.exitCode!==null||child.signalCode)return;
  const closed=once(child,'exit');child.send({type:'zhiye:shutdown'});
  const timeout=setTimeout(()=>child?.kill(),7000);
  try{expect((await closed)[0]).toBe(0);}finally{clearTimeout(timeout);}
 }
 async function start(old:boolean){
  const args=old?['--registry',registry]:['--profile-root',profile,'--legacy-root',legacy];
  child=fork('apps/server/src/main.ts',[...args,'--port',String(port)],{cwd:old?baseline:process.cwd(),execArgv:['--import','tsx'],silent:true});
  await new Promise<void>((resolve,reject)=>{
   let output='';child!.once('error',reject);
   child!.once('exit',code=>reject(Error('测试服务退出 '+code+output)));
   child!.stderr!.on('data',chunk=>{output+=chunk;});
   child!.stdout!.on('data',chunk=>{output+=chunk;if(output.includes(url))resolve();});
  });
  headers={'x-zhiye-session':(await (await request.get(url+'/api/session')).json()).token};
 }
 async function api(path:string,options:Parameters<typeof request.fetch>[1]={}){
  const result=await request.fetch(url+'/api'+path,{...options,headers:{...headers,...options.headers}});
  if(!result.ok())throw Error(path+' '+result.status()+': '+await result.text());
  return result.json();
 }
 await page.route('**/*',route=>new URL(route.request().url()).origin===url?route.continue():route.abort());
 try{
  await start(true);
  const project=await api('/projects',{method:'POST',data:{name:'合成项目',rootPath:join(legacy,'学习 数据')}});
  const base='/projects/'+project.projectId;
  const pdf=await PDFDocument.create();pdf.addPage([600,800]).drawText('Chapter one');pdf.addPage([600,800]).drawText('Linux',{x:50,y:700});
  const original=Buffer.from(await pdf.save());
  const doc=await api(base+'/documents/import',{method:'POST',multipart:{file:{name:'book.pdf',mimeType:'application/pdf',buffer:original}}});
  const book=base+'/documents/'+doc.id;
  await api(book+'/metadata',{method:'PUT',data:{validation:'ok',pageCount:2,outline:[],pageLabels:[]}});
  const image=await sharp({create:{width:40,height:32,channels:3,background:'#47a892'}}).png().toBuffer();
  const asset=await api(base+'/assets',{method:'POST',multipart:{file:{name:'diagram.png',mimeType:'image/png',buffer:image}}});
  const src='/api'+base+'/assets/'+asset.id,noteId=randomUUID(),notePath=base+'/notes/'+noteId;
  const anchor={id:randomUUID(),documentId:doc.id,pageIndex:1,quote:'Linux',kind:'text',pdfRects:[{x1:50,y1:700,x2:110,y2:725}]};
  const content=(text:string)=>({type:'doc',content:[{type:'sourceQuote',attrs:{anchorId:anchor.id,pageIndex:1,quote:'Linux'}},
   {type:'image',attrs:{assetId:asset.id,src}},{type:'paragraph',content:[{type:'text',text,marks:[{type:'bold'}]}]}]});
  const input={noteId,documentId:doc.id,sectionId:null,title:'测试笔记',content:content('升级前正文'),anchors:[anchor]};
  await api(notePath,{method:'PUT',data:{...input,expectedRevision:0,mutationId:randomUUID()}});
  const key=[project.projectId,doc.id,noteId,randomUUID()].join('/');
  await page.goto(url);
  await page.evaluate(({key,input})=>new Promise<void>((resolve,reject)=>{
   const req=indexedDB.open('zhiye-recovery-v1',1);
   req.onupgradeneeded=()=>req.result.createObjectStore('drafts');req.onerror=()=>reject(req.error);
   req.onsuccess=()=>{const tx=req.result.transaction('drafts','readwrite');
    tx.objectStore('drafts').put({sequence:1,updatedAt:Date.now(),input},key);
    tx.oncomplete=()=>{req.result.close();resolve();};tx.onabort=()=>reject(tx.error);};
  }),{key,input:{...input,content:content('升级后写入的中文正文')}});
  await page.goto('about:blank');await stop();
  const oldList=await readFile(join(registry,'projects.json'));
  await start(false);
  expect(await api('/projects')).toEqual([]);
  const preview=await api('/legacy-projects/preview',{method:'POST',data:{}});
  expect(preview.items[0].status).toBe('ready');
  await api('/legacy-projects/apply',{method:'POST',data:{previewId:preview.previewId,entryIds:[preview.items[0].entryId]}});
  expect(await readFile(join(registry,'projects.json'))).toEqual(oldList);
  const report=await api('/app-storage');
  await api('/app-storage/cleanup',{method:'POST',data:{previewId:report.previewId,categories:[]}});
  const reader=url+'/?project='+project.projectId+'&document='+doc.id;
  async function openNote(){
   await page.goto(reader);
   await page.getByLabel('笔记范围').selectOption('all');
   await page.getByRole('heading',{name:'测试笔记'}).click();
  }
  await openNote();await page.getByRole('button',{name:'恢复草稿',exact:true}).click();
  await expect.poll(async()=>(await api(notePath)).revision,{timeout:10000}).toBe(2);
  const annotation=pdf.context.obj({Type:'Annot',Subtype:'FreeText',Rect:[10,10,150,40],Contents:PDFHexString.fromText('中文批注样例')});
  pdf.getPage(0).node.set(PDFName.of('Annots'),pdf.context.obj([pdf.context.register(annotation)]));
  const saved=Buffer.from(await pdf.save());
  const published=await api(book+'/save-pdf?expectedPdfRevision=0&baseSha256='+doc.sourceSha256+'&mutationId='+randomUUID()+'&sequence=0',
   {method:'POST',headers:{'content-type':'application/pdf'},data:saved});
  await page.goto('about:blank');await stop();
  expect(existsSync(join(project.rootPath,'.zhiye-lock'))).toBe(false);
  await start(true);
  expect((await api('/projects'))[0].projectId).toBe(project.projectId);
  const reopened=await api(notePath);
  expect(reopened.content.content).toContainEqual(expect.objectContaining({type:'paragraph',content:[expect.objectContaining({text:'升级后写入的中文正文',marks:[{type:'bold'}]})]}));
  expect(reopened.anchors[0]).toMatchObject(anchor);
  expect(hash(await (await request.get(url+src)).body())).toBe(hash(image));
  // 发布时会嵌入中文批注字体，比较最终发布文件，而非浏览器提交的原始字节。
  expect(published.pdfRevision).toBe(1);
  expect(hash(await readFile(join(project.rootPath,'documents',doc.id,'教材-批注.pdf')))).toBe(published.currentSha256);
  for(const [scope,q] of [['notes','升级后写入'],['annotations','中文批注样例']]){
   expect((await api(base+'/search?documentId='+doc.id+'&scope='+scope+'&q='+encodeURIComponent(q))).total,scope).toBeGreaterThan(0);
  }
  await openNote();await page.getByTitle('定位到 PDF 原文',{exact:true}).click();
  await expect(page.getByLabel('PDF 页码')).toHaveValue('2');
 }finally{await page.goto('about:blank');await stop();await rm(root,{recursive:true,force:true});}
});
