const {app, BrowserWindow, dialog, Menu, session, shell} = require('electron');
const {fork} = require('node:child_process');
const {randomBytes} = require('node:crypto');
const {join} = require('node:path');

const title = '知页桌面预览版';
const port = 33211;
const origin = 'http://127.0.0.1:'+port;
const profile = join(process.platform==='win32' ? process.env.LOCALAPPDATA : app.getPath('appData'), 'ZhiYeDesktopPreview');
const key = randomBytes(32).toString('hex');
app.setName(title);
app.setPath('userData',profile);
app.enableSandbox();
let child, closing=false, ready=false;
function fail(message) {
  if (closing) return;
  dialog.showErrorBox(title,message);
  app.quit();
}
function startServer() {
  const runtime=join(__dirname,'runtime',process.platform==='win32'?'node.exe':'node');
  const args=['--port',String(port),'--profile-root',join(profile,'library')];
  child=fork(join(__dirname,'server','main.mjs'),args,{
    cwd:__dirname,execPath:runtime,execArgv:[],windowsHide:true,silent:true,
    env:{...process.env,ZHIYE_DESKTOP_SESSION:key}
  });
  let reason='';
  child.stderr.on('data',chunk=>{reason=(reason+chunk).slice(-1200);});
  child.stdout.resume();
  const timer=setTimeout(()=>fail('等待本地服务超时，请关闭后重试。'),30000);
  child.once('error',e=>{clearTimeout(timer);fail('无法启动本地服务：'+e.message);});
  child.once('exit',()=>{
    clearTimeout(timer);
    child=undefined;
    if(closing)app.quit();
    else fail(ready?'本地服务意外停止，请重新打开知页。':reason||'本地服务启动失败，请检查端口和存储目录。');
  });
  child.once('message',async message=>{
    if(closing||message?.type!=='zhiye:ready')return;
    clearTimeout(timer);
    ready=true;
    try {await openWindow(origin+'/');}
    catch(e){fail('无法打开工作台：'+e.message);}
  });
}
function external(url) {
  if(['https:','http:'].includes(new URL(url).protocol))shell.openExternal(url).catch(()=>{});
}
async function openWindow(url) {
  const win=new BrowserWindow({
    width:1440,height:920,minWidth:800,minHeight:560,show:false,title,
    icon:join(__dirname,'icon.png'),backgroundColor:'#f7f9f7',
    webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true}
  });
  win.on('page-title-updated',e=>e.preventDefault());
  win.once('ready-to-show',()=>win.show());
  win.webContents.on('will-navigate',(event,target)=>{
    if(new URL(target).origin!==origin){event.preventDefault();external(target);}
  });
  win.webContents.setWindowOpenHandler(({url})=>{
    const link=new URL(url);
    if(link.origin===origin&&link.pathname==='/')void openWindow(url).catch(e=>dialog.showErrorBox(title,e.message));
    else external(url);
    return {action:'deny'};
  });
  win.webContents.on('will-prevent-unload',event=>{
    const answer=dialog.showMessageBoxSync(win,{type:'warning',buttons:['返回保存','放弃并关闭'],
      defaultId:0,cancelId:0,message:'还有未保存的更改',detail:'请返回按 Ctrl+S，等笔记和 PDF 保存完成后再关闭。'});
    if(answer===1)event.preventDefault();
  });
  await win.loadURL(url);
}
if(!app.requestSingleInstanceLock())app.quit();
else {
  app.on('second-instance',()=>{
    const win=BrowserWindow.getAllWindows()[0];
    if(win){if(win.isMinimized())win.restore();win.show();win.focus();}
  });
  app.on('window-all-closed',()=>app.quit());
  app.on('will-quit',event=>{
    if(!child||child.exitCode!==null||!child.pid)return;
    event.preventDefault();
    if(closing)return;
    closing=true;
    if(child.connected)child.send({type:'zhiye:shutdown'},error=>{if(error)child?.kill('SIGTERM');});
    else child.kill('SIGTERM');
  });
  app.whenReady().then(()=>{
    Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_web,_permission,cb)=>cb(false));
    session.defaultSession.webRequest.onBeforeSendHeaders({urls:[origin+'/*']},(details,cb)=>{
      if(new URL(details.url).origin===origin)details.requestHeaders['X-Zhiye-Desktop']=key;
      cb({requestHeaders:details.requestHeaders});
    });
    startServer();
  }).catch(e=>fail(e.message));
}
