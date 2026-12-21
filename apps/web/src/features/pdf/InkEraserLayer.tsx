import {useEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import type {PDFViewer} from 'pdfjs-dist/web/pdf_viewer.mjs';
import type {InkEraseStroke} from './annotation-adapter';

export function InkEraserLayer({viewer,diameter,onErase,onError,onRegisterFlush}:{viewer:PDFViewer|null;diameter:number;onErase:(strokes:InkEraseStroke[])=>Promise<unknown>;onError:(message:string)=>void;onRegisterFlush:(flush:(()=>Promise<void>)|null)=>void}){
 const layer=useRef<HTMLDivElement>(null),gesture=useRef<{pointerId:number;strokes:InkEraseStroke[];diameter:number;lastPage:number|null}|null>(null),pending=useRef<Promise<void>|null>(null);
 const [cursor,setCursor]=useState<{x:number;y:number}|null>(null),[busy,setBusy]=useState(false);
 function sample(event:{clientX:number;clientY:number}){
  const bounds=layer.current?.getBoundingClientRect();if(bounds)setCursor({x:event.clientX-bounds.left,y:event.clientY-bounds.top});
  const active=gesture.current;if(!active||!viewer)return;
  const page=document.elementsFromPoint(event.clientX,event.clientY).map(element=>element.closest('.page')).find(element=>element&&viewer.container.contains(element));
  if(!page){active.lastPage=null;return;}
  const pageIndex=Number(page.getAttribute('data-page-number'))-1,pageView=viewer.getPageView(pageIndex),box=page.getBoundingClientRect();
  const [x,y]=pageView.viewport.convertToPdfPoint(event.clientX-box.left,event.clientY-box.top);
  const a=pageView.viewport.convertToPdfPoint(0,0),b=pageView.viewport.convertToPdfPoint(active.diameter/2,0),radius=Math.hypot(a[0]-b[0],a[1]-b[1]);
  if(active.lastPage!==pageIndex){active.strokes.push({pageIndex,points:[],radius});active.lastPage=pageIndex;}
  const points=active.strokes.at(-1)!.points,previous=points.at(-1);if(!previous||Math.hypot(x-previous.x,y-previous.y)>.1)points.push({x,y});
 }
 function finish():Promise<void>{
  const active=gesture.current;gesture.current=null;
  if(!active)return pending.current??Promise.resolve();
  const strokes=active.strokes.filter(stroke=>stroke.points.length);if(!strokes.length)return Promise.resolve();
  setBusy(true);
  const task=onErase(strokes).then(()=>{}).catch(error=>{onError(String(error));throw error;}).finally(()=>{pending.current=null;setBusy(false);});
  pending.current=task;return task;
 }
 useEffect(()=>{onRegisterFlush(finish);return()=>onRegisterFlush(null);});
 useEffect(()=>{const unload=(event:BeforeUnloadEvent)=>{if(gesture.current?.strokes.length||pending.current){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',unload);return()=>{gesture.current=null;window.removeEventListener('beforeunload',unload);};},[]);
 function start(event:ReactPointerEvent<HTMLDivElement>){
  if(event.button!==0||pending.current||gesture.current)return;event.preventDefault();event.stopPropagation();
  gesture.current={pointerId:event.pointerId,strokes:[],diameter,lastPage:null};event.currentTarget.setPointerCapture(event.pointerId);sample(event);
 }
 return <div className={'ink-eraser-layer'+(busy?' busy-erasing':'')} ref={layer} aria-label="局部擦除画笔批注" onPointerDown={start}
  onPointerMove={event=>{if(gesture.current&&gesture.current.pointerId!==event.pointerId)return;const points=event.nativeEvent.getCoalescedEvents?.();for(const point of points?.length?points:[event])sample(point);}}
  onPointerUp={event=>{if(gesture.current?.pointerId!==event.pointerId)return;sample(event);if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);void finish().catch(()=>{});}}
  onPointerCancel={event=>{if(gesture.current?.pointerId===event.pointerId){gesture.current=null;setCursor(null);}}} onPointerLeave={()=>{if(!gesture.current)setCursor(null);}}
  onWheel={event=>{if(!event.ctrlKey)viewer?.container.scrollBy({left:event.deltaX,top:event.deltaY});}}>
  {cursor&&<div className="ink-eraser-cursor" style={{left:cursor.x-diameter/2,top:cursor.y-diameter/2,width:diameter,height:diameter}}/>}
 </div>;
}
