import {Table,TableRow,TableView} from '@tiptap/extension-table';
import {mergeAttributes} from '@tiptap/core';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import type {EditorView,NodeView,ViewMutationRecord} from '@tiptap/pm/view';
import {TableMap} from '@tiptap/pm/tables';
import {closeHistory} from '@tiptap/pm/history';
import {resizeTableTo,validRowHeight,parseRowHeight,MIN_TABLE_COLUMN_WIDTH,MIN_TABLE_ROW_HEIGHT,MAX_TABLE_SIZE} from '../../../../../packages/shared/src/table-size';

type Dimensions={widths:number[];heights:number[]};
class DraggableTableView extends TableView{
 private overlay:HTMLDivElement;private corner:HTMLButtonElement;private observer:ResizeObserver;private frame=0;private cancelDrag:(()=>void)|null=null;private dead=false;
 constructor(node:ProseMirrorNode,minWidth:number,private view:EditorView,attrs:Record<string,any>,private getPos:()=>number|undefined){
  super(node,minWidth,view,attrs);this.dom.classList.add('note-resizable-table');
  this.overlay=document.createElement('div');this.overlay.className='note-table-resize-overlay';this.overlay.contentEditable='false';this.dom.append(this.overlay);
  this.corner=document.createElement('button');this.corner.type='button';this.corner.className='note-table-corner-resize';this.corner.contentEditable='false';this.corner.setAttribute('aria-label','拖动调整表格大小');this.corner.title='拖动右下角调整整张表格宽高；方向键每次调整 10 像素';this.corner.textContent='◢';this.dom.append(this.corner);
  this.corner.onpointerdown=event=>this.start(event,null);this.corner.onkeydown=event=>this.keyboard(event,null);
  this.observer=new ResizeObserver(()=>this.measureSoon());this.observer.observe(this.table);this.measureSoon();
 }
 private measureSoon(){cancelAnimationFrame(this.frame);this.frame=requestAnimationFrame(()=>this.measure());}
 private measure(){
  if(this.dead||!this.dom.isConnected)return;const wrap=this.dom.getBoundingClientRect(),box=this.table.getBoundingClientRect(),rows=Array.from(this.table.rows);
  const left=box.left-wrap.left+this.dom.scrollLeft,top=box.top-wrap.top+this.dom.scrollTop;
  this.overlay.style.cssText=`left:${left}px;top:${top}px;width:${box.width}px;height:${box.height}px`;
  while(this.overlay.children.length>rows.length)this.overlay.lastElementChild!.remove();
  rows.forEach((row,index)=>{
   let handle=this.overlay.children[index] as HTMLDivElement|undefined;
   if(!handle){handle=document.createElement('div');handle.className='note-table-row-resize';handle.tabIndex=0;handle.setAttribute('role','separator');handle.setAttribute('aria-orientation','horizontal');this.overlay.append(handle);}
   handle.setAttribute('aria-label',`调整第 ${index+1} 行高度`);handle.setAttribute('aria-valuenow',String(Math.round(row.getBoundingClientRect().height)));handle.setAttribute('aria-valuemin',String(MIN_TABLE_ROW_HEIGHT));handle.setAttribute('aria-valuemax',String(MAX_TABLE_SIZE));handle.title=`拖动调整第 ${index+1} 行高度；上下方向键每次调整 10 像素`;
   handle.style.top=row.getBoundingClientRect().bottom-box.top-3+'px';handle.onpointerdown=event=>this.start(event,index);handle.onkeydown=event=>this.keyboard(event,index);
  });
  this.corner.style.left=left+box.width-6+'px';this.corner.style.top=top+box.height-6+'px';
 }
 private dimensions():Dimensions{return {widths:Array.from(this.colgroup.children).map(col=>Math.max(MIN_TABLE_COLUMN_WIDTH,col.getBoundingClientRect().width)),heights:Array.from(this.table.rows).map(row=>row.getBoundingClientRect().height)};}
 private changed(initial:Dimensions,dx:number,dy:number,row:number|null):Dimensions{
  if(row===null)return resizeTableTo(initial.widths,initial.heights,initial.widths.reduce((s,n)=>s+n,0)+dx,initial.heights.reduce((s,n)=>s+n,0)+dy);
  return {widths:initial.widths,heights:initial.heights.map((height,i)=>i===row?Math.max(MIN_TABLE_ROW_HEIGHT,Math.min(MAX_TABLE_SIZE,Math.round(height+dy))):height)};
 }
 private start(event:PointerEvent,row:number|null){
  if(event.button!==0||!this.view.editable)return;event.preventDefault();event.stopPropagation();this.cancelDrag?.();
  const initial=this.dimensions(),node=this.node,rows=Array.from(this.table.rows),heightStyles=rows.map(row=>row.style.height),cols=Array.from(this.colgroup.children) as HTMLTableColElement[],colStyles=cols.map(col=>col.style.cssText),tableStyle=this.table.style.cssText,target=event.currentTarget as HTMLElement,controller=new AbortController();let latest=initial,moved=false;
  const restore=()=>{rows.forEach((row,i)=>row.style.height=heightStyles[i]);cols.forEach((col,i)=>col.style.cssText=colStyles[i]);this.table.style.cssText=tableStyle;};
  const finish=(commit:boolean)=>{
   controller.abort();this.cancelDrag=null;restore();if(target.hasPointerCapture(event.pointerId))target.releasePointerCapture(event.pointerId);this.dom.classList.remove('table-size-dragging');
   if(commit&&moved&&this.node===node)this.commit(latest,row);this.measureSoon();
  };
  const move=(next:PointerEvent)=>{
   if(next.pointerId!==event.pointerId)return;next.preventDefault();const dx=next.clientX-event.clientX,dy=next.clientY-event.clientY;moved ||=Math.abs(row===null?dx:0)+Math.abs(dy)>1;latest=this.changed(initial,dx,dy,row);
   if(row===null){cols.forEach((col,i)=>col.style.width=latest.widths[i]+'px');this.table.style.width=latest.widths.reduce((sum,n)=>sum+n,0)+'px';this.table.style.minWidth='';}
   rows.forEach((element,i)=>{if(row===null||row===i)element.style.height=latest.heights[i]+'px';});this.measureSoon();
  };
  this.cancelDrag=()=>finish(false);this.dom.classList.add('table-size-dragging');target.setPointerCapture(event.pointerId);
  const opts={signal:controller.signal};window.addEventListener('pointermove',move,{...opts,passive:false});window.addEventListener('pointerup',next=>{if(next.pointerId===event.pointerId)finish(true);},opts);window.addEventListener('pointercancel',()=>finish(false),opts);window.addEventListener('blur',()=>finish(false),opts);window.addEventListener('keydown',next=>{if(next.key==='Escape'){next.preventDefault();next.stopPropagation();finish(false);}},{...opts,capture:true});target.addEventListener('lostpointercapture',()=>finish(false),opts);
 }
 private commit(size:Dimensions,row:number|null,refocus=true){
  let pos:number|undefined;try{pos=this.getPos();}catch{return;}if(pos===undefined||!this.view.editable)return;
  const node=this.view.state.doc.nodeAt(pos);if(node!==this.node)return;const tr=closeHistory(this.view.state.tr),map=TableMap.get(node),start=pos+1;
  node.forEach((r,offset,index)=>{if(row===null||row===index)tr.setNodeMarkup(start+offset,undefined,{...r.attrs,height:Math.round(size.heights[index])});});
  if(row===null)for(const cellOffset of new Set(map.map)){const cell=node.nodeAt(cellOffset)!;const left=map.findCell(cellOffset).left;tr.setNodeMarkup(start+cellOffset,undefined,{...cell.attrs,colwidth:size.widths.slice(left,left+cell.attrs.colspan).map(Math.round)});}
  this.view.dispatch(tr);this.view.dispatch(closeHistory(this.view.state.tr).setMeta('addToHistory',false));if(refocus)this.view.focus();
 }
 private keyboard(event:KeyboardEvent,row:number|null){
  if(!this.view.editable||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)||row!==null&&!['ArrowUp','ArrowDown'].includes(event.key))return;event.preventDefault();event.stopPropagation();
  this.commit(this.changed(this.dimensions(),event.key==='ArrowLeft'?-10:event.key==='ArrowRight'?10:0,event.key==='ArrowUp'?-10:event.key==='ArrowDown'?10:0,row),row,false);
 }
 update(node:ProseMirrorNode){if(this.cancelDrag&&node!==this.node)this.cancelDrag();const result=super.update(node);if(result)this.measureSoon();return result;}
 stopEvent(event:Event){return !!(event.target instanceof Element&&event.target.closest('.note-table-row-resize,.note-table-corner-resize'));}
 destroy(){this.dead=true;this.cancelDrag?.();cancelAnimationFrame(this.frame);this.observer.disconnect();}
}

export const ResizableNoteTable=Table.extend({
 addNodeView(){return ({node,view,getPos,HTMLAttributes})=>new DraggableTableView(node,this.options.cellMinWidth,view,mergeAttributes(this.options.HTMLAttributes,HTMLAttributes),getPos);},
}).configure({resizable:true,cellMinWidth:MIN_TABLE_COLUMN_WIDTH});
export const SizedTableRow=TableRow.extend({
 addAttributes(){return {...this.parent?.(),height:{default:null,parseHTML:element=>parseRowHeight(element.style.height||element.getAttribute('height')||''),renderHTML:attrs=>validRowHeight(attrs.height)?{style:`height:${attrs.height}px`}:{}}};},
 addNodeView(){return ({node,HTMLAttributes}):NodeView=>{
  const dom=document.createElement('tr');let current=node;
  for(const [name,value] of Object.entries(mergeAttributes(this.options.HTMLAttributes,HTMLAttributes)))if(value!=null)dom.setAttribute(name,String(value));
  return {dom,contentDOM:dom,update(next){if(next.type!==current.type)return false;if(next.attrs.height!==current.attrs.height)dom.style.height=validRowHeight(next.attrs.height)?next.attrs.height+'px':'';current=next;return true;},
   // The closest row view owns these mutations; the parent table view is not
   // consulted. Keep drag previews out of the document until pointerup.
   ignoreMutation(mutation:ViewMutationRecord){return mutation.type==='attributes'&&mutation.target===dom&&mutation.attributeName==='style';},
  };
 };},
});
