import {ParagraphIndentExtension} from './ParagraphIndent';
import {createPendingImages} from './pending-images';
import {MindMapExtension,NoteLinkExtension,NoteContext} from '../knowledge/MindMapBlock';
import {NoteToolbar} from './NoteToolbar';
import {ResizableNoteTable,SizedTableRow} from './ResizableTable';
import {FontSize} from './FontSize';
import {NoteStyle,TextColor} from './NoteStyle';
import {FormatPainter} from './FormatPainter';
import {NoteInlineCode} from './NoteInlineCode';
import {NoteOrderedList} from './NoteOrderedList';
import {NoteListItem} from './NoteListItem';
import {HeadingNumbering} from './HeadingNumbering';
import {normalizeHeadingNumbering} from '../../../../../packages/shared/src/heading-numbering';
import {EditableImageExtension,ImageProjectContext} from './EditableImageExtension';
import {SourceQuoteExtension,SourceQuoteContext} from './SourceQuote';
import {createChapterIndex,withSourceQuotes,appendReference} from '../../../../../packages/shared/src/chapters';
import {synchronizeReferences} from './source-references';
import {useEffect,useLayoutEffect,useRef,useState,useMemo} from 'react';
import {useEditor,EditorContent} from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';import {TableKit} from '@tiptap/extension-table';import Placeholder from '@tiptap/extension-placeholder';
import {Save} from 'lucide-react';
import {projectApi,json,ApiError} from '../../app/api-client';import {createSaveQueue} from './save-queue';import {draftStore} from './draft-store';
import type {NoteDTO,SectionDTO,Anchor} from '../../../../../packages/shared/src';
export type AppendReference=(anchor:Anchor,image?:{id:string;url:string})=>Promise<void>;
export function NoteEditor({projectId,note,sections,onSaved,onError,onFlush,onAddMap,notes=[],onOpenNote=()=>{},onLocate=()=>{},onAppend,onSaveAll,focusAfterReference}:{projectId:string;focusAfterReference?:string|null;note:NoteDTO;sections:SectionDTO[];onSaved:(note:NoteDTO)=>void;onError:(s:string)=>void;onFlush:(fn:(()=>Promise<void>)|null)=>void;onAddMap?:()=>void;notes?:NoteDTO[];onOpenNote?:(id:string)=>void;onLocate?:(anchor:Anchor)=>void;onAppend?:(fn:AppendReference|null)=>void;onSaveAll?:()=>Promise<void>}){
 const chapters=useMemo(()=>createChapterIndex(sections),[sections]);
 const [title,setTitle]=useState(note.title),[sectionId,setSectionId]=useState(chapters.chapterFor(note.sectionId)?.id??null),[status,setStatus]=useState('笔记已保存'),[lastSaved,setLastSaved]=useState(note.updatedAt),[manualSaving,setManualSaving]=useState(false),[recovery,setRecovery]=useState<any>(null),[conflict,setConflict]=useState<NoteDTO|null>(null);
 const latest=useRef({...note,content:withSourceQuotes(note,sections)}),knownNotes=useRef(notes);knownNotes.current=notes;
 const anchorHistory=useRef(new Map(note.anchors.map(anchor=>[anchor.id,anchor])));
 const inputRef=useRef<HTMLInputElement>(null),seq=useRef(0);const writer=useRef(crypto.randomUUID()),recovered=useRef<any>(null),draftWrites=useRef(Promise.resolve());const baseKey=`${projectId}/${note.documentId}/${note.id}`,key=baseKey+'/'+writer.current;const api=projectApi(projectId);
 const editorElement=useRef<HTMLDivElement>(null),metaElement=useRef<HTMLDivElement>(null);
 const queue=useRef<ReturnType<typeof createSaveQueue>|null>(null),draftTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const pendingImages=useRef(createPendingImages());
 const [saveMessage,setSaveMessage]=useState('');
 const editor=useEditor({extensions:[StarterKit.configure({code:false,orderedList:false,listItem:false,link:{openOnClick:false,protocols:['http','https','mailto']}}),NoteOrderedList,NoteListItem,ParagraphIndentExtension,HeadingNumbering,NoteInlineCode,FontSize,NoteStyle,TextColor,FormatPainter,EditableImageExtension,SourceQuoteExtension,TableKit.configure({table:false,tableRow:false}),ResizableNoteTable,SizedTableRow,MindMapExtension,NoteLinkExtension,Placeholder.configure({placeholder:'在原文引用下写解释，也可插入图片、代码和导图…'})],content:latest.current.content as any,onUpdate:({editor})=>{
  for(const anchor of latest.current.anchors)anchorHistory.current.set(anchor.id,anchor);
  const current=editor.getJSON() as any,result=synchronizeReferences(current,[...anchorHistory.current.values()],knownNotes.current.flatMap(item=>item.anchors),note.documentId);
  for(const anchor of result.anchors)anchorHistory.current.set(anchor.id,anchor);
  if(JSON.stringify(result.content)!==JSON.stringify(current))editor.commands.setContent(result.content as any,{emitUpdate:false});
  schedule(result);
 },immediatelyRender:false});
 useEffect(()=>setSectionId(chapters.chapterFor(latest.current.sectionId)?.id??null),[chapters]);
 // Reference operations keep the pane inert until their save finishes. Focus
 // only after the parent commits the unlocked pane, including newly mounted notes.
 useEffect(()=>{if(editor&&focusAfterReference)editor.commands.focus('end');},[editor,focusAfterReference]);
 useLayoutEffect(()=>{
  const root=editorElement.current!,bar=metaElement.current!;
  // Save feedback and narrow layouts can change the save bar's height. Keep
  // the sticky formatting toolbar immediately below its actual bottom edge.
  const measure=()=>root.style.setProperty('--editor-meta-height',bar.getBoundingClientRect().height+'px');
  measure();const observer=new ResizeObserver(measure);observer.observe(bar);return()=>observer.disconnect();
 },[]);
 function snapshot(){return {...latest.current,noteId:note.id,title:latest.current.title,sectionId:latest.current.sectionId};}
 function schedule(patch:Partial<NoteDTO>){latest.current={...latest.current,...patch};const input=snapshot();queue.current?.enqueue(input);seq.current++;clearTimeout(draftTimer.current);const sequence=seq.current;draftTimer.current=setTimeout(()=>{draftWrites.current=draftWrites.current.then(()=>draftStore.put(key,{input,sequence,baseRevision:queue.current?.revision,updatedAt:Date.now()})).then(()=>{}).catch(()=>setStatus('恢复草稿不可用，正在写入主存储'));},250);}
 useEffect(()=>{const q=createSaveQueue({revision:note.revision,send:async value=>{try{return await api(`/notes/${note.id}`,{method:'PUT',body:json(value)});}catch(e){if(e instanceof ApiError&&e.status===409){setConflict(await api(`/notes/${note.id}`));}throw e;}},onState:(s,e)=>{setStatus(({dirty:'有未保存修改',saving:'保存中…',saved:'笔记已保存',error:'保存失败，内容已保留'} as Record<string,string>)[s]);if(e)onError(String(e));},onSaved:(r,sequence)=>{latest.current.revision=r.note.revision;setLastSaved(r.note.updatedAt);onSaved(r.note);if(sequence===seq.current){clearTimeout(draftTimer.current);draftWrites.current=draftWrites.current.then(()=>draftStore.acknowledge(key,sequence)).then(async()=>{if(recovered.current){await draftStore.acknowledge(recovered.current.key,recovered.current.sequence);recovered.current=null;}}).catch(()=>{});}}});queue.current=q;onFlush(async()=>{await pendingImages.current.flush();await q.flush();});draftStore.latest(baseKey).then(d=>{if(d)setRecovery(d);}).catch(()=>{});const unload=(e:BeforeUnloadEvent)=>{if(q.dirty||pendingImages.current.size){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',unload);return()=>{window.removeEventListener('beforeunload',unload);clearTimeout(draftTimer.current);q.dispose();onFlush(null);};},[note.id]);
 useEffect(()=>{if(editor&&seq.current===0&&normalizeHeadingNumbering(note.content)!==note.content)schedule({content:editor.getJSON() as any});},[editor,note.id]);
 useEffect(()=>{
  if(!editor||!onAppend)return;
  onAppend(async(anchor,image)=>{
   await queue.current?.flush();
   const content=appendReference(editor.getJSON() as any,anchor,image);
   const anchors=latest.current.anchors.some(item=>item.id===anchor.id)?latest.current.anchors:[...latest.current.anchors,anchor];
   latest.current={...latest.current,anchors,content};
   editor.commands.setContent(content as any,{emitUpdate:false});
   schedule({content,anchors});
   await queue.current?.flush();
  });
  return()=>onAppend(null);
 },[editor,note.id]);
 async function saveImmediately(){
  if(manualSaving)return;setManualSaving(true);setSaveMessage('正在确认保存…');
  try{if(onSaveAll)await onSaveAll();else await queue.current?.flush();setSaveMessage(onSaveAll?'笔记和 PDF 已确认保存':'当前笔记已确认保存');}
  catch(error){setSaveMessage('部分内容保存失败，请查看提示并重试');onError(String(error));}
  finally{setManualSaving(false);}
 }
 async function upload(file:File){try{await pendingImages.current.run(async()=>{const form=new FormData();form.append('file',file);const asset=await api<any>('/assets',{method:'POST',body:form});editor?.chain().focus().setImage({src:`/api/projects/${projectId}/assets/${asset.id}`,alt:file.name,...{assetId:asset.id}}).run();});}catch(e){onError(String(e));}}
 return <div ref={editorElement} className="note-editor"><div ref={metaElement} className="editor-meta" aria-live="polite"><span><span className={'status-dot '+(status.includes('失败')?'error-dot':'')}/>{status}{lastSaved&&<time dateTime={lastSaved}>上次保存 {new Date(lastSaved).toLocaleTimeString('zh-CN',{hour12:false})}</time>}</span><button className="text-button" disabled={manualSaving} onClick={saveImmediately}><Save size={12}/>{manualSaving?'正在保存…':status.includes('失败')||saveMessage.includes('失败')?'重试保存':'立即保存'}</button>{saveMessage&&<span className="manual-save-result">{saveMessage}</span>}</div>
 {recovery&&<div className="recovery-box">找到未提交的恢复草稿<div><button onClick={()=>{recovered.current=recovery;const saved=recovery.input;latest.current={...latest.current,...saved};setTitle(saved.title);setSectionId(saved.sectionId);editor?.commands.setContent(saved.content);schedule(saved);setRecovery(null);}}>恢复草稿</button><button onClick={()=>{draftStore.acknowledge(recovery.key,recovery.sequence);setRecovery(null);}}>使用磁盘版本</button></div></div>}
 {conflict&&<div className="recovery-box" role="alert"><strong>其他窗口修改了这条笔记</strong><p>本地内容保留在编辑区。磁盘版本：{conflict.title}</p><button onClick={()=>{navigator.clipboard.writeText(editor?.getText()??'');}}>复制本地内容</button><button onClick={()=>{onSaved(conflict);setConflict(null);window.location.reload();}}>使用磁盘版本并重载</button></div>}
 <input className="note-title-input" aria-label="笔记标题" value={title} placeholder="给这条理解起个名字" onChange={e=>{setTitle(e.target.value);schedule({title:e.target.value});}}/>
 <select className="section-select" aria-label="笔记所属章节" value={sectionId??''} onChange={e=>{setSectionId(e.target.value||null);schedule({sectionId:e.target.value||null});}}><option value="">未归属笔记</option>{chapters.chapters.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select>
 <NoteToolbar editor={editor} notes={notes} currentNoteId={note.id} onInsertImage={()=>inputRef.current?.click()}/>
 <ImageProjectContext.Provider value={{projectId,onError,trackTask:action=>pendingImages.current.run(action)}}><SourceQuoteContext.Provider value={id=>{const anchor=latest.current.anchors.find(item=>item.id===id);if(anchor)onLocate(anchor);}}><NoteContext.Provider value={{notes,onOpen:onOpenNote}}><div onClick={e=>{const link=(e.target as Element).closest('[data-note-id]');if(link){e.preventDefault();onOpenNote(link.getAttribute('data-note-id')!);}}} onPaste={e=>{const image=Array.from(e.clipboardData.files).find(f=>f.type.startsWith('image/'));if(image){e.preventDefault();upload(image);}}}><EditorContent editor={editor}/></div></NoteContext.Provider></SourceQuoteContext.Provider></ImageProjectContext.Provider><input ref={inputRef} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f)upload(f);e.target.value='';}}/>
 </div>;
}
