import type {Anchor,EditorNode,NoteDTO,SectionDTO} from './index';
import {normalizeHeadingNumbering} from './heading-numbering';

const chapterTitle=/^\s*(?:第\s*[一二三四五六七八九十百千万零〇两\d\s]+章|chapter\s+[\divxlc]+\b)/i;
function chapterResolver(sections:SectionDTO[]){
 const byId=new Map(sections.map(section=>[section.id,section]));
 const resolved=new Map<string,SectionDTO>();
 return (sectionId:string|null|undefined):SectionDTO|null=>{
  let current=sectionId?byId.get(sectionId):undefined;
  if(!current)return null;
  const visited=new Set<string>();
  let chapter=current;
  while(current){
   const cached=resolved.get(current.id);
   if(cached){chapter=cached;break;}
   // For a malformed cycle the fallback depends on where the walk began.
   if(visited.has(current.id))return chapter;
   visited.add(current.id);
   chapter=current;
   if(chapterTitle.test(current.title)||chapterTitle.test(current.sourceTitle??''))break;
   current=current.parentId?byId.get(current.parentId):undefined;
  }
  for(const id of visited)resolved.set(id,chapter);
  return chapter;
 };
}
export function createChapterIndex(sections:SectionDTO[]){
 const chapterFor=chapterResolver(sections);
 const unique=new Map<string,SectionDTO>();
 for(const section of sections){
  const chapter=chapterFor(section.id);
  if(chapter)unique.set(chapter.id,chapter);
 }
 return {chapterFor,chapters:[...unique.values()].sort((a,b)=>a.order-b.order)};
}
export function chapterFor(sections:SectionDTO[],sectionId:string|null|undefined):SectionDTO|null{
 return chapterResolver(sections)(sectionId);
}
export function chapterSections(sections:SectionDTO[]):SectionDTO[]{
 return createChapterIndex(sections).chapters;
}
export function sourceQuote(anchor:Anchor,sectionTitle=anchor.sectionTitle??''):EditorNode{
 return {type:'sourceQuote',attrs:{anchorId:anchor.id,quote:anchor.quote,pageIndex:anchor.pageIndex,sectionTitle}};
}
export function sourceAnchorIds(content:EditorNode):string[]{return [...(content.type==='sourceQuote'&&typeof content.attrs?.anchorId==='string'?[content.attrs.anchorId]:[]),...(content.content??[]).flatMap(sourceAnchorIds)];}
export function withSourceQuotes(note:NoteDTO,sections:SectionDTO[]):EditorNode{
 const existing=new Set(sourceAnchorIds(note.content));
 const fallback=sections.find(section=>section.id===note.sectionId)?.title??'';
 const quotes=note.anchors.filter(anchor=>!existing.has(anchor.id)).map(anchor=>sourceQuote(anchor,anchor.sectionTitle??fallback));
 return normalizeHeadingNumbering(quotes.length?{...note.content,content:[...quotes,...(note.content.content??[])]}:note.content);
}
export function appendReference(content:EditorNode,anchor:Anchor,image?:{id:string;url:string}):EditorNode{
 return {...content,content:[...(content.content??[]),sourceQuote(anchor),...(image?[{type:'image',attrs:{assetId:image.id,src:image.url,alt:'教材区域截图',caption:''}}]:[]),{type:'paragraph'}]};
}
