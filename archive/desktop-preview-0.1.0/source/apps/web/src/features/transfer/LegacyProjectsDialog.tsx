import {useEffect,useRef,useState} from 'react';
import {FolderPicker} from '../../app/FolderPicker';
import {api,ApiError,json} from '../../app/api-client';
import type {LegacyPreview,LegacyResult} from '../../../../../packages/shared/src/legacy-projects';

const labels={ready:'可接入',offline:'离线，仅登记位置',duplicate:'已登记',conflict:'冲突，跳过',invalid:'无法接入'};
export const preserveOldFolder='学习资料仍在旧程序文件夹内，请保留该文件夹';
type Props={sourceRoot?:string;suggested?:boolean;onClose:()=>void;onApplied:(result:LegacyResult)=>Promise<void>};

export function LegacyProjectsDialog({sourceRoot,suggested=false,onClose,onApplied}:Props){
 const dialog=useRef<HTMLDialogElement>(null);
 const [path,setPath]=useState(sourceRoot??''),[preview,setPreview]=useState<LegacyPreview>();
 const [selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false);
 const [error,setError]=useState(''),[stale,setStale]=useState(false);
 async function run(action:()=>Promise<void>){
  if(busy)return;
  setBusy(true);setError('');
  try{await action();}catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
  finally{setBusy(false);}
 }
 function changePath(value:string){setPath(value);setPreview(undefined);setError('');setStale(false);}
 function load(){return run(async()=>{
  setPreview(undefined);setStale(false);
  const next=await api<LegacyPreview>('/legacy-projects/preview',{method:'POST',body:json(suggested?{}:{sourceRoot:path})});
  setSelected(next.items.filter(item=>item.status==='ready'||item.status==='offline').map(item=>item.entryId));
  setPreview(next);
 });}
 useEffect(()=>{
  const element=dialog.current!;element.showModal();
  if(suggested||sourceRoot)void load();
  return ()=>element.close();
 },[]);
 useEffect(()=>{
  if(!preview)return;
  const timer=setTimeout(()=>setStale(true),Math.max(0,preview.expiresAt-Date.now()));
  return ()=>clearTimeout(timer);
 },[preview]);
 function apply(){return run(async()=>{
  if(!preview||!selected.length||stale)return;
  let result:LegacyResult;
  try{
   result=await api<LegacyResult>('/legacy-projects/apply',{method:'POST',body:json({previewId:preview.previewId,entryIds:selected})});
  }catch(reason){
   if(reason instanceof ApiError&&reason.code==='PREVIEW_STALE')setStale(true);
   throw reason;
  }
  onClose();await onApplied(result);
 });}
 function cancel(){return run(async()=>{
  if(suggested)await api('/legacy-projects/defer',{method:'POST',body:json({})});
  onClose();
 });}
 return <dialog className="modal legacy-dialog" ref={dialog} aria-label="接入旧版项目" onCancel={event=>{event.preventDefault();void cancel();}}>
  <div className="eyebrow">本机项目 · 在原位置使用</div><h2>接入旧版项目</h2>
  <p className="hint">请先保存学习内容，关闭旧页面并正常退出旧版。接入只更新项目列表，原文件留在原处。恢复草稿请使用原来的浏览器和地址。</p>
  {!suggested&&<><label htmlFor="legacy-root">旧程序目录</label><div className="path-input">
   <input id="legacy-root" value={path} disabled={busy} placeholder="包含 app-state 文件夹的目录" onChange={event=>changePath(event.target.value)}/>
   <FolderPicker purpose="legacy" value={path} disabled={busy} onError={setError} onChoose={changePath}/>
  </div></>}
  {preview&&<>
   {preview.keepOldRoot&&<p className="storage-alert">{preserveOldFolder}</p>}
   {!!preview.items.length&&<p className="storage-info">可接入 {preview.items.filter(item=>item.status==='ready'||item.status==='offline').length} 项，
    其中 {preview.items.filter(item=>item.status==='offline').length} 项需重新连接磁盘。冲突 {preview.items.filter(item=>item.status==='conflict').length} 项，将跳过。</p>}
   <div className="legacy-items">
    {!preview.items.length&&<p>旧清单为空。可从首页打开已有项目，选择包含 project.json 的文件夹。</p>}
    {preview.items.map(({entryId,project,status,reason})=><label key={entryId}>
     <input type="checkbox" disabled={busy||stale||(status!=='ready'&&status!=='offline')} checked={selected.includes(entryId)}
      onChange={event=>setSelected(event.target.checked?[...selected,entryId]:selected.filter(id=>id!==entryId))}/>
     <span><strong>{project.name}</strong><small>{project.rootPath}</small><span>{labels[status]}{reason&&` · ${reason}`}</span></span>
    </label>)}
   </div>
  </>}
  {busy&&<p role="status">正在处理…</p>}
  {(error||stale)&&<p className="storage-alert" role="alert">{error}{stale&&' 预览已失效，请重新预览。'}</p>}
  <div className="modal-actions">
   <button className="button" disabled={busy} onClick={cancel}>{suggested?'稍后处理':'取消'}</button>
   <button className="button" disabled={busy||(!suggested&&!path.trim())} onClick={load}>{preview?'重新预览':'预览接入'}</button>
   {preview&&<button className="button primary" disabled={busy||stale||!selected.length} onClick={apply}>接入所选 {selected.length} 项</button>}
  </div>
 </dialog>;
}
