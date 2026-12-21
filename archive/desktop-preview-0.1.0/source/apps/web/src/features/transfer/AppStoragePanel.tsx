import {FolderPicker} from '../../app/FolderPicker';
import {useEffect,useRef,useState} from 'react';
import {Copy,RefreshCw} from 'lucide-react';
import type {AppCleanupResult,AppStorageReport} from '../../../../../packages/shared/src/app-storage';
import {api,json} from '../../app/api-client';

const locations=[['appRoot','程序目录'],['configDir','个人配置'],['registryFile','项目清单'],['logDir','日志目录'],['cacheDir','应用缓存']] as const;
export function size(bytes:number){
 const index=Math.min(4,Math.floor(Math.log(Math.max(1,bytes))/Math.log(1024)));
 return (bytes/1024**index).toLocaleString('zh-CN',{maximumFractionDigits:index===0?0:2})+' '+['B','KB','MB','GB','TB'][index];
}
export function LocationPath({path}:{path:string}){
 const text=useRef<HTMLSpanElement>(null),[feedback,setFeedback]=useState('');
 async function copy(){
  try{await navigator.clipboard.writeText(path);setFeedback('已复制');}
  catch{
   const range=document.createRange();range.selectNodeContents(text.current!);
   const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);
   setFeedback('请手动复制');
  }
 }
 return <div className="storage-path"><span ref={text}>{path}</span>
  <button className="text-button" onClick={copy}><Copy size={13}/>复制路径</button>
  {feedback&&<small role="status">{feedback}</small>}
 </div>;
}

export function AppStoragePanel({onLegacy}:{onLegacy?:()=>void}){
 const [report,setReport]=useState<AppStorageReport>(),[directory,setDirectory]=useState('');
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [selected,setSelected]=useState<string[]>([]);
 async function run(task:()=>Promise<void>){
  setBusy(true);setError('');setNotice('');
  try{await task();}catch(reason){setError(reason instanceof Error?reason.message:String(reason));}
  finally{setBusy(false);}
 }
 async function load(){
  setSelected([]);
  const next=await api<AppStorageReport>('/app-storage',{cache:'no-store'});
  setReport(next);setDirectory(next.defaultProjectsDir??'');
 }
 useEffect(()=>{void run(load);},[]);
 function save(defaultProjectsDir:string|null){return run(async()=>{
  await api('/app-storage/settings',{method:'PUT',body:json({defaultProjectsDir})});
  await load();setNotice('默认目录已更新，已有项目位置不变。');
 });}

 function clean(){return run(async()=>{
  if(!report||!selected.length)return;
  try{
   const result=await api<AppCleanupResult>('/app-storage/cleanup',{method:'POST',body:json({previewId:report.previewId,categories:selected})});
   setNotice(`已释放 ${size(result.removedBytes)}。`+result.skipped.map(item=>`跳过 ${item.count} 项：${item.reason}。`).join(''));
  }finally{setReport(undefined);await load();}
 });}
 const bytes=report?.items.reduce((sum,item)=>sum+(selected.includes(item.category)?item.bytes:0),0)??0;
 return <div className="storage app-storage" aria-busy={busy}>
  {busy&&<div role="status" className="storage-info">正在处理…</div>}
  {notice&&<div role="status" className="storage-info">{notice}</div>}
  {error&&<div role="alert" className="storage-alert">{error} <button className="text-button" disabled={busy} onClick={()=>run(load)}>重新扫描</button></div>}
  {report&&<fieldset disabled={busy}>
   {report.warnings.map((warning,index)=><p key={index} className="storage-alert">{warning}</p>)}
   <dl>{locations.map(([key,label])=><div key={key}><dt>{label}</dt><dd><LocationPath path={report[key]}/></dd></div>)}</dl>
   <label htmlFor="default-directory">新项目默认目录</label>
   <div className="path-input"><input id="default-directory" value={directory} placeholder="输入文件夹的完整路径" onChange={event=>setDirectory(event.target.value)}/>
    <FolderPicker purpose="default" value={directory} disabled={busy} onError={setError} onChoose={setDirectory}/>
   </div>
   <p className="hint">仅在新建学习项目时建议此位置，不会移动已有项目。</p>
   <div className="app-storage-actions">
    <button className="button small" disabled={!directory.trim()||directory===report.defaultProjectsDir} onClick={()=>save(directory)}>保存默认目录</button>
    <button className="text-button" onClick={()=>save(null)}>恢复系统建议</button>
   </div>
   <div className="storage-head"><div><span>可清理的应用缓存</span><strong>{size(report.bytes)}</strong></div>
    <button className="button small" onClick={()=>run(load)}><RefreshCw size={14}/>重新扫描</button>
   </div>
   {!report.items.length&&<p className="hint">目前没有可清理的缓存。</p>}
   {report.items.map(({category,bytes})=><label className="storage-consent" key={category}>
    <input type="checkbox" checked={selected.includes(category)} onChange={event=>setSelected(event.target.checked?[...selected,category]:selected.filter(item=>item!==category))}/>
    {category} · {size(bytes)}
   </label>)}
   <p className="hint">只清理所选应用缓存。项目资料、备份和浏览器草稿都会保留。</p>
   <div className="storage-footer">
    {onLegacy&&<button className="text-button" onClick={onLegacy}>接入旧版项目</button>}
    <span>预计释放 <b>{size(bytes)}</b></span>
    <button className="button primary" disabled={!selected.length} onClick={clean}>清理所选缓存</button>
   </div>
  </fieldset>}
 </div>;
}
