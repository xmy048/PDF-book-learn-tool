import type {PDFDocumentProxy} from 'pdfjs-dist';
type Client=<T=any>(path:string,init?:RequestInit)=>Promise<T>;
export function createIndexCoordinator(pdf:PDFDocumentProxy,documentId:string,api:Client,onProgress:(n:number,total:number)=>void,isVisible:(index:number)=>boolean){
 let stopped=false,paused=false;const wait=()=>new Promise<void>(resolve=>setTimeout(resolve,35));
 return {pause(){paused=true;},resume(){paused=false;},dispose(){stopped=true;},async start(){
  const status=await api<any>(`/documents/${documentId}/index-status`),done=new Set<number>(status.processedPageIndexes);onProgress(done.size,pdf.numPages);
  let batch:any[]=[];
  const flush=async()=>{if(!batch.length||stopped)return;const r=await api<any>(`/documents/${documentId}/text-pages`,{method:'PUT',body:JSON.stringify({pages:batch})});onProgress(r.indexedPages,pdf.numPages);batch=[];await wait();};
  for(let index=0;index<pdf.numPages;index++){
   if(stopped)return;while(paused&&!stopped)await wait();if(stopped)return;if(done.has(index))continue;
   const page=await pdf.getPage(index+1),content=await page.getTextContent();
   // PDF.js emits real whitespace as text items. Do not split adjacent glyph runs.
   const text=content.items.map((item:any)=>'str'in item?item.str+(item.hasEOL?'\n':''):'').join('');
   const annotations=(await page.getAnnotations()).filter((a:any)=>a.subtype!=='Popup'&&a.contentsObj?.str).map((a:any)=>({id:a.id,value:a.contentsObj.str,pageIndex:index,rect:a.rect}));
   batch.push({pageIndex:index,text,annotations});if(!isVisible(index))page.cleanup();if(batch.length===10)await flush();
  }
  await flush();
 }};
}
