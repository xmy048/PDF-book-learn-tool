export type ImageCropSource={projectId:string|undefined;assetId:unknown;src:unknown};
type CropOperation={generation:number;source:ImageCropSource};
const sameSource=(a:ImageCropSource,b:ImageCropSource|null)=>!!b&&a.projectId===b.projectId&&a.assetId===b.assetId&&a.src===b.src;

export function createImageCropSession(initial:ImageCropSource){
 let source={...initial},generation=0,active:CropOperation|null=null;
 const invalidate=()=>{generation++;active=null;};
 return {
  setSource(next:ImageCropSource|null){
   if(next&&sameSource(source,next))return false;
   invalidate();if(next)source={...next};return true;
  },
  begin():CropOperation{const operation={generation:++generation,source:{...source}};active=operation;return operation;},
  isCurrent(operation:CropOperation,actual:ImageCropSource|null){return active===operation&&operation.generation===generation&&sameSource(operation.source,source)&&sameSource(operation.source,actual);},
  finish(operation:CropOperation){if(active!==operation||operation.generation!==generation)return false;active=null;return true;},
  invalidate,
 };
}
