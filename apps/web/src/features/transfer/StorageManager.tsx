import {useEffect,useRef,useState} from 'react';
import {ChevronRight,HardDrive,RefreshCw,ShieldCheck,Trash2,X} from 'lucide-react';
import {projectApi,json} from '../../app/api-client';
import type {CleanupResult,StorageFile,StorageKind,StorageScan} from '../../../../../packages/shared/src/storage';
import './storage.css';

const categories=[['backups','历史备份','#27755d'],['database','笔记数据库','#5796c2'],['pdf','教材与批注 PDF','#d6a05a'],['assets','图片附件','#8979b8'],['exports','历史导出','#57b6ae'],['temporary','临时文件','#cf8176'],['other','其他文件','#9da9a1']] as const;
const groups:[StorageKind,string,string][]=[
 ['automatic','过期自动备份','仅列出超过保留份数的自动备份。'],
 ['export','历史导出','只清理项目中的 Word 和 ZIP 副本，已下载到其他位置的文件仍保留。'],
 ['temporary','过期临时文件','仅包含服务启动前已存在、超过 24 小时且未在使用的导入或压缩残留文件。'],
 ['manual','手动备份','逐份选择。没有自动备份时，保留最新一份手动备份。'],
];
function size(n:number){
 const i=Math.min(4,Math.floor(Math.log(Math.max(1,n))/Math.log(1024)));
 return (n/1024**i).toLocaleString('zh-CN',{maximumFractionDigits:i===0?0:2})+' '+['B','KB','MB','GB','TB'][i];
}
const total=(files:StorageFile[])=>files.reduce((sum,f)=>sum+f.bytes,0);
const message=(e:unknown)=>e instanceof Error?e.message:String(e);
function FileInfo({file:f}:{file:StorageFile}){
 return <><span><strong>{f.label}</strong><small>{new Date(f.date).toLocaleString('zh-CN')} {f.label!==f.name&&' · '+f.name}</small></span><span>{size(f.bytes)}</span></>;
}
export function StorageManager({projectId,onChange}:{projectId:string;onChange?:()=>Promise<void>}){
 const client=projectApi(projectId),section=useRef<HTMLDivElement>(null);
 const [scan,setScan]=useState<StorageScan>(),[busy,setBusy]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [keep,setKeep]=useState(''),[ids,setIds]=useState<string[]>([]),[preview,setPreview]=useState(false),[manual,setManual]=useState(false);
 function reset(){setIds([]);setManual(false);setPreview(false);}
 function top(){section.current?.closest('.modal')?.scrollTo({top:0});}
 async function load(){
  reset();const next=await client<StorageScan>('/storage',{cache:'no-store'});setScan(next);setKeep(String(next.keep));
 }
 async function run(label:string,action:()=>Promise<void>){
  setBusy(label);setError('');setNotice('');
  try{await action();}catch(e){setError(message(e));}finally{setBusy('');top();}
 }
 function refresh(){return run('正在扫描文件…',load);}
 useEffect(()=>{void refresh();},[projectId]);
 async function save(){
  if(!scan)return;
  await client('/settings',{method:'PUT',body:json({enabled:scan.enabled,keep:Number(keep)})});
  setNotice(`自动备份保留数量已改为 ${keep} 份。`);await load();await onChange?.();
 }
 async function clean(){
  try{
   const result=await client<CleanupResult>('/storage/cleanup',{method:'POST',body:json({ids,manual,confirm:true})});
   setNotice(`已清理 ${result.count} 个文件，共 ${size(result.bytes)}。`);
   if(result.failed.length)setError('以下文件清理失败，请检查文件是否被占用。'+result.failed.join('、'));
  }finally{reset();setScan(undefined);await load();await onChange?.();}
 }
 const selected=scan?.files.filter(f=>ids.includes(f.id))??[],hasManual=selected.some(f=>f.kind==='manual');
 const changed=Number(keep)!==scan?.keep,valid=Number.isInteger(Number(keep))&&Number(keep)>=1&&Number(keep)<=30;
 return <div className="storage" ref={section} aria-busy={!!busy}>
  {busy&&<div role="status" className="storage-info">{busy}</div>}
  {notice&&<div role="status" className="storage-info">{notice}</div>}
  {error&&<div role="alert" className="storage-alert">{error} <button className="text-button" disabled={!!busy} onClick={refresh}>重新扫描</button></div>}
  {scan&&<fieldset disabled={!!busy}>
   {preview?<>
    <h3>确认清理 · {scan.name}</h3>
    <p className="storage-alert">以下 {selected.length} 个文件将永久删除，共 {size(total(selected))}。相关下载记录也会移除，无法从回收站恢复。</p>
    <div className="storage-files">{selected.map(f=><div className="storage-row" key={f.id}><em>{groups.find(g=>g[0]===f.kind)?.[1]}</em><FileInfo file={f}/></div>)}</div>
    {hasManual&&<label className="storage-consent"><input type="checkbox" checked={manual} onChange={e=>setManual(e.target.checked)}/>我确认永久删除所选手动备份</label>}
    <div className="modal-actions"><button className="button" onClick={()=>{setPreview(false);setManual(false);}}>返回选择</button><button className="button storage-danger" disabled={hasManual&&!manual} onClick={()=>run('正在核对并清理…',clean)}>确认永久删除</button></div>
   </>:<>
    <div className="storage-head"><div><span>{scan.name} · 项目占用</span><strong>{size(scan.total)}</strong></div><button className="button small" onClick={refresh}><RefreshCw size={14}/>重新扫描</button></div>
    <div className="storage-meter" aria-hidden="true">{categories.map(([k,,color])=><span key={k} style={{backgroundColor:color,flexGrow:scan.sizes[k]}}/>)}</div>
    <div className="storage-legend">{categories.map(([k,label,color])=><div key={k}><i style={{backgroundColor:color}}/>{label}<b>{size(scan.sizes[k])}</b></div>)}</div>
    <div className="storage-loc"><HardDrive size={14}/>{scan.root}</div>
    {scan.skipped>0&&<small>已跳过 {scan.skipped} 个链接或不可统计的条目。</small>}
    <div className="storage-policy"><div><strong>自动备份{!scan.enabled&&'（已关闭）'}</strong><small>已有自动 {scan.automaticCount} 份 · 手动 {scan.manualCount} 份</small></div>
     <label>保留<input aria-label="自动备份保留份数" type="number" min={1} max={30} value={keep} onChange={e=>setKeep(e.target.value)}/>份</label>
     <button className="button small" disabled={!changed||!valid} onClick={()=>run('正在保存…',save)}>保存设置</button>
    </div>
    {changed&&<p className="storage-alert">{!valid?'请输入 1 至 30 的整数。':'保存后将重新扫描。启用自动备份时，下次自动备份成功后会删除超出保留数量的旧自动备份。'}</p>}
    <h3>选择要清理的文件</h3>
    {groups.map(([kind,label,help])=>{
     const files=scan.files.filter(f=>f.kind===kind),chosen=files.filter(f=>ids.includes(f.id));
     return <details key={kind} className="storage-group"><summary><ChevronRight size={15}/>{label}<span>{chosen.length?`已选 ${chosen.length} / `:''}{files.length} 个 · {size(total(files))}</span></summary>
      <div className="storage-help"><small>{help}</small>{!!files.length&&kind!=='manual'&&<button className="text-button" onClick={()=>setIds(chosen.length===files.length?ids.filter(id=>!files.some(f=>f.id===id)):[...new Set([...ids,...files.map(f=>f.id)])])}>{chosen.length===files.length?'取消全选':'全选'}</button>}</div>
      <div className="storage-files">{files.map(f=><label className="storage-row" key={f.id}><input type="checkbox" checked={ids.includes(f.id)} onChange={e=>setIds(e.target.checked?[...ids,f.id]:ids.filter(id=>id!==f.id))}/><FileInfo file={f}/></label>)}</div>
     </details>;
    })}
    <p className="storage-safe"><ShieldCheck size={15}/>笔记数据库、教材、批注和图片附件始终保留。</p>
    {selected.length>1000&&<p className="storage-alert">每次最多清理 1000 个文件，请分批选择。</p>}
    <div className="storage-footer"><span>已选 {selected.length} 个文件 · 预计释放 <b>{size(total(selected))}</b></span><button className="button primary" disabled={!selected.length||changed||selected.length>1000} onClick={()=>{setPreview(true);top();}}><Trash2 size={15}/>预览清理</button></div>
   </>}
  </fieldset>}
 </div>;
}
export function StorageDialog({projectId,onClose}:{projectId:string;onClose:()=>void}){
 return <div className="modal-backdrop"><section className="modal transfer-modal" role="dialog" aria-label="存储管理"><header className="transfer-title"><h2>存储管理</h2><button className="icon-button" aria-label="关闭存储管理" onClick={onClose}><X size={19}/></button></header><StorageManager projectId={projectId}/></section></div>;
}
