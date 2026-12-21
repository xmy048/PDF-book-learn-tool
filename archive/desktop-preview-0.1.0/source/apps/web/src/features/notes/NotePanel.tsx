import {useEffect,useRef,useState,useMemo,type ClipboardEvent,type KeyboardEvent} from 'react';
import {ArrowLeft,Plus,Trash2,BookOpen,PanelRightClose} from 'lucide-react';
import {RelationsPanel} from '../knowledge/RelationsPanel';
import {newMindMap} from '../knowledge/MindMapBlock';
import {sectionAt} from '../pdf/outline-location';
import {projectApi,json} from '../../app/api-client';
import {NoteEditor,type AppendReference} from './NoteEditor';
import {emptyContent,type NoteDTO,type SectionDTO,type Anchor} from '../../../../../packages/shared/src';
import {extractSearchText} from '../../../../../packages/shared/src/content';
import {createChapterIndex,appendReference} from '../../../../../packages/shared/src/chapters';

export type NotePanelActions={selected:()=>{noteId:string;chapterId:string|null}|null;create:(anchor?:Anchor)=>Promise<void>;addAnchor:(anchor:Anchor)=>Promise<void>;open:(noteId:string)=>Promise<void>;createImage:(anchor:Anchor,asset:{id:string;url:string})=>Promise<void>;flush:()=>Promise<void>};
type ImageAsset={id:string;url:string};
// PDF.js handles clipboard events on document. Keep note events local while
// allowing the target editor or input to perform its normal clipboard action.
function keepNoteClipboardLocal(event:ClipboardEvent<HTMLElement>){event.stopPropagation();}
// The PDF annotation manager also handles keys on window, including Backspace
// in contenteditable nodes. Let note controls and the browser handle those
// first, without sending them to the PDF. App save/search still use window.
function keepNoteKeyboardLocal(event:KeyboardEvent<HTMLElement>){
 if((event.ctrlKey||event.metaKey)&&['s','f'].includes(event.key.toLowerCase()))return;
 event.stopPropagation();
}
export function NotePanel({projectId,documentId,sections,sectionId,pageIndex,onLocate,onError,onNotes,onActions,onCollapse,onSaveAll,contextReady=true}:{projectId:string;documentId:string;sections:SectionDTO[];sectionId:string|null;pageIndex:number;selectionAnchor?:Anchor|null;onLocate:(a:Anchor)=>void;onError:(s:string)=>void;onNotes:(n:NoteDTO[])=>void;onActions:(actions:NotePanelActions|null)=>void;onCollapse?:()=>void;onSaveAll?:()=>Promise<void>;contextReady?:boolean}){
 const [notes,setNotes]=useState<NoteDTO[]>([]),[selected,setSelected]=useState<NoteDTO|null>(null),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(false);
 const [referenceFocus,setReferenceFocus]=useState<{noteId:string;token:string}|null>(null);
 const [mode,setMode]=useState<'page'|'section'|'all'>('section'),[view,setView]=useState<'notes'|'map'|'relations'>('notes');
 const flush=useRef<(()=>Promise<void>)|null>(null),append=useRef<AppendReference|null>(null),operations=useRef(Promise.resolve());
 const pending=useRef<{noteId:string;anchor:Anchor;image?:ImageAsset;resolve:()=>void;reject:(error:unknown)=>void}|null>(null);
 const current=useRef(selected);current.current=selected;const all=useRef(notes);all.current=notes;
 const chapters=useMemo(()=>createChapterIndex(sections),[sections]);
 const chapter=chapters.chapterFor(sectionId),chapterId=chapter?.id??null;
 const currentChapterId=useRef(chapterId);currentChapterId.current=chapterId;
 const chapterOf=(note:NoteDTO)=>chapters.chapterFor(note.sectionId)?.id??null;
 const selectedChapter=selected?chapters.chapterFor(selected.sectionId):null;
 const shownChapter=selectedChapter??chapter;
 const preference=(id:string|null)=>`zhiye-chapter-note:${projectId}:${documentId}:${id??'unassigned'}`;
 const api=projectApi(projectId);
 function publish(list:NoteDTO[]){all.current=list;setNotes(list);onNotes(list);}
 async function refresh(){const list=await api<NoteDTO[]>(`/documents/${documentId}/notes`);publish(list);return list;}
 const loading=useRef<Promise<NoteDTO[]>|null>(null),loadedRef=useRef(false);
 function loadNotes(){if(!loading.current)loading.current=refresh().then(list=>{loadedRef.current=true;setLoaded(true);return list;}).finally(()=>loading.current=null);return loading.current;}
 function preferred(group:string|null){const candidates=all.current.filter(note=>chapterOf(note)===group);let id:string|null=null;try{id=localStorage.getItem(preference(group));}catch{}return candidates.find(note=>note.id===id)??candidates.at(-1)??null;}
 function run(action:()=>Promise<void>,focusReference=false){const task=operations.current.then(async()=>{setBusy(true);setReferenceFocus(null);try{if(!loadedRef.current)await loadNotes();await action();if(focusReference&&current.current)setReferenceFocus({noteId:current.current.id,token:crypto.randomUUID()});}catch(error){onError(String(error));throw error;}finally{setBusy(false);}});operations.current=task.catch(()=>{});return task;}
 async function open(note:NoteDTO|null){await flush.current?.();setSelected(note);current.current=note;setView('notes');}
 async function switchView(next:'notes'|'map'|'relations'){setReferenceFocus(null);try{await flush.current?.();setView(next);}catch(error){onError('当前笔记未保存，编辑内容已保留。'+String(error));}}
 useEffect(()=>{void loadNotes().catch(error=>onError(String(error)));},[projectId,documentId]);
 useEffect(()=>{
  if(!loaded||!contextReady)return;
  if(chapterId===null){if(current.current&&chapterOf(current.current)!==null)void run(()=>open(null)).catch(()=>{});return;}
  if(current.current&&chapterOf(current.current)===chapterId)return;
  void run(async()=>{if(currentChapterId.current!==chapterId||current.current&&chapterOf(current.current)===chapterId)return;await open(preferred(chapterId));}).catch(()=>{});
 },[chapterId,loaded,contextReady]);
 useEffect(()=>{if(!selected)return;try{localStorage.setItem(preference(chapterOf(selected)),selected.id);}catch{}},[selected?.id,sections]);
 function origin(anchor:Anchor):Anchor{
  const id=anchor.sectionId??sectionAt(sections,anchor.pageIndex,anchor.pdfRects[0]?.y2);
  return {...anchor,sectionId:id,sectionTitle:anchor.sectionTitle??sections.find(section=>section.id===id)?.title??''};
 }
 async function makeNote(anchor?:Anchor,map=false,image?:ImageAsset){
  if(!contextReady)throw Error('教材目录正在加载，请稍候重试');
  await flush.current?.();const targetChapter=anchor?chapters.chapterFor(anchor.sectionId):chapter;
  const group=targetChapter?.id??null,count=all.current.filter(note=>chapterOf(note)===group).length;
  const now=new Date().toISOString();
  const note:NoteDTO={id:crypto.randomUUID(),documentId,sectionId:group,title:map?'本章知识导图':anchor?'学习笔记':`学习笔记${count?' '+(count+1):''}`,content:map?{type:'doc',content:[{type:'mindMap',attrs:{data:newMindMap()}}]}:anchor?appendReference({type:'doc',content:[]},anchor,image):emptyContent(),contentSchemaVersion:1,anchors:anchor?[anchor]:[],revision:0,createdAt:now,updatedAt:now,deletedAt:null};
  const result=await api<{note:NoteDTO}>(`/notes/${note.id}`,{method:'PUT',body:json({...note,noteId:note.id,expectedRevision:0,mutationId:crypto.randomUUID()})});
  await refresh();await open(result.note);
 }
 async function addReference(input:Anchor,image?:ImageAsset){
  if(!contextReady)throw Error('教材目录正在加载，请稍候重试');
  const anchor=origin(input),group=chapters.chapterFor(anchor.sectionId)?.id??null;
  const chosen=current.current&&chapterOf(current.current)===group?current.current:preferred(group);
  if(!chosen)return makeNote(anchor,false,image);
  if(chosen.id===current.current?.id&&append.current){await append.current(anchor,image);return;}
  await flush.current?.();
  const fresh=await api<NoteDTO>(`/notes/${chosen.id}`);
  await new Promise<void>((resolve,reject)=>{pending.current={noteId:fresh.id,anchor,image,resolve,reject};setSelected(fresh);current.current=fresh;setView('notes');});
 }
 function registerAppend(action:AppendReference|null){
  append.current=action;const task=pending.current;
  if(action&&task&&task.noteId===current.current?.id){pending.current=null;void action(task.anchor,task.image).then(task.resolve,task.reject);}
 }
 useEffect(()=>{onActions({
  selected:()=>current.current?{noteId:current.current.id,chapterId:chapterOf(current.current)}:null,
  create:anchor=>run(()=>anchor?addReference(anchor):makeNote(),!!anchor),
  addAnchor:anchor=>run(()=>addReference(anchor),true),
  createImage:(anchor,image)=>run(()=>addReference(anchor,image),true),
  open:id=>run(async()=>open(await api<NoteDTO>(`/notes/${id}`))),
  async flush(){await operations.current;await flush.current?.();}
 });return()=>onActions(null);});
 const visible=notes.filter(note=>mode==='all'||(mode==='page'?note.anchors.some(anchor=>anchor.pageIndex===pageIndex):chapterOf(note)===chapterId));
 const candidates=notes.filter(note=>chapterOf(note)===(selected?chapterOf(selected):chapterId));
 return <section className="notes-pane" onKeyDown={keepNoteKeyboardLocal} onPaste={keepNoteClipboardLocal} onCopy={keepNoteClipboardLocal} onCut={keepNoteClipboardLocal}>
  <div className="pane-title"><span>我的笔记 <span className="count-badge">{notes.length}</span></span><div className="note-heading-actions"><button className="text-button" disabled={busy||!contextReady||!loaded} onClick={()=>void run(()=>makeNote()).catch(()=>{})}><Plus size={14}/>新笔记</button>{onCollapse&&<button className="icon-button" aria-label="收起笔记" onClick={onCollapse}><PanelRightClose size={16}/></button>}</div></div>
  <div className="notes-heading"><span className="eyebrow">{shownChapter?'整章学习空间':'全书学习空间'}</span><h2>{shownChapter?.title||'原文旁的理解'}</h2><p>同章注解连续记录，也可创建多篇专题笔记。</p></div>
  <div className="note-tabs">{[['notes','笔记'],['map','思维导图'],['relations','知识关联']].map(([key,label])=><button key={key} disabled={busy} className={view===key?'active':''} onClick={()=>switchView(key as typeof view)}>{label}</button>)}</div>
  {busy&&<p className="hint note-operation">正在整理本章笔记…</p>}
  {view==='notes'&&(selected?<div className="note-edit-area" inert={busy}>
   <div className="chapter-note-select"><label>本章笔记<select aria-label="本章笔记" value={selected.id} disabled={busy} onChange={event=>{const id=event.target.value;void run(async()=>open(await api<NoteDTO>(`/notes/${id}`))).catch(()=>{});}}>{candidates.map(note=><option key={note.id} value={note.id}>{note.title||'未命名笔记'} · {note.anchors.length} 处引用</option>)}</select></label></div>
   <div className="note-back"><button className="text-button" onClick={()=>void run(()=>open(null)).catch(()=>{})}><ArrowLeft size={13}/>返回笔记列表</button><button className="icon-button" aria-label="删除笔记" onClick={()=>{if(!confirm('将笔记移入回收站？可以恢复。'))return;void run(async()=>{await flush.current?.();const note=await api<NoteDTO>(`/notes/${selected.id}`);await api(`/notes/${note.id}`,{method:'DELETE',body:json({expectedRevision:note.revision})});await refresh();await open(null);}).catch(()=>{});}}><Trash2 size={14}/></button></div>
   <NoteEditor focusAfterReference={!busy&&referenceFocus?.noteId===selected.id?referenceFocus.token:null} key={selected.id} note={selected} notes={notes} projectId={projectId} sections={sections} onLocate={onLocate} onAppend={registerAppend} onSaveAll={onSaveAll} onOpenNote={id=>void run(async()=>open(await api<NoteDTO>(`/notes/${id}`))).catch(()=>{})} onSaved={note=>{setSelected(old=>old?.id===note.id?note:old);if(current.current?.id===note.id)current.current=note;publish(all.current.map(item=>item.id===note.id?note:item));}} onError={onError} onFlush={fn=>flush.current=fn}/>
  </div>:<><div className="note-list-controls"><select aria-label="笔记范围" value={mode} onChange={event=>setMode(event.target.value as typeof mode)}><option value="section">本章</option><option value="page">当前页</option><option value="all">全书笔记</option></select><span>{visible.length} 篇</span></div><div className="note-list">{visible.map(note=><article key={note.id} className="note-card" onClick={()=>void run(()=>open(note)).catch(()=>{})}><div className="note-card-meta"><span>章节笔记 · {note.anchors.length} 处引用</span><span>{new Date(note.updatedAt).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})}</span></div><h3>{note.title||'未命名笔记'}</h3><p>{extractSearchText(note.content).slice(0,190)||'还没有正文，点击开始编辑…'}</p></article>)}{!visible.length&&<div className="empty-notes"><BookOpen size={32}/><p>本章还没有笔记</p><span>右键添加原文注解，或新建一篇笔记。</span></div>}</div></>)}
  {view==='map'&&<div className="map-list"><p className="hint">导图属于笔记，文字节点可以搜索和导出。</p><button className="button small" onClick={()=>void run(()=>makeNote(undefined,true)).catch(()=>{})}>＋ 新建本章导图</button>{notes.filter(note=>JSON.stringify(note.content).includes('"mindMap"')&&chapterOf(note)===chapterId).map(note=><button className="map-note-entry" key={note.id} onClick={()=>void run(()=>open(note)).catch(()=>{})}><strong>{note.title}</strong><span>打开并编辑导图 →</span></button>)}</div>}
  {view==='relations'&&<RelationsPanel projectId={projectId} notes={notes} selectedId={selected?.id} onOpen={id=>void run(async()=>open(await api<NoteDTO>(`/notes/${id}`))).catch(()=>{})} onError={onError}/>}
 </section>;
}
