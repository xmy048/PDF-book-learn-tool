import {useLayoutEffect,useRef,useState,type PointerEvent,type KeyboardEvent} from 'react';

const widthKey='zhiye-directory-width',minWidth=200,maxWidth=480;
function storedWidth(){try{const width=Number(localStorage.getItem(widthKey));return Number.isFinite(width)&&width>=minWidth?Math.min(maxWidth,Math.round(width)):null;}catch{return null;}}
type Gesture={pointerId:number;x:number;width:number;previous:number|null};

export function DirectoryResizer(){
 const handle=useRef<HTMLDivElement>(null),preferred=useRef(storedWidth()),gesture=useRef<Gesture|null>(null);
 const [range,setRange]=useState({width:215,max:maxWidth}),[dragging,setDragging]=useState(false);
 function elements(){const directory=handle.current!.parentElement!,workspace=directory.closest<HTMLElement>('.workspace')!;return {directory,workspace};}
 function limit(){
  const {workspace}=elements(),width=workspace.getBoundingClientRect().width;
  const available=window.innerWidth>=1100?width-(workspace.classList.contains('notes-hidden')?340:680):window.innerWidth*(window.innerWidth<=600?.85:.8);
  return Math.max(minWidth,Math.min(maxWidth,Math.floor(available)));
 }
 function measure(){const {directory}=elements(),width=Math.round(directory.getBoundingClientRect().width),max=limit();setRange(old=>old.width===width&&old.max===max?old:{width,max});}
 function apply(width:number|null){
  preferred.current=width;const {workspace}=elements();
  if(width===null)workspace.style.removeProperty('--directory-width');else workspace.style.setProperty('--directory-width',width+'px');
  measure();
 }
 function persist(){try{if(preferred.current!==null)localStorage.setItem(widthKey,String(preferred.current));}catch{}}
 useLayoutEffect(()=>{
  const {directory,workspace}=elements();apply(preferred.current);
  const observer=new ResizeObserver(measure);observer.observe(directory);observer.observe(workspace);
  return()=>{observer.disconnect();workspace.classList.remove('directory-resizing');};
 },[]);
 function finish(target:HTMLDivElement,cancel=false){
  const active=gesture.current;if(!active)return;gesture.current=null;
  if(cancel)apply(active.previous);else persist();
  setDragging(false);elements().workspace.classList.remove('directory-resizing');
  if(target.hasPointerCapture(active.pointerId))target.releasePointerCapture(active.pointerId);
 }
 function start(event:PointerEvent<HTMLDivElement>){
  if(event.button!==0||gesture.current)return;event.preventDefault();
  gesture.current={pointerId:event.pointerId,x:event.clientX,width:elements().directory.getBoundingClientRect().width,previous:preferred.current};
  event.currentTarget.setPointerCapture(event.pointerId);setDragging(true);elements().workspace.classList.add('directory-resizing');
 }
 function move(event:PointerEvent<HTMLDivElement>){
  const active=gesture.current;if(active?.pointerId!==event.pointerId)return;event.preventDefault();
  apply(Math.max(minWidth,Math.min(limit(),Math.round(active.width+event.clientX-active.x))));
 }
 function keydown(event:KeyboardEvent<HTMLDivElement>){
  if(event.key==='Escape'&&gesture.current){event.preventDefault();event.stopPropagation();finish(event.currentTarget,true);return;}
  if(gesture.current||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  event.preventDefault();event.stopPropagation();
  const width=elements().directory.getBoundingClientRect().width,max=limit();
  apply(event.key==='Home'?minWidth:event.key==='End'?max:Math.max(minWidth,Math.min(max,Math.round(width+(event.key==='ArrowLeft'?-10:10)))));persist();
 }
 return <div ref={handle} className={'directory-resizer'+(dragging?' is-resizing':'')} role="separator" tabIndex={0} aria-label="调整目录宽度" aria-orientation="vertical" aria-valuemin={minWidth} aria-valuemax={range.max} aria-valuenow={range.width} title="拖动调整目录宽度，也可用左右方向键微调" onFocus={measure} onKeyDown={keydown}
  onPointerDown={start} onPointerMove={move} onPointerUp={event=>{if(gesture.current?.pointerId===event.pointerId)finish(event.currentTarget);}} onPointerCancel={event=>{if(gesture.current?.pointerId===event.pointerId)finish(event.currentTarget,true);}} onLostPointerCapture={event=>{if(gesture.current?.pointerId===event.pointerId)finish(event.currentTarget,true);}}/>;
}
