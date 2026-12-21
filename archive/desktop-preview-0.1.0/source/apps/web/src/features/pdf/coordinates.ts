import type {PageViewport} from 'pdfjs-dist';import type {PdfRect} from '../../../../../packages/shared/src';
export type ScreenRect={left:number;top:number;width:number;height:number};
export function screenToPdf(rect:ScreenRect,viewport:PageViewport):PdfRect{const a=viewport.convertToPdfPoint(rect.left,rect.top),b=viewport.convertToPdfPoint(rect.left+rect.width,rect.top+rect.height);return {x1:Math.min(a[0],b[0]),y1:Math.min(a[1],b[1]),x2:Math.max(a[0],b[0]),y2:Math.max(a[1],b[1])};}
export function pdfToScreen(rect:PdfRect,viewport:PageViewport):ScreenRect{const a=[...viewport.convertToViewportPoint(rect.x1,rect.y1),...viewport.convertToViewportPoint(rect.x2,rect.y2)];return {left:Math.min(a[0],a[2]),top:Math.min(a[1],a[3]),width:Math.abs(a[2]-a[0]),height:Math.abs(a[3]-a[1])};}
