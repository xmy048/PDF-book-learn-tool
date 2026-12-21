import {ZoomIn} from 'lucide-react';
import {ImagePreview} from './ImagePreview';
import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {NodeViewWrapper,ReactNodeViewRenderer,type NodeViewProps} from '@tiptap/react';
import Image from '@tiptap/extension-image';
import {closeHistory} from '@tiptap/pm/history';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import {projectApi,json} from '../../app/api-client';
import {clampCropRect,cropFromPoints,resizeImageFromCorner,resizeWithAspect,MAX_IMAGE_SIZE,type CropBounds,type ImageCorner,type ImageResizePreview,type ImageSize} from './image-geometry';
import {createImageCropSession,type ImageCropSource} from './image-crop-session';
import './editable-image.css';

export const ImageProjectContext=createContext<{projectId:string;onError:(message:string)=>void;trackTask?:<T>(action:()=>Promise<T>)=>Promise<T>}|null>(null);
type Asset={id:string;width:number;height:number;originalAssetId:string};
const resizeHandles=[
 ['top-left','左上角'],['top-right','右上角'],['bottom-left','左下角'],['bottom-right','右下角'],
] as const;
type ResizeGesture={
 pointerId:number;
 corner:ImageCorner;
 startX:number;
 startY:number;
 initial:ImageSize;
 intrinsic:ImageSize;
 availableLeft:number;
 node:ProseMirrorNode;
};
function assetSrc(projectId:string,assetId:string){return `/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}`;}

function ImageCropPanel({src,size,busy,error,onApply,onCancel}:{src:string;size:ImageSize;busy:boolean;error:string;onApply:(bounds:CropBounds)=>void;onCancel:()=>void}){
 const full={left:0,top:0,...size};
 const [bounds,setBounds]=useState<CropBounds>(full);
 const stage=useRef<HTMLDivElement>(null),cleanup=useRef<(()=>void)|null>(null);
 useEffect(()=>()=>cleanup.current?.(),[]);
 function startSelection(event:ReactPointerEvent){
  if(busy||!stage.current)return;
  event.preventDefault();event.stopPropagation();cleanup.current?.();
  const box=stage.current.getBoundingClientRect();
  const point=(e:{clientX:number;clientY:number})=>({x:(e.clientX-box.left)/box.width*size.width,y:(e.clientY-box.top)/box.height*size.height});
  const start=point(event);
  const move=(e:PointerEvent)=>setBounds(cropFromPoints(start,point(e),size.width,size.height));
  const done=()=>{window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',done);window.removeEventListener('pointercancel',done);cleanup.current=null;};
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',done);window.addEventListener('pointercancel',done);cleanup.current=done;
 }
 function patch(key:keyof CropBounds,value:number){setBounds(current=>clampCropRect({...current,[key]:value},size.width,size.height));}
 return <section className="editable-image-crop" role="dialog" aria-label="裁剪图片">
  <p>在图片上拖动选择保留区域，或输入像素范围。</p>
  <div className="editable-image-crop-stage" ref={stage} style={{width:Math.min(600,340*size.width/size.height)}} onPointerDown={startSelection}>
   <img src={src} alt="裁剪预览" draggable={false}/>
   <div className="editable-image-crop-selection" style={{left:`${bounds.left/size.width*100}%`,top:`${bounds.top/size.height*100}%`,width:`${bounds.width/size.width*100}%`,height:`${bounds.height/size.height*100}%`}}/>
  </div>
  <div className="editable-image-crop-fields">{([['left','左边距'],['top','上边距'],['width','裁剪宽度'],['height','裁剪高度']] as const).map(([key,label])=><label key={key}>{label}<input aria-label={label} type="number" min={key==='left'||key==='top'?0:1} max={key==='left'||key==='width'?size.width:size.height} value={bounds[key]} disabled={busy} onChange={e=>patch(key,Number(e.target.value))}/></label>)}</div>
  {error&&<p role="alert" className="editable-image-error">{error}</p>}
  <div className="editable-image-crop-actions"><button type="button" disabled={busy} onClick={()=>setBounds(full)}>重置选区</button><button type="button" disabled={busy} onClick={onCancel}>取消</button><button type="button" disabled={busy} onClick={()=>onApply(bounds)}>{busy?'裁剪中…':'应用裁剪'}</button></div>
 </section>;
}

function EditableImageView({node,editor,getPos,updateAttributes,selected}:NodeViewProps){
 const context=useContext(ImageProjectContext),image=useRef<HTMLImageElement>(null),wrapper=useRef<HTMLDivElement>(null),previewButton=useRef<HTMLButtonElement>(null);
 const resizeGesture=useRef<ResizeGesture|null>(null);
 const {assetId,originalAssetId,src,alt,caption}=node.attrs;
 const [intrinsic,setIntrinsic]=useState<ImageSize|null>(null),[preview,setPreview]=useState<ImageResizePreview|null>(null),[cropOpen,setCropOpen]=useState(false),[previewOpen,setPreviewOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const projectId=context?.projectId??String(src??'').match(/\/projects\/([^/]+)\/assets\//)?.[1];
 const cropSession=useRef(createImageCropSession({projectId,assetId,src})),mounted=useRef(false);
 const storedSize:ImageSize={width:Number(node.attrs.width)||intrinsic?.width||320,height:Number(node.attrs.height)||intrinsic?.height||180};
 const displaySize=preview?.size??storedSize;
 useEffect(()=>{const img=image.current;setIntrinsic(img?.complete&&img.naturalWidth?{width:img.naturalWidth,height:img.naturalHeight}:null);setCropOpen(false);setError('');},[src]);
 useLayoutEffect(()=>{resizeGesture.current=null;setPreview(null);},[node,selected]);
 function currentSource():ImageCropSource|null{
  if(editor.isDestroyed)return null;
  try{const position=getPos(),current=typeof position==='number'?editor.state.doc.nodeAt(position):null;return current?.type.name==='image'?{projectId,assetId:current.attrs.assetId,src:current.attrs.src}:null;}catch{return null;}
 }
 useLayoutEffect(()=>{
  mounted.current=true;
  const session=cropSession.current;
  session.setSource({projectId,assetId,src});setBusy(false);
  // Observe editor transactions synchronously: undo/redo can change the source
  // before React renders, including changing away and back to the same asset.
  const onTransaction=()=>{if(session.setSource(currentSource())&&mounted.current)setBusy(false);};
  editor.on('transaction',onTransaction);
  return()=>{mounted.current=false;session.invalidate();editor.off('transaction',onTransaction);};
 },[editor,getPos,projectId,assetId,src]);
 function selectImage(){const position=getPos();if(typeof position==='number')editor.commands.setNodeSelection(position);}
 function commitSize(width:number){if(!intrinsic||!Number.isFinite(width)||width<1)return;const next=resizeWithAspect(intrinsic.width,intrinsic.height,width);setPreview(null);updateAttributes(next);}
 function startResize(event:ReactPointerEvent<HTMLButtonElement>,corner:ImageCorner){
  if(!intrinsic||busy||!image.current||event.button!==0||resizeGesture.current)return;
  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.setPointerCapture(event.pointerId);
  const {width,height}=image.current.getBoundingClientRect();
  const noteArea=wrapper.current?.closest('.note-edit-area');
  const notePadding=noteArea?parseFloat(getComputedStyle(noteArea).paddingLeft):0;
  const availableLeft=Math.max(0,notePadding-event.currentTarget.offsetWidth/2);
  resizeGesture.current={
   pointerId:event.pointerId,corner,startX:event.clientX,startY:event.clientY,
   initial:{width,height},intrinsic,availableLeft,node,
  };
 }
 function sizeAtPointer(event:ReactPointerEvent<HTMLButtonElement>,gesture:ResizeGesture){
  const availableWidth=wrapper.current?.getBoundingClientRect().width;
  if(!availableWidth)return null;
  const delta={x:event.clientX-gesture.startX,y:event.clientY-gesture.startY};
  if(!delta.x&&!delta.y)return null;
  const next=resizeImageFromCorner(gesture.intrinsic,gesture.initial,gesture.corner,delta,availableWidth,gesture.availableLeft);
  return Math.abs(next.size.width-gesture.initial.width)>=1?next:null;
 }
 function moveResize(event:ReactPointerEvent<HTMLButtonElement>){
  const gesture=resizeGesture.current;
  if(gesture?.pointerId===event.pointerId)setPreview(sizeAtPointer(event,gesture));
 }
 function endResize(event:ReactPointerEvent<HTMLButtonElement>){
  const gesture=resizeGesture.current;
  if(gesture?.pointerId!==event.pointerId)return;
  resizeGesture.current=null;
  setPreview(null);
  if(event.type!=='pointerup'||editor.isDestroyed||!editor.isEditable)return;
  const next=sizeAtPointer(event,gesture);
  const position=getPos();
  if(!next||typeof position!=='number')return;
  editor.commands.command(({tr})=>{
   if(tr.doc.nodeAt(position)!==gesture.node)return false;
   // One undo step per drag. Attribute steps keep the current node selection.
   closeHistory(tr).setNodeAttribute(position,'width',next.size.width)
    .setNodeAttribute(position,'height',next.size.height);
   return true;
  });
 }
 async function applyCrop(bounds:CropBounds){
  if(!projectId||!assetId||busy)return;
  const session=cropSession.current;
  session.setSource({projectId,assetId,src});
  const operation=session.begin();
  setBusy(true);setError('');
  try{
   const apply=async()=>{
   const result=await projectApi(projectId)<Asset>(`/assets/${encodeURIComponent(String(assetId))}/crop`,{method:'POST',body:json(bounds)});
   if(!mounted.current||!session.isCurrent(operation,currentSource()))return;
   const next=resizeWithAspect(result.width,result.height,Math.min(displaySize.width,result.width));
   updateAttributes({assetId:result.id,originalAssetId:originalAssetId??result.originalAssetId,src:assetSrc(projectId,result.id),...next});
   setCropOpen(false);setIntrinsic({width:result.width,height:result.height});
   };await (context?.trackTask?context.trackTask(apply):apply());
  }catch(e){if(mounted.current&&session.isCurrent(operation,currentSource())){const message=e instanceof Error?e.message:String(e);setError(message);context?.onError(message);}}
  finally{if(mounted.current&&session.finish(operation))setBusy(false);}
 }
 const displaySrc=projectId&&assetId?assetSrc(projectId,String(assetId)):String(src??'');
 return <NodeViewWrapper ref={wrapper} className="editable-image-node" data-asset-id={String(assetId??'')} contentEditable={false}>
  <div className="editable-image-stage">
   <div className={'editable-image-frame'+(selected?' selected':'')+(preview?' resizing':'')} style={preview?{translate:`${preview.left}px ${preview.top}px`,marginBottom:preview.top}:undefined}>
    <img ref={image} src={displaySrc} alt={String(alt??'图片')} style={{width:node.attrs.width||preview?displaySize.width:undefined,height:'auto'}} width={node.attrs.width??undefined} height={node.attrs.height??undefined} draggable={false} onClick={selectImage} onDoubleClick={()=>setPreviewOpen(true)} onLoad={e=>setIntrinsic({width:e.currentTarget.naturalWidth,height:e.currentTarget.naturalHeight})}/>
    <button ref={previewButton} type="button" className="editable-image-preview-trigger" aria-label="放大查看图片" title="放大查看原图" onClick={()=>setPreviewOpen(true)}><ZoomIn size={17}/></button>
    {selected&&editor.isEditable&&resizeHandles.map(([corner,label])=><button key={corner} type="button"
     className={`editable-image-handle editable-image-handle--${corner}`} aria-label={`从${label}拖动调整图片大小`}
     onPointerDown={event=>startResize(event,corner)} onPointerMove={moveResize} onPointerUp={endResize}
     onPointerCancel={endResize} onLostPointerCapture={endResize}
     onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();commitSize(displaySize.width+(e.key==='ArrowRight'?10:-10));}}}/>)}
   </div>
  </div>
  {caption&&<p className="editable-image-caption">{String(caption)}</p>}
  {selected&&editor.isEditable&&<div className="editable-image-controls" role="group" aria-label="图片编辑">
   <label>宽度 <input aria-label="图片宽度" type="number" min="1" max={MAX_IMAGE_SIZE} value={displaySize.width} disabled={!intrinsic||busy} onChange={e=>commitSize(Number(e.target.value))}/> px</label>
   <span aria-label="图片显示高度">高 {displaySize.height} px · 等比例</span>
   <button type="button" disabled={!projectId||!assetId||!intrinsic||busy} onClick={()=>{setError('');setCropOpen(true);}}>裁剪</button>
   {originalAssetId&&<button type="button" disabled={!projectId||busy} onClick={()=>{if(projectId){updateAttributes({assetId:originalAssetId,src:assetSrc(projectId,String(originalAssetId)),originalAssetId:null,width:null,height:null});setCropOpen(false);}}}>恢复原图</button>}
  </div>}
  {previewOpen&&<ImagePreview returnFocus={previewButton.current} src={displaySrc} originalSrc={projectId&&originalAssetId?assetSrc(projectId,String(originalAssetId)):undefined} alt={String(alt||caption||'笔记图片')} onClose={()=>setPreviewOpen(false)}/>}
  {cropOpen&&intrinsic&&<ImageCropPanel src={displaySrc} size={intrinsic} busy={busy} error={error} onApply={applyCrop} onCancel={()=>setCropOpen(false)}/>}
 </NodeViewWrapper>;
}

export const EditableImageExtension=Image.extend({
 name:'image',
 addAttributes(){const dimension=(name:'width'|'height')=>({default:null,parseHTML:(element:HTMLElement)=>{const n=Number(element.getAttribute(name));return Number.isInteger(n)&&n>0&&n<=MAX_IMAGE_SIZE?n:null;}});return {...this.parent?.(),assetId:{default:null},originalAssetId:{default:null},caption:{default:''},width:dimension('width'),height:dimension('height')};},
 addNodeView(){return ReactNodeViewRenderer(EditableImageView);},
});
