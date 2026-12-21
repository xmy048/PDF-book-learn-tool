import {useEffect,useId,useMemo,useState} from 'react';
import {ChevronRight,Pencil} from 'lucide-react';
import type {SectionDTO} from '../../../../../packages/shared/src';
import './outline-tree.css';

function readCollapsed(key:string):Set<string>{
 try{
  const value=JSON.parse(localStorage.getItem(key)||'[]');
  return new Set(Array.isArray(value)?value.filter((id):id is string=>typeof id==='string'):[]);
 }catch{return new Set();}
}

export function OutlineTree({projectId,documentId,sections,selectedId,onNavigate,onRename}:{projectId:string;documentId:string;sections:SectionDTO[];selectedId:string|null;onNavigate:(section:SectionDTO)=>void;onRename:(section:SectionDTO)=>void}){
 const storageKey=`zhiye-outline-collapsed:${projectId}:${documentId}`;
 const [collapsed,setCollapsed]=useState(()=>readCollapsed(storageKey));
 const prefix=useId();
 const children=useMemo(()=>{
  const ids=new Set(sections.map(s=>s.id)),groups=new Map<string|null,SectionDTO[]>();
  for(const section of [...sections].sort((a,b)=>a.order-b.order)){
   const parent=section.parentId&&ids.has(section.parentId)?section.parentId:null;
   const siblings=groups.get(parent)??[];siblings.push(section);groups.set(parent,siblings);
  }
  return groups;
 },[sections]);
 useEffect(()=>{try{localStorage.setItem(storageKey,JSON.stringify([...collapsed]));}catch{}},[storageKey,collapsed]);
 function toggle(id:string){setCollapsed(previous=>{const next=new Set(previous);if(next.has(id))next.delete(id);else next.add(id);return next;});}
 function renderBranch(parentId:string|null,depth:number){
  return (children.get(parentId)??[]).map(section=>{
   const hasChildren=!!children.get(section.id)?.length,expanded=!collapsed.has(section.id),groupId=`${prefix}-${section.id}`;
   return <li key={section.id}>
    <div className={'outline-row '+(selectedId===section.id?'selected':'')} style={{paddingLeft:depth*12}}>
     {hasChildren?<button type="button" className="outline-toggle" aria-label={`${expanded?'收起':'展开'} ${section.title}`} title={expanded?'收起子目录':'展开子目录'} aria-expanded={expanded} aria-controls={groupId} onClick={()=>toggle(section.id)}><ChevronRight size={14} aria-hidden="true"/></button>:<span className="outline-toggle-spacer" aria-hidden="true"/>}
     <button type="button" className="outline-item" aria-current={selectedId===section.id?'location':undefined} onClick={()=>onNavigate(section)}><span>{section.title}</span>{section.destination&&<small>{section.destination.pageIndex+1}</small>}</button>
     <button type="button" className="outline-rename" aria-label={`重命名 ${section.title}`} title="重命名目录" onClick={()=>onRename(section)}><Pencil size={12} aria-hidden="true"/></button>
    </div>
    {hasChildren&&expanded&&<ul id={groupId}>{renderBranch(section.id,depth+1)}</ul>}
   </li>;
  });
 }
 return <nav className="outline-list outline-tree" aria-label="教材章节目录"><ul>{renderBranch(null,0)}</ul>{!sections.length&&<p className="hint">正在解析目录，或此 PDF 没有书签。</p>}</nav>;
}
