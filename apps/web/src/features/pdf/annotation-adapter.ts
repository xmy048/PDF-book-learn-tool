import type {PDFDocumentProxy} from 'pdfjs-dist';
import type {PDFViewer,EventBus} from 'pdfjs-dist/web/pdf_viewer.mjs';
import {eraseInkPaths,type Point,type InkPaths} from './ink-erasing';
export type InkEraseStroke={pageIndex:number;points:Point[];radius:number};
type DraftEntry=[string,Record<string,unknown>];
/** All PDF.js-version-dependent editor access is confined to this adapter. */
export function createAnnotationAdapter(pdf:PDFDocumentProxy,viewer:PDFViewer,eventBus:EventBus){
 const native=viewer as any;const restored=new Set<string>();let pendingEdits:Promise<unknown>=Promise.resolve();
 async function eraseInk(strokes:InkEraseStroke[]){
  const manager=native._layerProperties.annotationEditorUIManager;
  if(!manager)return 0;manager.endCurrentEditing();manager.unselectAll();
  const changes:Array<{original:any;replacement:any|null}>=[];
  const layers=new Map<number,any>();
  for(const {pageIndex} of strokes){const layer=viewer.getPageView(pageIndex)?.annotationEditorLayer?.annotationEditorLayer;if(!layer)throw Error('请回到要擦除的 PDF 页面后重试');layers.set(pageIndex,layer);}
  // Prepare every affected editor before changing the document. One gesture is
  // one native undo command, including strokes from more than one page.
  try{for(const [pageIndex,layer] of layers){
   for(const original of [...manager.getEditors(pageIndex)]){
    if(original.editorType!=='ink'||original.deleted)continue;
    const data=original.serialize(true);if(!data?.paths)continue;
    let paths=data.paths as InkPaths,changed=false;
    for(const stroke of strokes.filter(stroke=>stroke.pageIndex===pageIndex)){
     const result=eraseInkPaths(paths,stroke.points,stroke.radius+Number(data.thickness??0)/2);paths=result.paths;changed ||=result.changed;
    }
    if(!changed)continue;
    let replacement:any=null;
    if(paths.points.length){
     replacement=await layer.deserialize({...data,paths,isCopy:false,id:null,annotationElementId:null,popupRef:null});
     if(!replacement)throw Error('无法创建局部擦除后的笔迹');
     // Adding a derived drawing normally creates its own undo entry. Its whole
     // lifecycle belongs to the gesture command below instead.
     replacement.onceAdded=()=>{replacement._isDraggable=true;};
    }
    changes.push({original,replacement});
   }
  }}catch(error){for(const {replacement} of changes)if(replacement){replacement.setParent(null);replacement.div?.remove();}throw error;}
  if(!changes.length)return 0;
  const cmd=()=>{for(const {original,replacement} of changes){original.remove();if(replacement)manager.rebuild(replacement);}};
  const undo=()=>{for(const {original,replacement} of changes){if(replacement)replacement.remove();manager.rebuild(original);}};
  manager.addCommands({cmd,undo,mustExec:true});return changes.length;
 }
 return {
  setTool(mode:number){viewer.annotationEditorMode={mode};},
  endEditing(){native._layerProperties.annotationEditorUIManager?.endCurrentEditing();},
  serializeDrafts():DraftEntry[]{const map=pdf.annotationStorage.serializable.map;if(!map)return [];return Array.from(map.entries()).map(([id,value])=>[String(id),JSON.parse(JSON.stringify(value,(_key,v)=>ArrayBuffer.isView(v)?Array.from(v as unknown as number[]):v))]);},
  async restoreDrafts(drafts:DraftEntry[]){
   // Keep unvisited pages in AnnotationStorage too: saveDocument serializes all
   // entries without requiring a canvas or editor layer on those pages.
   // Never reuse a prior session's native editor IDs, including tombstones:
   // the new UI manager allocates editor_0 again and would skip its storage.
   const pending=drafts.map(([,data])=>['pdfjs_internal_editor_recovered_'+crypto.randomUUID(),data] as DraftEntry);
   for(const [id,data]of pending)pdf.annotationStorage.setValue(id,data);
   const deleting=new Set<string>();
   const restorePage=async({pageNumber}:{pageNumber:number})=>{
    const page=viewer.getPageView(pageNumber-1),layer=page?.annotationEditorLayer?.annotationEditorLayer;
    if(!layer)return;
    const manager=native._layerProperties.annotationEditorUIManager;
    for(const [id,data]of pending){
     if(data.pageIndex!==pageNumber-1)continue;
     if(data.deleted){
      const annotation=(page as any).annotationLayer?.annotationLayer?.getEditableAnnotation(data.id);
      // Storage tombstones also need their native UI deletion state. Otherwise
      // switching into Ink mode can resurrect the original editable drawing.
      for(const original of [...manager.getEditors(pageNumber-1)])if(original.annotationElementId===data.id&&!original.deleted)original.remove();
      if(!manager.isDeletedAnnotationElement(data.id)&&annotation&&!deleting.has(id)){
       deleting.add(id);
       try{const original=await layer.deserialize(annotation);if(original){layer.addOrRebuild(original);original.remove();}}
       finally{deleting.delete(id);}
      }
      annotation?.hide();
      if(manager.isDeletedAnnotationElement(data.id))pdf.annotationStorage.remove(id);
      continue;
     }
     if(restored.has(id))continue;restored.add(id);
     try{
      // DrawingEditor.render moves copied outlines as well as its frame. Ink
      // recovery must keep its original PDF geometry, not use paste behavior.
      const editor=await layer.deserialize({...data,id:null,annotationElementId:null,isCopy:data.annotationType!==15});
      if(editor){
       const {x,y}=editor;editor.render();editor.x=x;editor.y=y;editor._isCopy=false;
       if(editor.editorType==='ink')editor.onceAdded=()=>{editor._isDraggable=true;};
       if(data.id){editor.annotationElementId=data.id;editor._initialData={...data,value:'',fontSize:0,color:[],position:[0,0]};(page as any).annotationLayer?.annotationLayer?.getEditableAnnotation(data.id)?.hide();}
       layer.addOrRebuild(editor);editor.fixAndSetPosition();pdf.annotationStorage.remove(id);
      }
     }catch{restored.delete(id);}
    }
   };
   eventBus.on('annotationeditorlayerrendered',restorePage);
   eventBus.on('editorsrendered',restorePage);
   for(const p of viewer.getCachedPageViews())await restorePage({pageNumber:p.id});
  },
  eraseInk(strokes:InkEraseStroke[]){const task=pendingEdits.then(()=>eraseInk(strokes));pendingEdits=task.catch(()=>{});return task;},
  async finishPendingEdits(){await pendingEdits;},
  async exportDocument(){await pendingEdits;native._layerProperties.annotationEditorUIManager?.endCurrentEditing();return pdf.saveDocument();},
  action(name:'undo'|'redo'|'delete'){eventBus.dispatch('editingaction',{source:viewer,name});},
  updateParam(type:number,value:unknown){native._layerProperties.annotationEditorUIManager?.updateParams(type,value);},
 };
}
