export type CropBounds={left:number;top:number;width:number;height:number};
export const MAX_IMAGE_SIZE=16384;
export type ImageSize={width:number;height:number};
export type ImageCorner='top-left'|'top-right'|'bottom-left'|'bottom-right';
export type ImageResizePreview={size:ImageSize;left:number;top:number};

export function resizeImageFromCorner(
 intrinsic:ImageSize,
 initial:ImageSize,
 corner:ImageCorner,
 delta:{x:number;y:number},
 availableWidth:number,
 availableLeft=0,
):ImageResizePreview{
 const fromLeft=corner.endsWith('left');
 const fromTop=corner.startsWith('top');
 const ratio=intrinsic.height/intrinsic.width;
 // Project movement onto the image diagonal so either axis can drive the resize.
 const outwardX=fromLeft?-delta.x:delta.x;
 const outwardY=fromTop?-delta.y:delta.y;
 const widthDelta=(outwardX+outwardY*ratio)/(1+ratio*ratio);
 const width=Math.min(initial.width+widthDelta,Math.floor(availableWidth));
 const size=resizeWithAspect(intrinsic.width,intrinsic.height,width);
 return {
  size,
  left:fromLeft?(Math.max(-availableLeft,initial.width-size.width)||0):0,
  top:fromTop?initial.height-size.width*ratio:0,
 };
}

export function resizeWithAspect(width:number,height:number,nextWidth:number):{width:number;height:number}{
 const ratio=width>0&&height>0?height/width:1;
 const safe=Math.max(1,Math.min(MAX_IMAGE_SIZE,Math.floor(MAX_IMAGE_SIZE/ratio),Math.round(Number.isFinite(nextWidth)?nextWidth:width)));
 return {width:safe,height:Math.max(1,Math.min(MAX_IMAGE_SIZE,Math.round(safe*ratio)))};
}
export function clampCropRect(rect:CropBounds,naturalWidth:number,naturalHeight:number):CropBounds{
 const rounded=(n:number)=>Number.isFinite(n)?Math.round(n):0;
 const left=Math.max(0,Math.min(naturalWidth-1,rounded(rect.left))),top=Math.max(0,Math.min(naturalHeight-1,rounded(rect.top)));
 return {left,top,width:Math.max(1,Math.min(naturalWidth-left,rounded(rect.width))),height:Math.max(1,Math.min(naturalHeight-top,rounded(rect.height)))};
}
export function cropFromPoints(start:{x:number;y:number},end:{x:number;y:number},width:number,height:number):CropBounds{
 const bound=(n:number,max:number)=>Math.max(0,Math.min(max,n));
 const x1=bound(start.x,width),x2=bound(end.x,width),y1=bound(start.y,height),y2=bound(end.y,height);
 return clampCropRect({left:Math.min(x1,x2),top:Math.min(y1,y2),width:Math.abs(x2-x1),height:Math.abs(y2-y1)},width,height);
}
