import type {ImageSize} from './image-geometry';
export type ImagePreviewView={scale:number;x:number;y:number};
export function fitImageScale(image:ImageSize,area:ImageSize){return Math.min(1,Math.max(1,area.width)/Math.max(1,image.width),Math.max(1,area.height)/Math.max(1,image.height));}
export function clampImagePan(point:{x:number;y:number},scale:number,image:ImageSize,area:ImageSize){
 const boundX=Math.max(0,(image.width*scale-area.width)/2),boundY=Math.max(0,(image.height*scale-area.height)/2);
 return {x:Math.max(-boundX,Math.min(boundX,point.x)),y:Math.max(-boundY,Math.min(boundY,point.y))};
}
export function zoomImagePreview(view:ImagePreviewView,requested:number,point:{x:number;y:number},image:ImageSize,area:ImageSize):ImagePreviewView{
 const scale=Math.max(Math.min(.1,fitImageScale(image,area)),Math.min(8,requested)),ratio=scale/view.scale;
 return {scale,...clampImagePan({x:point.x-(point.x-view.x)*ratio,y:point.y-(point.y-view.y)*ratio},scale,image,area)};
}
