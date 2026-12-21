import {useRef,useState} from 'react';
import {ArrowUp,Folder,FolderOpen,X} from 'lucide-react';
import {suggestedPath,type FolderListing} from '../../../../packages/shared/src/app-storage';
import {api,json} from './api-client';
import './folder-picker.css';

type Props={purpose:'project'|'legacy'|'default';value:string;name?:string;disabled?:boolean;onChoose:(path:string,parent?:string)=>void;onError:(error:string)=>void};
export function FolderPicker({purpose,value,name,disabled,onChoose,onError}:Props){
 const dialog=useRef<HTMLDialogElement>(null);
 const [listing,setListing]=useState<FolderListing>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [hidden,setHidden]=useState(false),[filter,setFilter]=useState('');
 const list=useRef<HTMLDivElement>(null);
 const request=(path?:string)=>api<FolderListing>('/projects/folders',{method:'POST',body:json({path})});
 async function navigate(path?:string,initial=false){
  setBusy(true);setError('');
  try{
   const next=await request(path).catch(reason=>{if(initial&&path)return request();throw reason;});
   setListing(next);setFilter('');if(list.current)list.current.scrollTop=0;
  }catch(e){setError(e instanceof Error?e.message:'暂时无法打开这个位置');}
  finally{setBusy(false);}
 }
 async function choose(){
  setBusy(true);onError('');
  try{
   const result=await api<{path:string|null;browse?:boolean}>('/projects/pick-directory',{method:'POST',body:json({purpose})});
   if(result.path)onChoose(result.path);
   else if(result.browse){
    setListing(undefined);setHidden(false);setFilter('');dialog.current?.showModal();
    await navigate(value||undefined,true);
   }
  }catch(e){onError(e instanceof Error?e.message:'暂时无法选择文件夹');}
  finally{setBusy(false);}
 }
 function select(path:string,parent?:string){dialog.current?.close();onChoose(path,parent);}
 const child=listing&&name?suggestedPath({defaultProjectsDir:listing.path,separator:listing.separator},name):'';
 const folders=listing?.folders.filter(f=>(hidden||!f.name.startsWith('.'))&&f.name.toLowerCase().includes(filter.toLowerCase()));
 return <>
  <button type="button" className="button" disabled={disabled||busy} onClick={choose}><FolderOpen size={16}/>选择文件夹</button>
  <dialog ref={dialog} aria-label="浏览本机文件夹" className="folder-browser" onCancel={e=>e.stopPropagation()}>
   <header><strong>浏览本机文件夹</strong><button type="button" className="icon-button" aria-label="关闭文件夹选择" onClick={()=>dialog.current?.close()}><X size={18}/></button></header>
   <nav>{listing?.places.map(place=><button type="button" disabled={busy} key={place.path} onClick={()=>navigate(place.path)}>{place.name}</button>)}</nav>
   <div className="folder-current"><button className="button" type="button" disabled={busy||!listing?.parent} onClick={()=>navigate(listing?.parent??undefined)}><ArrowUp size={15}/>上一级</button><span>{listing?.path}</span></div>
   <div className="folder-tools"><input type="search" placeholder="筛选当前目录的文件夹" aria-label="筛选文件夹" value={filter} onChange={e=>setFilter(e.target.value)}/><label><input type="checkbox" checked={hidden} onChange={e=>setHidden(e.target.checked)}/>显示隐藏目录</label></div>
   <div ref={list} className="folder-items" aria-busy={busy}>
    {busy?<p>正在读取…</p>:folders?.length?folders.map(f=><button type="button" key={f.path} onClick={()=>navigate(f.path)}><Folder size={17}/>{f.name}</button>):<p>{filter?'没有匹配的文件夹':listing?.empty?'这是空文件夹':'没有可显示的子文件夹'}</p>}
   </div>
   {error&&<p role="alert" className="storage-alert">{error}</p>}
   {name!==undefined&&listing&&!listing.empty&&<p className="hint">此处已有内容。{child?'可新建子文件夹「'+name.trim()+'」，点击创建项目后生效。':'请选择空文件夹，或先填写有效的项目名称。'}</p>}
   <footer><button className="button" type="button" onClick={()=>dialog.current?.close()}>取消</button>
    {child&&listing&&<button type="button" className="button" disabled={busy||!!error} onClick={()=>select(child,listing.path)}>使用项目名新建子目录</button>}
    <button type="button" className="button primary" disabled={!listing||busy||!!error||(name!==undefined&&!listing.empty)} onClick={()=>listing&&select(listing.path)}>选择此文件夹</button>
   </footer>
  </dialog>
 </>;
}
