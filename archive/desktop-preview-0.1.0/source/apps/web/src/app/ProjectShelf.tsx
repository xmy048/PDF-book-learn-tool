import {FolderPicker} from './FolderPicker';
import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,BookOpen,FolderOpen,HardDrive,Plus} from 'lucide-react';
import type {ProjectDTO} from '../../../../packages/shared/src';
import type {LegacyResult,LegacyStatus} from '../../../../packages/shared/src/legacy-projects';
import {suggestedPath,type AppStorageReport} from '../../../../packages/shared/src/app-storage';
import {StorageDialog} from '../features/transfer/StorageManager';
import {LegacyProjectsDialog,preserveOldFolder} from '../features/transfer/LegacyProjectsDialog';
import {api,ApiError,json} from './api-client';

type Action='create'|'open'|'relocate';
const titles={create:'新建学习项目',open:'打开已有项目',relocate:'重新定位'};
const actions={create:'创建项目',open:'打开项目',relocate:'确认重新定位'};
const message=(reason:unknown)=>reason instanceof Error?reason.message:String(reason);
export function ProjectShelf({onEnter}:{onEnter:(project:ProjectDTO)=>Promise<void>}){
 const [projects,setProjects]=useState<ProjectDTO[]>([]),[status,setStatus]=useState<LegacyStatus>();
 const [busy,setBusy]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [legacy,setLegacy]=useState<'manual'|'suggested'>(),[failed,setFailed]=useState('');
 const [action,setAction]=useState<Action>(),[target,setTarget]=useState('');
 const [storage,setStorage]=useState(false),[defaults,setDefaults]=useState<AppStorageReport>();
 const [name,setName]=useState(''),[manualPath,setPath]=useState<string>();
 const [chosenParent,setChosenParent]=useState<string>();
 const path=manualPath??(action==='create'?suggestedPath(defaults,name):'');
 const dialog=useRef<HTMLDialogElement>(null);
 async function run(task:()=>Promise<void>){
  setBusy(true);setError('');setNotice('');
  try{await task();}catch(reason){setError(message(reason));}finally{setBusy(false);}
 }
 async function refresh(){
  const list=await api<ProjectDTO[]>('/projects');setProjects(list);
  const next=await api<LegacyStatus>('/legacy-projects/status').catch(reason=>{setError(message(reason));});
  if(next)setStatus(next);return {list,next};
 }
 async function open(project:ProjectDTO){
  setFailed('');
  try{
   const opened=await api<ProjectDTO>('/projects/open',{method:'POST',body:json({rootPath:project.rootPath,expectedId:project.projectId})});
   await onEnter(opened);
  }catch(reason){setFailed(project.projectId);throw reason;}
 }
 useEffect(()=>{void run(async()=>{
  const {list,next}=await refresh();
  const id=new URL(location.href).searchParams.get('project');
  const requested=list.find(project=>project.projectId===id);
  if(requested)await open(requested);
  else if(next?.suggest)setLegacy('suggested');
 });},[]);
 useEffect(()=>{if(action)dialog.current?.showModal();},[action]);
 useEffect(()=>{
  if(action!=='create')return;
  const controller=new AbortController();
  api<AppStorageReport>('/app-storage',{cache:'no-store',signal:controller.signal}).then(setDefaults).catch(()=>{
   if(!controller.signal.aborted)setError('暂时无法读取默认位置，请选择文件夹或输入完整路径。');
  });
  return ()=>controller.abort();
 },[action]);
 function begin(mode:Action,projectId=''){
  setTarget(projectId);setAction(mode);setName('');setPath(undefined);setChosenParent(undefined);setDefaults(undefined);setError('');
 }
 function close(){setAction(undefined);setError('');}
 async function submit(){
  const endpoint=action==='create'?'/projects':action==='relocate'?`/projects/${target}/relocate`:'/projects/open';
  try{
   const opened=await api<ProjectDTO>(endpoint,{method:'POST',body:json(action==='create'?{name,rootPath:path,suggested:manualPath===undefined,chosenParent}:{rootPath:path})});
   close();await onEnter(opened);
  }catch(reason){
   if(action==='open'&&reason instanceof ApiError&&reason.code==='DUPLICATE_ID'){
    const {list}=await refresh();
    const id=(reason.details as {projectId?:string}|undefined)?.projectId;
    setTarget(id??(list.length===1?list[0].projectId:''));setAction('relocate');return;
   }
   throw reason;
  }
 }
 function remove(project:ProjectDTO){
  if(!confirm(`仅从列表移除「${project.name}」？不会删除磁盘上的学习资料。`))return;
  void run(async()=>{
   await api(`/projects/${project.projectId}/registration`,{method:'DELETE'});
   await refresh();setNotice('已移除登记，项目文件仍在原位置。');
  });
 }
 function undo(){
  const migrationId=status?.lastMigrationId;
  if(!migrationId||!confirm('恢复上次接入前的项目列表？不会删除磁盘上的学习资料。'))return;
  void run(async()=>{
   try{await api('/legacy-projects/undo',{method:'POST',body:json({migrationId})});}
   catch(reason){throw Error(`${message(reason)}。可逐项选择「仅从列表移除」，保留磁盘上的资料。`);}
   await refresh();setNotice('已撤销接入，原项目文件仍在原位置。');
  });
 }
 function applied(result:LegacyResult){return run(async()=>{
  await refresh();setNotice(`已接入 ${result.added} 项（离线 ${result.offline} 项），跳过 ${result.skipped} 项（冲突 ${result.conflicts} 项）。`);
 });}
 const selected=projects.find(item=>item.projectId===target);
 return <main className="project-home">
  <div className="home-heading"><div><div className="eyebrow">YOUR PERSONAL STUDY SPACE</div><h1>每一次理解，都有迹可循。</h1><p>打开一本教材，在原文旁积累属于自己的知识。</p></div>
   <div className="actions">
    <button className="button" disabled={busy} onClick={()=>setStorage(true)}><HardDrive size={16}/>存储管理</button>
    <button className="button" disabled={busy} onClick={()=>begin('open')}><FolderOpen size={16}/>打开项目</button>
    <button className="button primary" disabled={busy} onClick={()=>begin('create')}><Plus size={17}/>新建学习项目</button>
   </div>
  </div>
  <div className="shelf-tools">
   <button className="text-button" disabled={busy} onClick={()=>setLegacy('manual')}>接入旧版项目</button>
   {status?.lastMigrationId&&<button className="text-button" disabled={busy} onClick={undo}>撤销接入</button>}
  </div>
  {status?.keepOldRoot&&<p className="storage-alert">{preserveOldFolder}</p>}
  {notice&&<p className="storage-info" role="status">{notice}</p>}
  {busy&&!action&&<p className="storage-info" role="status">正在处理项目…</p>}
  {error&&!action&&<div className="storage-alert" role="alert">{error} <button className="text-button" onClick={()=>run(async()=>{await refresh();})}>刷新列表</button></div>}
  <div className="section-label">最近的学习项目 <span>{projects.length} 个独立空间</span></div>
  <div className="project-grid">{projects.map(project=>{
   const offline=status?.offlineIds.includes(project.projectId),checkFailed=failed===project.projectId;
   const retry=()=>run(()=>open(project));
   return <article className="project-card" key={project.projectId}>
    <div className="project-card-top"><span className="book-cover"><BookOpen size={28}/></span>
     <button className="icon-button" aria-label={`在新标签页打开${project.name}`} onClick={()=>window.open('/?project='+encodeURIComponent(project.projectId),'_blank')}><ArrowUpRight size={18}/></button>
    </div>
    <h2><button className="plain" disabled={busy} onClick={retry}>{project.name}</button></h2>
    <p className="project-path"><HardDrive size={13}/>{project.rootPath}</p>
    {offline&&<p className="storage-alert">存储位置暂不可用</p>}
    {checkFailed&&<p className="hint">请检查项目位置和磁盘连接后重试。文件损坏时请从备份恢复到新目录，再从书架打开恢复的新项目。</p>}
    <div className="card-bottom"><span>{new Date(project.lastOpenedAt).toLocaleDateString('zh-CN')} 打开</span>
     <button className="text-button" disabled={busy} onClick={retry}>{offline||checkFailed?'重试':'继续学习 →'}</button>
    </div>
    <div className="shelf-tools">
     {(offline||checkFailed)&&<button className="text-button" disabled={busy} onClick={()=>begin('relocate',project.projectId)}>重新定位</button>}
     <button className="text-button" disabled={busy} onClick={()=>remove(project)}>仅从列表移除</button>
    </div>
   </article>;
  })}
   <button className="new-project-card" disabled={busy} onClick={()=>begin('create')}><span><Plus size={25}/></span><strong>开始新的学习</strong><small>自定义位置，数据独立保存</small></button>
  </div>
  <div className="home-note"><HardDrive size={17}/><div><strong>你的资料，留在你的电脑。</strong><p>每个项目独立保存 PDF、笔记、图片和备份。支持多个项目同时打开。</p></div></div>
  {legacy&&<LegacyProjectsDialog suggested={legacy==='suggested'} onClose={()=>setLegacy(undefined)} onApplied={applied}/>}
  {storage&&<StorageDialog onClose={()=>setStorage(false)} onLegacy={()=>{setStorage(false);setLegacy('manual');}}/>}
  {action&&<dialog ref={dialog} className="modal shelf-dialog" aria-label={titles[action]} onCancel={event=>{event.preventDefault();if(!busy)close();}}>
   <div className="eyebrow">独立存储 · 本地项目</div><h2>{titles[action]}</h2>
   {action==='create'&&<label>项目名称<input value={name} maxLength={100} onChange={event=>{setName(event.target.value);if(chosenParent)setPath(suggestedPath({defaultProjectsDir:chosenParent,separator:chosenParent.startsWith('/')?'/':"\\"},event.target.value));}} placeholder="例如：Linux 驱动学习"/></label>}
   {action==='relocate'&&<>
    <p>仅更改登记位置，不移动文件。请确认新位置属于同一项目。</p>
    <label>原项目<select value={target} onChange={event=>setTarget(event.target.value)}>
     <option value="">请选择原项目</option>{projects.map(item=><option key={item.projectId} value={item.projectId}>{item.name} · {item.rootPath}</option>)}
    </select></label>
    {selected&&<p className="hint">原位置：{selected.rootPath}</p>}
   </>}
   <label htmlFor="project-path">保存位置</label><div className="path-input">
    <input id="project-path" value={path} onChange={event=>{setChosenParent(undefined);setPath(event.target.value);}} placeholder="输入文件夹的完整路径"/>
    <FolderPicker purpose="project" value={path} name={action==='create'?name:undefined} disabled={busy} onError={setError} onChoose={(value,parent)=>{setPath(value);setChosenParent(parent);}}/>
   </div>
   <p className="hint">{action==='create'?'选择空文件夹或新目录。PDF、笔记、图片、索引和备份都保存在这里。':'选择包含 project.json 的项目目录。'}</p>
   {error&&<p className="storage-alert" role="alert">{error}</p>}
   <div className="modal-actions"><button className="button" disabled={busy} onClick={close}>取消</button>
    <button className="button primary" disabled={busy||!path.trim()||(action==='create'&&!name.trim())||(action==='relocate'&&!selected)} onClick={()=>run(submit)}>{actions[action]}</button>
   </div>
  </dialog>}
 </main>;
}
