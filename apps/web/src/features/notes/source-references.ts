import {sourceQuoteOutline} from '../../../../../packages/shared/src/source-quote-outline';
import type {Anchor,EditorNode} from '../../../../../packages/shared/src';

// Inline quotes and PDF coordinates are saved as one note snapshot.
export function synchronizeReferences(content:EditorNode,anchors:Anchor[],available:Anchor[],documentId:string,newId:()=>string=()=>crypto.randomUUID()):{content:EditorNode;anchors:Anchor[]}{
 const own=new Map(anchors.map(anchor=>[anchor.id,anchor])),known=new Map(available.map(anchor=>[anchor.id,anchor]));
 const retained=new Map<string,Anchor>(),copied=new Map<string,Anchor>();
 function visit(node:EditorNode):EditorNode[]{
  if(node.type==='sourceQuote'){
   const id=String(node.attrs?.anchorId??'');let anchor=own.get(id)??copied.get(id);
   if(!anchor){const original=known.get(id);if(original?.documentId===documentId){anchor={...original,id:newId()};copied.set(id,anchor);}}
   if(anchor){retained.set(anchor.id,anchor);return [anchor.id===id?node:{...node,attrs:{...node.attrs,anchorId:anchor.id}}];}
   const text=String(node.attrs?.quote??'')+`\n${node.attrs?.sectionTitle||'原文引用'} · PDF 第 ${Number(node.attrs?.pageIndex)+1} 页`;
   const {level,title}=sourceQuoteOutline(node.attrs),quote:EditorNode={type:'blockquote',content:[{type:'paragraph',content:[{type:'text',text}]}]};
   return [...(title?[{type:level?'heading':'paragraph',...(level?{attrs:{level}}:{}),content:[{type:'text',text:title}]}]:[]),quote];
  }
  return [node.content?{...node,content:node.content.flatMap(visit)}:node];
 }
 const next=visit(content);return {content:next.length===1?next[0]:{type:'doc',content:next},anchors:[...retained.values()]};
}
