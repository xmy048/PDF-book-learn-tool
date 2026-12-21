import {useState} from 'react';
import {X} from 'lucide-react';
import {projectApi,json} from '../../app/api-client';
import type {SectionDTO} from '../../../../../packages/shared/src';

export function RenameSectionDialog({projectId,section,onSaved,onClose,onError}:{projectId:string;section:SectionDTO;onSaved:(section:SectionDTO)=>void;onClose:()=>void;onError:(message:string)=>void}){
 const [title,setTitle]=useState(section.title),[saving,setSaving]=useState(false);
 async function save(){
  if(saving||!title.trim())return;
  setSaving(true);
  try{
   const updated=await projectApi(projectId)<SectionDTO>(`/sections/${section.id}`,{method:'PATCH',body:json({title:title.trim()})});
   onSaved(updated);onClose();
  }catch(error){onError(String(error));}finally{setSaving(false);}
 }
 return <div className="modal-backdrop"><form className="modal" role="dialog" aria-modal="true" aria-label="重命名目录" onSubmit={event=>{event.preventDefault();void save();}} onKeyDown={event=>{if(event.key==='Escape'&&!saving){event.preventDefault();event.stopPropagation();onClose();}}}>
  <div className="transfer-title"><h2>重命名目录</h2><button type="button" className="icon-button" aria-label="关闭重命名" disabled={saving} onClick={onClose}><X size={18}/></button></div>
  <label>目录名称<input autoFocus value={title} disabled={saving} onFocus={event=>event.currentTarget.select()} onChange={event=>setTitle(event.target.value)}/></label>
  <div className="modal-actions"><button type="button" className="button" disabled={saving} onClick={onClose}>取消</button><button type="submit" className="button primary" disabled={saving||!title.trim()}>{saving?'正在保存…':'保存名称'}</button></div>
 </form></div>;
}
