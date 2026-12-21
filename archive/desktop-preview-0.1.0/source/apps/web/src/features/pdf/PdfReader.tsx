import {createPendingImages} from '../notes/pending-images';
import {useEffect,useRef,useState} from 'react';
import {getDocument,GlobalWorkerOptions,AnnotationEditorType,AnnotationEditorParamsType} from 'pdfjs-dist';
import {PDFViewer,PDFLinkService,EventBus,GenericL10n} from 'pdfjs-dist/web/pdf_viewer.mjs';
import 'pdfjs-dist/web/pdf_viewer.css';
import {ChevronLeft,ChevronRight,PanelLeftClose,PanelLeftOpen,PanelRightClose,PanelRightOpen,Highlighter,Type,Pencil,Eraser,MousePointer2,Save,RotateCw,Plus,Minus,BookOpen,FileText} from 'lucide-react';
import {SectionEditor} from '../outline/SectionEditor';
import {OutlineTree} from '../outline/OutlineTree';
import {RenameSectionDialog} from '../outline/RenameSectionDialog';
import {TransferPanel} from '../transfer/TransferPanel';
import {SearchDrawer} from '../search/SearchDrawer';
import {createIndexCoordinator} from '../search/index-coordinator';
import {NotePanel,type NotePanelActions} from '../notes/NotePanel';
import {screenToPdf,pdfToScreen} from './coordinates';
import {destinationTop,sectionAt} from './outline-location';
import {createAnnotationAdapter} from './annotation-adapter';
import {InkEraserLayer} from './InkEraserLayer';
import {DirectoryResizer} from './DirectoryResizer';
import {createPdfAutosaveCoordinator,mergeUncommittedFreeText} from './pdf-autosave';
import {projectApi,json} from '../../app/api-client';
import type {DocumentDTO,ProjectDTO,SectionDTO,Anchor,NoteDTO} from '../../../../../packages/shared/src';
GlobalWorkerOptions.workerSrc='/pdfjs/build/pdf.worker.min.mjs';
const layoutKey='zhiye-reader-panels';
type PdfDraftSnapshot={id:string;drafts:ReturnType<ReturnType<typeof createAnnotationAdapter>['serializeDrafts']>;sequence:number;mutationId:string};
type PdfPublishPayload={bytes:Uint8Array;document:DocumentDTO;mutationId:string};
function panelPreference(name:'directory'|'notes',fallback:boolean){try{const value=JSON.parse(localStorage.getItem(layoutKey)||'{}')[name];return typeof value==='boolean'?value:fallback;}catch{return fallback;}}
export function PdfReader({project,document:doc,onDocument,onError,onRegisterLeave}:{project:ProjectDTO;document:DocumentDTO;onDocument:(d:DocumentDTO)=>void;onError:(s:string)=>void;onRegisterLeave:(fn:(()=>Promise<void>)|null)=>void}){
 const [renamingSection,setRenamingSection]=useState<SectionDTO|null>(null),[noteContextReady,setNoteContextReady]=useState(false);
 const host=useRef<HTMLDivElement>(null),noteGutter=useRef<HTMLDivElement>(null),view=useRef<PDFViewer|null>(null),proxy=useRef<any>(null),bus=useRef<EventBus|null>(null);
 const [sections,setSections]=useState<SectionDTO[]>([]),[section,setSection]=useState<string|null>(null),[page,setPage]=useState(1),[total,setTotal]=useState(doc.pageCount),[ready,setReady]=useState(false),[sidebar,setSidebar]=useState(()=>window.innerWidth>=1100&&panelPreference('directory',true)),[notesVisible,setNotesVisible]=useState(()=>panelPreference('notes',true)),[tool,setTool]=useState(0),[status,setStatus]=useState('正在读取原文…');
 const sectionsRef=useRef(sections);sectionsRef.current=sections;const api=projectApi(project.projectId);const [regionRect,setRegionRect]=useState<{left:number;top:number;width:number;height:number}|null>(null);const regionDrag=useRef<{page:Element;startX:number;startY:number;box:DOMRect}|null>(null);const [showSectionEditor,setShowSectionEditor]=useState(false);const [showTransfer,setShowTransfer]=useState(false);const [showSearch,setShowSearch]=useState(false),[indexedPages,setIndexedPages]=useState(doc.indexedPages),[indexPaused,setIndexPaused]=useState(false);const indexer=useRef<ReturnType<typeof createIndexCoordinator>|null>(null);const [selectionAnchor,setSelectionAnchor]=useState<Anchor|null>(null);const captures=useRef(createPendingImages());const noteActions=useRef<NotePanelActions|null>(null),notesRef=useRef<NoteDTO[]>([]),sectionRef=useRef<string|null>(null);sectionRef.current=section;
 function drawNoteGutter(){
  const viewer=view.current,gutter=noteGutter.current;if(!viewer||!gutter)return;
  const bounds=gutter.getBoundingClientRect(),size=22,gap=3;
  const references:{top:number;note:NoteDTO;anchor:Anchor}[]=[];
  for(const page of viewer.getCachedPageViews()){
   const pageBounds=page.div.getBoundingClientRect();
   if(pageBounds.bottom<bounds.top||pageBounds.top>bounds.bottom)continue;
   for(const note of notesRef.current)for(const anchor of note.anchors){
    if(anchor.pageIndex!==page.id-1||!anchor.pdfRects.length)continue;
    const rect=pdfToScreen(anchor.pdfRects[0],page.viewport),y=pageBounds.top-bounds.top+rect.top;
    if(y+rect.height<0||y>bounds.height)continue;
    references.push({top:Math.max(2,Math.min(bounds.height-size-2,y+(rect.height-size)/2)),note,anchor});
   }
  }
  references.sort((a,b)=>a.top-b.top);
  const groups:{top:number;references:typeof references}[]=[];
  for(const reference of references){const last=groups.at(-1);if(last&&reference.top-last.top<size+gap)last.references.push(reference);else groups.push({top:reference.top,references:[reference]});}
  const existing=new Map(Array.from(gutter.children).map(child=>[(child as HTMLElement).dataset.key,child as HTMLElement]));
  for(const group of groups){
   const key=group.references.map(item=>item.anchor.id).sort().join('|'),notes=Array.from(new Map(group.references.map(item=>[item.note.id,item.note])).values());
   let control=existing.get(key);existing.delete(key);
   // Preserve focused controls during saves and scrolling; only recreate when
   // the group changes between a single note and a multi-note chooser.
   const multiple=notes.length>1;
   if(control&&((control.tagName==='SELECT')!==multiple)){control.remove();control=undefined;}
   if(!control){
    if(multiple){
     const select=window.document.createElement('select');select.className='note-anchor-chooser';select.setAttribute('aria-label','本处关联笔记');
     select.onchange=()=>{if(select.value)noteActions.current?.open(select.value);select.value='';};control=select;
    }else{
     const button=window.document.createElement('button');button.type='button';button.className='note-anchor-button';
     button.innerHTML='<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
     button.onmousedown=event=>event.preventDefault();control=button;
    }
    control.dataset.key=key;gutter.append(control);
   }
   control.style.top=group.top+'px';
   if(multiple){
    const select=control as HTMLSelectElement,signature=JSON.stringify(notes.map(note=>[note.id,note.title]));
    if(select.dataset.notes!==signature){const placeholder=new Option(String(notes.length),'');placeholder.disabled=true;select.replaceChildren(placeholder,...notes.map(note=>new Option(note.title,note.id)));select.value='';select.dataset.notes=signature;}
    select.title=`本处关联 ${notes.length} 篇笔记，点击选择`;
   }else{
    control.setAttribute('aria-label','查看笔记：'+notes[0].title);control.title='打开笔记：'+notes[0].title;control.onclick=()=>noteActions.current?.open(notes[0].id);
   }
  }
  for(const control of existing.values())control.remove();
 }
 function drawNoteOverlays(){
  const viewer=view.current;if(!viewer)return;
  for(const page of viewer.getCachedPageViews()){
   page.div.querySelector('.note-overlays')?.remove();
   const layer=window.document.createElement('div');layer.className='note-overlays';
   // Only passive tint belongs above the PDF. Interactive controls live in a
   // reserved gutter outside it, even when page margins are narrow or zoomed.
   for(const note of notesRef.current)for(const anchor of note.anchors.filter(item=>item.pageIndex===page.id-1))for(const pdfRect of anchor.pdfRects){
    const rect=pdfToScreen(pdfRect,page.viewport),mark=window.document.createElement('span');mark.className='note-anchor-mark';mark.setAttribute('aria-hidden','true');
    mark.style.cssText=`left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;layer.append(mark);
   }
   page.div.append(layer);
  }
  drawNoteGutter();
 }
 async function captureImage(anchor:Anchor){try{await captures.current.run(async()=>{const pv=view.current!.getPageView(anchor.pageIndex);const canvas=pv.div.querySelector('canvas');if(!canvas)throw Error('请等待该页绘制完成');const rect=pdfToScreen(anchor.pdfRects[0],pv.viewport);const output=window.document.createElement('canvas');const sx=canvas.width/pv.viewport.width,sy=canvas.height/pv.viewport.height;output.width=Math.max(1,Math.round(rect.width*sx));output.height=Math.max(1,Math.round(rect.height*sy));output.getContext('2d')!.drawImage(canvas,rect.left*sx,rect.top*sy,rect.width*sx,rect.height*sy,0,0,output.width,output.height);const blob=await new Promise<Blob>((yes,no)=>output.toBlob(b=>b?yes(b):no(Error('截图失败')),'image/png'));const form=new FormData();form.append('file',blob,'教材截图.png');const asset=await api<any>('/assets',{method:'POST',body:form});await noteActions.current?.createImage(anchor,{id:asset.id,url:`/api/projects/${project.projectId}/assets/${asset.id}`});setSelectionAnchor(null);});}catch(e){onError(String(e));}}
 function locateAnchor(anchor:Anchor){const v=view.current;if(!v)return;v.scrollPageIntoView({pageNumber:anchor.pageIndex+1,destArray:[null,{name:'XYZ'},anchor.pdfRects[0]?.x1??0,anchor.pdfRects[0]?.y2??null,null]});drawNoteOverlays();}
 function captureSelection():Anchor|null{
  if(tool!==0)return null;
  const selected=window.getSelection();if(!selected?.rangeCount||!selected.toString().trim())return null;
  const range=selected.getRangeAt(0),element=(node:Node)=>node.nodeType===Node.ELEMENT_NODE?node as Element:node.parentElement;
  const start=element(range.startContainer)?.closest('.page'),end=element(range.endContainer)?.closest('.page');
  if(!start||!host.current?.contains(start))return null;
  if(start!==end){onError('跨页引用请分段选择，再加入同一条笔记。');return null;}
  const index=Number(start.getAttribute('data-page-number'))-1,pageView=view.current!.getPageView(index),bounds=start.getBoundingClientRect();
  const rects=Array.from(range.getClientRects()).filter(r=>r.width>1&&r.height>1).map(r=>screenToPdf({left:r.left-bounds.left,top:r.top-bounds.top,width:r.width,height:r.height},pageView.viewport));
  const sectionId=sectionAt(sectionsRef.current,index,rects[0]?.y2),sectionTitle=sectionsRef.current.find(item=>item.id===sectionId)?.title;
  return rects.length?{id:crypto.randomUUID(),documentId:doc.id,pageIndex:index,kind:'text',quote:selected.toString(),pdfRects:rects,cropBox:pageView.pdfPage?.view,pageRotation:pageView.viewport.rotation,sectionId,sectionTitle}:null;
 }
 const adapter=useRef<ReturnType<typeof createAnnotationAdapter>|null>(null),docRef=useRef(doc);const [pdfStatus,setPdfStatus]=useState('PDF 无待写批注'),[pdfFailed,setPdfFailed]=useState(false),[color,setColor]=useState('#26765d'),[fontSize,setFontSize]=useState(12),[inkWidth,setInkWidth]=useState(2),[eraserSize,setEraserSize]=useState(24);const eraseFlush=useRef<(()=>Promise<void>)|null>(null);docRef.current=doc;
 const pdfQueue=useRef<ReturnType<typeof createPdfAutosaveCoordinator<PdfDraftSnapshot,PdfPublishPayload>>|null>(null),pdfReady=useRef<Promise<void>|null>(null),pdfSavedAt=useRef<string|null>(null);
 const saveTime=()=>new Date().toLocaleTimeString('zh-CN',{hour12:false});
 async function savePdf(){
  await pdfReady.current;
  await eraseFlush.current?.();await adapter.current?.finishPendingEdits();
  const queue=pdfQueue.current;if(!queue)return;
  await queue.flush();
  setPdfFailed(false);setPdfStatus(pdfSavedAt.current?`PDF 已写入 ${pdfSavedAt.current} · 已确认 ${saveTime()}`:`PDF 已确认 ${saveTime()}，无待写批注`);
 }
 async function saveAll(){
  // Both results stay visible, including when the other storage channel fails.
  const results=await Promise.allSettled([Promise.resolve().then(async()=>{await captures.current.flush();await noteActions.current?.flush();}),savePdf()]);
  const failures=results.flatMap(result=>result.status==='rejected'?[result.reason]:[]);
  if(failures.length){const message=failures.map(String).join('；');onError(message);throw Error(message);}
 }
 useEffect(()=>{let disposed=false,pagesReady=false;let loading:any;let draftTimer:ReturnType<typeof setInterval>|undefined;let unload:((event:BeforeUnloadEvent)=>void)|undefined;let queue:ReturnType<typeof createPdfAutosaveCoordinator<PdfDraftSnapshot,PdfPublishPayload>>|null=null;const container=host.current!;const eventBus=new EventBus();bus.current=eventBus;setNoteContextReady(false);setReady(false);setPdfFailed(false);setPdfStatus('PDF 无待写批注');pdfSavedAt.current=null;
  const link=new PDFLinkService({eventBus});const viewer=new PDFViewer({container,viewer:container.querySelector('.pdfViewer') as HTMLDivElement,eventBus,linkService:link,l10n:new GenericL10n('en-US'),annotationEditorMode:AnnotationEditorType.NONE,annotationEditorHighlightColors:'yellow=#FFFF98,green=#26765D,blue=#80EBFF,pink=#FFCBE6,red=#FF4F5F',removePageBorders:true,maxCanvasPixels:16*1024*1024,capCanvasAreaFactor:-1,enableDetailCanvas:true,imageResourcesPath:'/pdfjs/web/images/'});link.setViewer(viewer);view.current=viewer;
  eventBus.on('pagechanging',({pageNumber}:any)=>{setPage(pageNumber);setSection(sectionAt(sectionsRef.current,pageNumber-1));});
  eventBus.on('updateviewarea',({location}:any)=>{setSection(sectionAt(sectionsRef.current,location.pageNumber-1,location.top));});
  eventBus.on('pagesinit',()=>{adapter.current?.updateParam(AnnotationEditorParamsType.FREETEXT_SIZE,fontSize);adapter.current?.updateParam(AnnotationEditorParamsType.INK_THICKNESS,inkWidth);for(const type of [AnnotationEditorParamsType.FREETEXT_COLOR,AnnotationEditorParamsType.INK_COLOR,AnnotationEditorParamsType.HIGHLIGHT_COLOR])adapter.current?.updateParam(type,color);viewer.currentScaleValue='page-width';pagesReady=true;if(queue)setReady(true);setStatus('原文就绪');});
  eventBus.on('pagerendered',()=>{for(const p of viewer.getCachedPageViews()){if(Math.abs(p.id-viewer.currentPageNumber)>2)p.destroy();}drawNoteOverlays();});
  eventBus.on('textlayerrendered',()=>drawNoteOverlays());
  pdfReady.current=(async()=>{try{loading=getDocument({url:`/api/projects/${project.projectId}/documents/${doc.id}/file?revision=${doc.pdfRevision}`,cMapUrl:'/pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:'/pdfjs/standard_fonts/',wasmUrl:'/pdfjs/wasm/'});const pdf=await loading.promise;if(disposed)return;proxy.current=pdf;viewer.setDocument(pdf);link.setDocument(pdf);const annotations=createAnnotationAdapter(pdf,viewer,eventBus);adapter.current=annotations;setTotal(pdf.numPages);
   const baseline=JSON.stringify(annotations.serializeDrafts());
   const savedDraft=await api<any>(`/documents/${doc.id}/pdf-annotations`);if(disposed)return;
   let draftRevision=savedDraft.draftRevision,sequence=savedDraft.editSequence,acknowledgedSequence=savedDraft.acknowledgedSequence;
   const restored=savedDraft.editSequence>savedDraft.acknowledgedSequence;
   if(restored){await annotations.restoreDrafts(savedDraft.drafts);if(disposed)return;setPdfStatus('已恢复批注草稿，PDF 待写入');}
   let snapshot:PdfDraftSnapshot={id:JSON.stringify(annotations.serializeDrafts()),drafts:annotations.serializeDrafts(),sequence,mutationId:crypto.randomUUID()};
   const captureSnapshot=(finishEditing=false)=>{
    if(finishEditing)annotations.endEditing();
    let drafts=annotations.serializeDrafts();
    // PDF.js only adds a new FreeText editor to AnnotationStorage on commit.
    // Read the active text without committing it or disturbing its caret. The
    // eventual PDF export still commits through the annotation adapter.
    const active=(viewer as any)._layerProperties.annotationEditorUIManager?.getActive();
    if(active?.mode===AnnotationEditorType.FREETEXT&&active.isInEditMode()&&active.contentDiv){
     const div=active.contentDiv as HTMLElement;
     const value=div.innerText.replaceAll('\u00a0',' ').trimEnd();
     const width=active.width,height=active.height;
     const [parentWidth,parentHeight]=active.parentDimensions,box=active.div.getBoundingClientRect();
     let data:Record<string,unknown>|null=null;
     try{
      // Match PDF.js's dimension calculation for a not-yet-committed editor.
      const sameRotation=active.rotation%180===active.parentRotation%180;
      active.width=(sameRotation?box.width:box.height)/parentWidth;
      active.height=(sameRotation?box.height:box.width)/parentHeight;
      data=active.serialize(true);
     }finally{active.width=width;active.height=height;}
     if(!data||value!==data.value||active.serialize(false))drafts=mergeUncommittedFreeText(drafts,{editorId:active.id,annotationId:active.annotationElementId??null,pageIndex:active.pageIndex,value,data});
    }
    const id=JSON.stringify(drafts);if(id!==snapshot.id)snapshot={id,drafts,sequence:++sequence,mutationId:crypto.randomUUID()};return snapshot;
   };
   const draftRequests=new Map<string,{expectedDraftRevision:number;mutationId:string;editSequence:number}>();
   queue=createPdfAutosaveCoordinator<PdfDraftSnapshot,PdfPublishPayload>({
    initialDraftId:snapshot.id,initialPublishedId:baseline,
    captureLatest:()=>captureSnapshot(true),
    async saveDraft(value,{matchesPublished}){
     // Keep the request identity after a lost response: the server may already
     // have accepted it, and retrying must not create a revision conflict.
     // Cancelled edits match the acknowledged PDF, so their backup carries
     // its acknowledged sequence. Reload must not reapply these editor objects
     // as new annotations or manufacture a PDF revision merely to acknowledge.
     let request=draftRequests.get(value.mutationId);if(!request){request={expectedDraftRevision:draftRevision,mutationId:value.mutationId,editSequence:matchesPublished?acknowledgedSequence:value.sequence};draftRequests.set(value.mutationId,request);}
     const result=await api<any>(`/documents/${doc.id}/pdf-annotations`,{method:'PUT',body:json({...request,drafts:value.drafts})});
     draftRevision=result.draftRevision;draftRequests.delete(value.mutationId);
    },
    async prepare(){const document=docRef.current;const bytes=await annotations.exportDocument();return {bytes,document,mutationId:crypto.randomUUID()};},
    async publish(value,payload){
     const d=payload.document;const result=await api<any>(`/documents/${d.id}/save-pdf?expectedPdfRevision=${d.pdfRevision}&baseSha256=${d.currentSha256}&mutationId=${payload.mutationId}&sequence=${value.sequence}`,{method:'POST',headers:{'content-type':'application/pdf'},body:new Blob([payload.bytes as BlobPart])});
     acknowledgedSequence=result.acknowledgedDraftSequence;
     const updated={...docRef.current,pdfRevision:result.pdfRevision,currentSha256:result.currentSha256};docRef.current=updated;if(!disposed)onDocument(updated);
    },
    onState(state,error){
     if(disposed)return;
     if(state==='error'){setPdfFailed(true);setPdfStatus('PDF 保存失败，批注草稿保留 · 可重试');onError(String(error));return;}
     if(queue?.error){setPdfFailed(true);setPdfStatus(state==='draft-saved'?'PDF 保存失败 · 新批注已暂存，可重试':'PDF 保存失败，批注草稿保留 · 可重试');return;}
     setPdfFailed(false);
     if(state==='saving')setPdfStatus('正在写入 PDF…');
     else if(state==='saved'){pdfSavedAt.current=saveTime();setPdfStatus(`PDF 已写入 ${pdfSavedAt.current}`);}
     else if(state==='draft-saved')setPdfStatus(queue?.dirty?`批注已暂存 ${saveTime()}，PDF 待写入`:`PDF 无待写批注 · 草稿已同步 ${saveTime()}`);
     else setPdfStatus(`批注待自动保存${pdfSavedAt.current?` · 上次写入 ${pdfSavedAt.current}`:''}`);
    },
   });pdfQueue.current=queue;queue.enqueue(snapshot);if(restored&&snapshot.id===baseline)setPdfStatus('恢复草稿与 PDF 一致，无待写批注');if(pagesReady)setReady(true);
   draftTimer=setInterval(()=>{if(!disposed)queue?.enqueue(captureSnapshot());},700);
   // Browsers cannot await a PDF write while closing. Warn for pending edits;
   // recovery uses the last completed draft backup.
   unload=event=>{queue?.enqueue(captureSnapshot());if(queue?.dirty){event.preventDefault();event.returnValue='';}};
   window.addEventListener('beforeunload',unload);
   if(doc.importStatus!=='ready'){const outline=await pdf.getOutline();const flat:SectionDTO[]=[];let order=0;async function walk(items:any[],parentId:string|null){for(const item of items){const id=crypto.randomUUID();let destination=null;try{const dest=typeof item.dest==='string'?await pdf.getDestination(item.dest):item.dest;if(dest?.length){const pageIndex=typeof dest[0]==='number'?dest[0]:await pdf.getPageIndex(dest[0]);destination={pageIndex,topPdf:destinationTop(dest)};}}catch{}flat.push({id,documentId:doc.id,parentId,title:item.title,sourceTitle:item.title,order:order++,destination});await walk(item.items||[],id);}}await walk(outline||[],null);const updated=await api<DocumentDTO>(`/documents/${doc.id}/metadata`,{method:'PUT',body:json({validation:'ok',pageCount:pdf.numPages,outline:flat,pageLabels:await pdf.getPageLabels()??[]})});onDocument(updated);}
   const items=await api<SectionDTO[]>(`/documents/${doc.id}/sections`);if(!disposed){setSections(items);const saved=await api<any>(`/documents/${doc.id}/reading-state`);if(saved.pageIndex>=0){viewer.currentPageNumber=Math.min(saved.pageIndex+1,pdf.numPages);setPage(saved.pageIndex+1);}if(saved.sectionId)setSection(saved.sectionId);setNoteContextReady(true);indexer.current=createIndexCoordinator(pdf,doc.id,api,(n)=>setIndexedPages(n),i=>Math.abs(i+1-viewer.currentPageNumber)<=2);indexer.current.start().catch(e=>onError('原文索引暂停：'+String(e)));}
  }catch(e){if(!disposed){setStatus('原文读取失败');onError(String(e));}}})();
  container.addEventListener('scroll',drawNoteGutter,{passive:true});
  const resize=new ResizeObserver(()=>{if(viewer.pdfDocument&&viewer.currentScaleValue==='page-width')viewer.currentScaleValue='page-width';drawNoteGutter();});resize.observe(container);
  return()=>{disposed=true;indexer.current?.dispose();if(draftTimer)clearInterval(draftTimer);if(unload)window.removeEventListener('beforeunload',unload);queue?.dispose();if(pdfQueue.current===queue)pdfQueue.current=null;adapter.current=null;resize.disconnect();container.removeEventListener('scroll',drawNoteGutter);viewer.setDocument(null);loading?.destroy();view.current=null;proxy.current=null;};
 },[project.projectId,doc.id]);
 useEffect(()=>{if(!ready)return;const timer=setTimeout(()=>api(`/documents/${doc.id}/reading-state`,{method:'PUT',body:json({pageIndex:page-1,sectionId:sectionRef.current})}).catch(()=>{}),500);return()=>clearTimeout(timer);},[page,section,ready]);
 function navigate(s:SectionDTO){setSection(s.id);if(!s.destination)return;view.current?.scrollPageIntoView({pageNumber:s.destination.pageIndex+1,destArray:[null,{name:'XYZ'},null,s.destination.topPdf,null]});}
 useEffect(()=>{onRegisterLeave(saveAll);return()=>onRegisterLeave(null);});
 useEffect(()=>{
  const saveShortcut=(event:KeyboardEvent)=>{
   if(!(event.ctrlKey||event.metaKey)||event.altKey||(event.key.toLowerCase()!=='s'&&event.code!=='KeyS'))return;
   // App save owns this shortcut before editors/dialogs can stop propagation.
   // A physical-key fallback also covers Caps Lock and non-English layouts.
   event.preventDefault();event.stopPropagation();
   if(!event.repeat)void saveAll().catch(()=>{});
  };
  window.addEventListener('keydown',saveShortcut,true);
  return()=>window.removeEventListener('keydown',saveShortcut,true);
 });
 useEffect(()=>{
  const handler=(e:KeyboardEvent)=>{
   if(e.key==='Escape'&&!e.isComposing&&[9,15,100,101].includes(tool)){
    const target=e.target instanceof Element?e.target:null;
    if(showTransfer||showSectionEditor||showSearch||renamingSection||target?.closest('.notes-pane,[role="dialog"],dialog,.search-drawer'))return;
    e.preventDefault();regionDrag.current=null;setRegionRect(null);setSelectionAnchor(null);changeTool(0);return;
   }
   if((e.ctrlKey||e.metaKey)&&e.key==='f'){e.preventDefault();setShowSearch(true);}
  };
  window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler);
 });
 useEffect(()=>{try{localStorage.setItem(layoutKey,JSON.stringify({directory:sidebar,notes:notesVisible}));}catch{}},[sidebar,notesVisible]);
 useEffect(()=>{const onResize=()=>{if(window.innerWidth<1100)setSidebar(false);};window.addEventListener('resize',onResize);return()=>window.removeEventListener('resize',onResize);},[]);
 useEffect(()=>{
  if(!selectionAnchor)return;
  const dismiss=()=>setSelectionAnchor(null);
  const outside=(event:PointerEvent)=>{if(event.button===0&&!(event.target as Element).closest('.selection-toolbar'))dismiss();};
  const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')dismiss();};
  const container=host.current;
  window.document.addEventListener('pointerdown',outside);window.addEventListener('keydown',escape);window.addEventListener('resize',dismiss);container?.addEventListener('scroll',dismiss);
  return()=>{window.document.removeEventListener('pointerdown',outside);window.removeEventListener('keydown',escape);window.removeEventListener('resize',dismiss);container?.removeEventListener('scroll',dismiss);};
 },[selectionAnchor]);
 function changeTool(mode:number){if(!view.current)return;if(mode!==0)setSelectionAnchor(null);adapter.current?.endEditing();view.current.annotationEditorMode={mode:mode===100?0:mode===101?15:mode};setTool(mode);}
 function registerNoteActions(actions:NotePanelActions|null){noteActions.current=actions?{
  ...actions,
  create(anchor){setNotesVisible(true);return actions.create(anchor).catch(()=>{});},
  addAnchor(anchor){setNotesVisible(true);return actions.addAnchor(anchor).catch(()=>{});},
  open(id){setNotesVisible(true);return actions.open(id).catch(()=>{});},
  createImage(anchor,asset){setNotesVisible(true);return actions.createImage(anchor,asset).catch(()=>{});}
 }:null;}
 return <div className={'workspace '+(!sidebar?'directory-hidden ':'')+(!notesVisible?'notes-hidden':'')}><aside className="directory"><DirectoryResizer/><div className="directory-title">教材目录<button className="text-button" onClick={()=>setShowSectionEditor(true)}>编辑</button><span>{sections.length} 项</span><button className="icon-button" aria-label="收起目录" title="收起目录" onClick={()=>setSidebar(false)}><PanelLeftClose size={15}/></button></div><OutlineTree key={`${project.projectId}:${doc.id}`} projectId={project.projectId} documentId={doc.id} sections={sections} selectedId={section} onNavigate={navigate} onRename={setRenamingSection}/><div className="directory-bottom"><BookOpen size={15}/><span>{project.name}<small>项目数据独立保存</small></span></div></aside><main className="reader-pane"><div className="pane-resizer" role="separator" aria-label="调整原文与笔记宽度" aria-orientation="vertical" onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))return;const pane=e.currentTarget.parentElement!,workspace=pane.parentElement!,left=pane.getBoundingClientRect().left,right=workspace.getBoundingClientRect().right;const ratio=Math.max(.3,Math.min(.7,(e.clientX-left)/(right-left)));workspace.style.setProperty('--reader-share',ratio/(1-ratio)+'fr');}} onPointerUp={e=>e.currentTarget.releasePointerCapture(e.pointerId)}/><div className="pane-title reader-heading"><span><FileText size={15}/>原文 PDF</span><div className="reader-heading-actions"><button className="text-button" aria-label="切换目录栏" aria-expanded={sidebar} onClick={()=>setSidebar(!sidebar)}>{sidebar?<PanelLeftClose size={15}/>:<PanelLeftOpen size={15}/ >}{sidebar?'收起目录':'展开目录'}</button><button className="text-button" aria-label="切换笔记栏" aria-expanded={notesVisible} onClick={()=>setNotesVisible(!notesVisible)}>{notesVisible?<PanelRightClose size={15}/>:<PanelRightOpen size={15}/ >}{notesVisible?'收起笔记':'展开笔记'}</button><a className="text-button" href={`/api/projects/${project.projectId}/documents/${doc.id}/file?revision=0#page=${page}`} target="_blank" rel="noopener noreferrer" title="使用浏览器自带阅读器对照未修改的原文件">原文件对照</a><button className="text-button" onClick={()=>setShowSearch(true)}>搜索 Ctrl+F</button><button className="text-button" onClick={()=>setShowTransfer(true)}>导出 / 备份</button></div></div><div className="pdf-toolbar"><button className="button small" onClick={()=>{if(view.current)view.current.currentScaleValue='page-width';}}>适合宽度</button><button className="icon-button" aria-label="缩小" onClick={()=>view.current?.decreaseScale()}><Minus size={15}/></button><button className="icon-button" aria-label="放大" onClick={()=>view.current?.increaseScale()}><Plus size={15}/></button><button className="icon-button" aria-label="旋转" onClick={()=>{if(view.current)view.current.pagesRotation=(view.current.pagesRotation+90)%360;}}><RotateCw size={15}/></button><div className="page-control"><button className="icon-button" aria-label="上一页" onClick={()=>{if(view.current)view.current.currentPageNumber=Math.max(1,page-1);}}><ChevronLeft size={15}/></button><input aria-label="PDF 页码" type="number" min="1" max={total||1} value={page} onChange={e=>{const n=Number(e.target.value);if(view.current&&n>=1&&n<=total)view.current.currentPageNumber=n;}}/><span>/ {total||'…'}</span><button className="icon-button" aria-label="下一页" onClick={()=>{if(view.current)view.current.currentPageNumber=Math.min(total,page+1);}}><ChevronRight size={15}/></button></div></div><div className="annotation-toolbar">{[[0,'选择',MousePointer2],[9,'高亮',Highlighter],[3,'文字框',Type],[15,'画笔',Pencil],[101,'橡皮擦',Eraser]].map(([mode,label,Icon]:any)=><button key={mode} title={mode===0?'选择（Esc）':[9,15,101].includes(mode)?`${label}（Esc 返回选择）`:label} aria-keyshortcuts={mode===0?'Escape':undefined} className={'tool-button '+(tool===mode?'active':'')} disabled={!ready} onClick={()=>changeTool(mode)}><Icon size={14}/>{label}</button>)}<button title="框选图片（Esc 返回选择）" className={'tool-button '+(tool===100?'active':'')} onClick={()=>changeTool(100)}>框选图片</button>{tool===101&&<label className="annotation-param">大小<input aria-label="橡皮擦大小" type="number" min="4" max="100" value={eraserSize} onChange={e=>setEraserSize(Math.max(4,Math.min(100,Number(e.target.value)||4)))}/> px</label>}<input aria-label="批注颜色" className="color-input" type="color" value={color} onChange={e=>{setColor(e.target.value);for(const type of [AnnotationEditorParamsType.FREETEXT_COLOR,AnnotationEditorParamsType.INK_COLOR,AnnotationEditorParamsType.HIGHLIGHT_COLOR])adapter.current?.updateParam(type,e.target.value);}}/><label className="annotation-param">字号<input aria-label="批注字号" type="number" min="6" max="72" value={fontSize} onChange={e=>{const n=Math.max(6,Math.min(72,Number(e.target.value)));setFontSize(n);adapter.current?.updateParam(AnnotationEditorParamsType.FREETEXT_SIZE,n);}}/></label><label className="annotation-param">笔宽<input aria-label="画笔宽度" type="number" min="1" max="20" value={inkWidth} onChange={e=>{const n=Math.max(1,Math.min(20,Number(e.target.value)));setInkWidth(n);adapter.current?.updateParam(AnnotationEditorParamsType.INK_THICKNESS,n);}}/></label><button className="tool-button" onClick={()=>adapter.current?.action('delete')}>删除</button><button className="tool-button" onClick={()=>adapter.current?.action('undo')}>撤销</button><button className="tool-button" onClick={()=>adapter.current?.action('redo')}>重做</button><button className="button small" onClick={()=>{void saveAll().catch(()=>{});}} disabled={!ready}><Save size={13}/>保存 PDF</button></div><div className="pdf-stage" onContextMenu={event=>{if(!noteContextReady||(event.target as Element).closest('.selection-toolbar,.note-reference-gutter'))return;const anchor=captureSelection();setSelectionAnchor(anchor);if(anchor)event.preventDefault();}}>{tool===101&&<InkEraserLayer viewer={view.current} diameter={eraserSize} onErase={strokes=>adapter.current?.eraseInk(strokes)??Promise.resolve()} onError={onError} onRegisterFlush={flush=>eraseFlush.current=flush}/ >}{tool===100&&<div className="region-capture" onPointerDown={e=>{const page=window.document.elementsFromPoint(e.clientX,e.clientY).map(el=>el.closest('.page')).find(Boolean);if(!page)return;const box=e.currentTarget.getBoundingClientRect();regionDrag.current={page,startX:e.clientX,startY:e.clientY,box};e.currentTarget.setPointerCapture(e.pointerId);setRegionRect({left:e.clientX-box.left,top:e.clientY-box.top,width:0,height:0});}} onPointerMove={e=>{const d=regionDrag.current;if(!d)return;setRegionRect({left:Math.min(e.clientX,d.startX)-d.box.left,top:Math.min(e.clientY,d.startY)-d.box.top,width:Math.abs(e.clientX-d.startX),height:Math.abs(e.clientY-d.startY)});}} onPointerUp={async e=>{const drag=regionDrag.current;regionDrag.current=null;setRegionRect(null);if(!drag)return;const bounds=drag.page.getBoundingClientRect();const left=Math.max(bounds.left,Math.min(e.clientX,drag.startX)),top=Math.max(bounds.top,Math.min(e.clientY,drag.startY)),right=Math.min(bounds.right,Math.max(e.clientX,drag.startX)),bottom=Math.min(bounds.bottom,Math.max(e.clientY,drag.startY));if(right-left<5||bottom-top<5)return;const index=Number(drag.page.getAttribute('data-page-number'))-1,pv=view.current!.getPageView(index),pdfRect=screenToPdf({left:left-bounds.left,top:top-bounds.top,width:right-left,height:bottom-top},pv.viewport);const anchor:Anchor={id:crypto.randomUUID(),documentId:doc.id,pageIndex:index,kind:'region',quote:'教材图片 / 区域注解',pdfRects:[pdfRect],cropBox:pv.pdfPage?.view,pageRotation:pv.viewport.rotation,sectionId:sectionAt(sectionsRef.current,index,pdfRect.y2),sectionTitle:sectionsRef.current.find(item=>item.id===sectionAt(sectionsRef.current,index,pdfRect.y2))?.title};setSelectionAnchor(anchor);changeTool(0);}}>{regionRect&&<div className="region-box" style={regionRect}/>}</div>}{selectionAnchor&&<div className="selection-toolbar"><span>{selectionAnchor.quote.slice(0,24)}…</span><button onMouseDown={e=>e.preventDefault()} onClick={()=>{noteActions.current?.create(selectionAnchor);setSelectionAnchor(null);window.getSelection()?.removeAllRanges();}}>＋ 添加注解</button><button onMouseDown={e=>e.preventDefault()} onClick={()=>{noteActions.current?.addAnchor(selectionAnchor);setSelectionAnchor(null);}}>加入当前笔记</button>{selectionAnchor.kind==='region'&&<button onClick={()=>captureImage(selectionAnchor)}>截图并写笔记</button>}<button onClick={()=>setSelectionAnchor(null)}>×</button></div>}<div ref={noteGutter} className="note-reference-gutter" role="group" aria-label="原文关联笔记"/><div ref={host} className="pdf-container"><div className="pdfViewer"/></div></div><div className="reader-status"><span className="status-dot"/>{status} · {pdfStatus}{pdfFailed&&<button className="plain" onClick={()=>{void savePdf().catch(()=>{});}}>重试 PDF 保存</button>}<button className="plain" onClick={()=>{if(indexPaused)indexer.current?.resume();else indexer.current?.pause();setIndexPaused(!indexPaused);}}>索引 {indexedPages}/{total} {indexPaused?'继续':'暂停'}</button><span>PDF 第 {page} 页</span></div></main><NotePanel contextReady={noteContextReady} onSaveAll={saveAll} onCollapse={()=>setNotesVisible(false)} projectId={project.projectId} documentId={doc.id} sections={sections} sectionId={section} pageIndex={page-1} onLocate={locateAnchor} onError={onError} onNotes={n=>{notesRef.current=n;drawNoteOverlays();}} onActions={registerNoteActions}/>{renamingSection&&<RenameSectionDialog key={renamingSection.id} projectId={project.projectId} section={renamingSection} onSaved={updated=>setSections(current=>current.map(item=>item.id===updated.id?updated:item))} onClose={()=>setRenamingSection(null)} onError={onError}/>}{showSectionEditor&&<SectionEditor projectId={project.projectId} documentId={doc.id} sections={sections} currentPage={page} pageCount={total} onClose={()=>setShowSectionEditor(false)} onSaved={setSections} onError={onError}/>}{showTransfer&&<TransferPanel projectId={project.projectId} documentId={doc.id} sectionId={section} sections={sections} getSelection={()=>noteActions.current?.selected()??null} onClose={()=>setShowTransfer(false)} onError={onError} onFlush={async()=>{await captures.current.flush();await noteActions.current?.flush();}}/>}{showSearch&&<SearchDrawer projectId={project.projectId} documentId={doc.id} onClose={()=>setShowSearch(false)} onNote={id=>noteActions.current?.open(id)} onPage={index=>{if(view.current)view.current.currentPageNumber=index+1;}}/>}</div>;
}
