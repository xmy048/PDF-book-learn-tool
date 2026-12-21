import {useEffect,useLayoutEffect,useRef,useState,type KeyboardEvent,type PointerEvent as ReactPointerEvent} from 'react';
import {createPortal} from 'react-dom';
import {X,ZoomIn,ZoomOut,Maximize,Scan} from 'lucide-react';
import type {ImageSize} from './image-geometry';
import {fitImageScale,clampImagePan,zoomImagePreview,type ImagePreviewView} from './image-preview-geometry';
import './image-preview.css';

type View=ImagePreviewView&{mode:'fit'|'custom'};
export function ImagePreview({src,originalSrc,alt,onClose,returnFocus}:{src:string;originalSrc?:string;alt:string;onClose:()=>void;returnFocus:HTMLElement|null}){
 const dialog=useRef<HTMLDialogElement>(null),stage=useRef<HTMLDivElement>(null),picture=useRef<HTMLImageElement>(null);
 const [original,setOriginal]=useState(false),[size,setSize]=useState<ImageSize|null>(null),[area,setArea]=useState<ImageSize>({width:1,height:1}),[failed,setFailed]=useState(false);
 const [view,setView]=useState<View>({scale:1,x:0,y:0,mode:'fit'}),drag=useRef<{id:number;x:number;y:number;view:View}|null>(null);
 const current=useRef({size,area,view});current.current={size,area,view};
 // ProseMirror may focus its editor while handling an icon click. Restore the
 // explicit preview button, rather than whichever element was active at mount.
 const opener=useRef(returnFocus);
 const source=original&&originalSrc?originalSrc:src;
 useLayoutEffect(()=>{
  const modal=dialog.current!,overflow=document.body.style.overflow;
  modal.showModal();document.body.style.overflow='hidden';
  return()=>{modal.close();document.body.style.overflow=overflow;if(opener.current?.isConnected)opener.current.focus({preventScroll:true});};
 },[]);
 useEffect(()=>{
  const element=stage.current!;
  const observer=new ResizeObserver(()=>{
   const box=element.getBoundingClientRect();if(!box.width||!box.height)return;
   const next={width:Math.max(1,box.width-32),height:Math.max(1,box.height-32)};setArea(next);
   const image=current.current.size;if(image)setView(old=>old.mode==='fit'?{scale:fitImageScale(image,next),x:0,y:0,mode:'fit'}:{...old,...clampImagePan(old,old.scale,image,next)});
  });observer.observe(element);
  const wheel=(event:WheelEvent)=>{event.preventDefault();event.stopPropagation();const {size,area,view}=current.current;if(!size)return;const box=element.getBoundingClientRect(),ratio=Math.exp(Math.max(-.5,Math.min(.5,-event.deltaY*.0015)));setView({...zoomImagePreview(view,view.scale*ratio,{x:event.clientX-box.left-box.width/2,y:event.clientY-box.top-box.height/2},size,area),mode:'custom'});};
  element.addEventListener('wheel',wheel,{passive:false});
  return()=>{observer.disconnect();element.removeEventListener('wheel',wheel);};
 },[]);
 function loaded(image:HTMLImageElement){
  if(!image.naturalWidth||!image.naturalHeight)return;
  const next={width:image.naturalWidth,height:image.naturalHeight};setSize(next);setFailed(false);setView({scale:fitImageScale(next,current.current.area),x:0,y:0,mode:'fit'});
 }
 useLayoutEffect(()=>{drag.current=null;const image=picture.current!;if(image.complete&&image.naturalWidth)loaded(image);else{setSize(null);setFailed(image.complete&&!!image.currentSrc&&!image.naturalWidth);}},[source]);
 function fit(){if(size)setView({scale:fitImageScale(size,area),x:0,y:0,mode:'fit'});}
 function zoom(scale:number){if(size)setView(old=>({...zoomImagePreview(old,scale,{x:0,y:0},size,area),mode:'custom'}));}
 function originalSize(){if(size)setView({scale:1,x:0,y:0,mode:'custom'});}
 function startPan(event:ReactPointerEvent<HTMLDivElement>){if(!size||event.button!==0)return;event.preventDefault();event.stopPropagation();event.currentTarget.setPointerCapture(event.pointerId);drag.current={id:event.pointerId,x:event.clientX,y:event.clientY,view};}
 function movePan(event:ReactPointerEvent<HTMLDivElement>){const gesture=drag.current;if(!gesture||gesture.id!==event.pointerId||!size)return;setView({...gesture.view,...clampImagePan({x:gesture.view.x+event.clientX-gesture.x,y:gesture.view.y+event.clientY-gesture.y},gesture.view.scale,size,area)});}
 function endPan(event:ReactPointerEvent<HTMLDivElement>){if(drag.current?.id!==event.pointerId)return;drag.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);}
 function key(event:KeyboardEvent){
  // The portal must not send preview keys to the PDF annotation manager or note editor.
  event.stopPropagation();
  if(event.key==='Escape'){event.preventDefault();onClose();return;}
  if((event.ctrlKey||event.metaKey)&&['s','f'].includes(event.key.toLowerCase())){event.preventDefault();return;}
  if(event.ctrlKey||event.metaKey||event.altKey)return;
  if(['+','=','-','0','1','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))event.preventDefault();
  if(event.key==='+'||event.key==='=')zoom(view.scale*1.25);if(event.key==='-')zoom(view.scale/1.25);if(event.key==='0')fit();if(event.key==='1')originalSize();
  if(event.key.startsWith('Arrow')&&size){const dx=event.key==='ArrowLeft'?40:event.key==='ArrowRight'?-40:0,dy=event.key==='ArrowUp'?40:event.key==='ArrowDown'?-40:0;setView(old=>({...old,...clampImagePan({x:old.x+dx,y:old.y+dy},old.scale,size,area)}));}
 }
 return createPortal(<dialog ref={dialog} className="image-preview" aria-label="图片预览" onKeyDown={key} onPaste={event=>{event.preventDefault();event.stopPropagation();}} onCut={event=>{event.preventDefault();event.stopPropagation();}} onCopy={event=>event.stopPropagation()} onCancel={event=>{event.preventDefault();onClose();}}>
  <header className="image-preview-header"><div className="image-preview-title"><strong>{alt||'图片预览'}</strong><span>{size?`${size.width} × ${size.height} px${original?' · 未裁剪原图':''}`:failed?'加载失败':'正在读取图片…'}</span></div><button type="button" className="image-preview-close" autoFocus aria-label="关闭图片预览" title="关闭（Esc）" onClick={onClose}><X size={22}/></button></header>
  <div className="image-preview-toolbar" role="toolbar" aria-label="图片预览工具"><button type="button" aria-label="缩小图片" title="缩小（−）" disabled={!size} onClick={()=>zoom(view.scale/1.25)}><ZoomOut size={17}/></button><output aria-label="图片缩放比例">{size?Math.round(view.scale*100)+'%':'—'}</output><button type="button" aria-label="放大图片" title="放大（+）" disabled={!size} onClick={()=>zoom(view.scale*1.25)}><ZoomIn size={17}/></button><button type="button" disabled={!size} onClick={originalSize} title="按原始像素尺寸查看（1）"><Scan size={16}/>原始尺寸 100%</button><button type="button" disabled={!size} onClick={fit} title="完整显示图片（0）"><Maximize size={16}/>适应窗口</button>{originalSrc&&originalSrc!==src&&<button type="button" onClick={()=>setOriginal(value=>!value)}>{original?'返回裁剪图':'查看未裁剪原图'}</button>}</div>
  <div ref={stage} className={'image-preview-stage'+(size&&(size.width*view.scale>area.width||size.height*view.scale>area.height)?' pannable':'')} onPointerDown={startPan} onPointerMove={movePan} onPointerUp={endPan} onPointerCancel={endPan} onLostPointerCapture={endPan}>
   {!size&&!failed&&<p className="image-preview-message" role="status">正在读取完整图片…</p>}{failed&&<p className="image-preview-message" role="alert">图片加载失败，请关闭预览后重试。</p>}
   <img ref={picture} key={source} src={source} alt={alt||'笔记图片'} draggable={false} onLoad={event=>loaded(event.currentTarget)} onError={()=>{setSize(null);setFailed(true);}} style={{visibility:size?'visible':'hidden',width:size?size.width*view.scale:undefined,height:size?size.height*view.scale:undefined,transform:`translate(-50%, -50%) translate(${view.x}px, ${view.y}px)`}}/>
  </div>
  <footer className="image-preview-footer">滚轮缩放 · 拖动或方向键查看 · Esc 关闭</footer>
 </dialog>,document.body);
}
