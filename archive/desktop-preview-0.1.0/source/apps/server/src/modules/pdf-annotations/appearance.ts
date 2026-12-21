import {PDFDocument,PDFArray,PDFDict,PDFName,PDFNumber,PDFHexString,PDFString} from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
/** PDF.js leaves non-WinAnsi FreeText without an appearance. Embed a CJK
 * appearance rather than rasterising the page or losing editable Contents. */
export async function repairFreeTextAppearances(bytes:Uint8Array,fontRoot:string){
 const pdf=await PDFDocument.load(bytes);let font:Awaited<ReturnType<typeof pdf.embedFont>>|undefined;let changed=false;
 for(const page of pdf.getPages()){
  const annots=page.node.lookupMaybe(PDFName.of('Annots'),PDFArray);if(!annots)continue;
  for(let i=0;i<annots.size();i++){
   const a=annots.lookup(i,PDFDict);if(a.get(PDFName.of('Subtype'))?.toString()!=='/FreeText')continue;
   if(a.has(PDFName.of('AP'))){const ap=a.lookup(PDFName.of('AP'),PDFDict),normal:any=ap.lookup(PDFName.of('N'));const fonts=normal?.dict?.lookupMaybe(PDFName.of('Resources'),PDFDict)?.lookupMaybe(PDFName.of('Font'),PDFDict);const old=fonts?.lookupMaybe(PDFName.of('ZhiyeFont'),PDFDict)?.get(PDFName.of('BaseFont'))?.toString();if(!old?.includes('NotoSansCJK'))continue;}
   const textObj=a.get(PDFName.of('Contents'));if(!(textObj instanceof PDFHexString||textObj instanceof PDFString))continue;const text=textObj.decodeText();
   if(!font){pdf.registerFontkit(fontkit);font=await pdf.embedFont(await readFile(resolve(fontRoot,'UMingCN.ttf')),{subset:true});}
   const rect=a.lookup(PDFName.of('Rect'),PDFArray).asArray().map(x=>(x as PDFNumber).asNumber());let w=Math.max(1,rect[2]-rect[0]),h=Math.max(1,rect[3]-rect[1]);const rotation=(a.lookupMaybe(PDFName.of('Rotate'),PDFNumber)?.asNumber()??0)%360;if(rotation%180)[w,h]=[h,w];
   const da=a.get(PDFName.of('DA'))?.toString()??'';const size=Math.min(72,Math.max(6,Number(/([\d.]+)\s+Tf/.exec(da)?.[1]??12)));
   const rgb=/([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/.exec(da);const gray=/([\d.]+)\s+g(?:\s|$)/.exec(da);const color=rgb?`${rgb[1]} ${rgb[2]} ${rgb[3]} rg`:gray?`${gray[1]} g`:'0 g';const lines=text.split('\n');const maxWidth=Math.max(1,...lines.map(line=>font!.widthOfTextAtSize(line,size)));const fs=Math.min(size,size*w/maxWidth,h/(lines.length*1.35));const commands=['q',`0 0 ${w} ${h} re W n`,'BT',`/ZhiyeFont ${fs} Tf`,color];
   lines.forEach((line,j)=>commands.push(`1 0 0 1 0 ${h-fs*(1+j*1.35)} Tm`,`${font!.encodeText(line).toString()} Tj`));commands.push('ET','Q');
   const stream=pdf.context.flateStream(commands.join('\n'),{Type:'XObject',Subtype:'Form',BBox:[0,0,w,h],Matrix:rotation===90?[0,1,-1,0,h,0]:rotation===180?[-1,0,0,-1,w,h]:rotation===270?[0,-1,1,0,0,w]:[1,0,0,1,0,0],Resources:{Font:{ZhiyeFont:font.ref}}});a.set(PDFName.of('AP'),pdf.context.obj({N:pdf.context.register(stream)}));a.set(PDFName.of('DA'),PDFString.of(`/ZhiyeFont ${fs} Tf ${color}`));a.set(PDFName.of('DR'),pdf.context.obj({Font:{ZhiyeFont:font.ref}}));changed=true;
  }
 }
 return changed?pdf.save({useObjectStreams:false}):bytes;
}
