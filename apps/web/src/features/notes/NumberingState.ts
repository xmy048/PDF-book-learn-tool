import {Decoration,DecorationSet} from '@tiptap/pm/view';
import type {EditorState,Transaction} from '@tiptap/pm/state';
import type {Node as PMNode} from '@tiptap/pm/model';
import type {EditorNode} from '../../../../../packages/shared/src';
import {numberingPlan,rulesFor,type NumberEntry} from '../../../../../packages/shared/src/numbering-plan';

function collect(doc:PMNode){
 const json=doc.toJSON() as EditorNode,plan=numberingPlan(json),items=new Map<number,NumberEntry>(),decorations:Decoration[]=[];
 function scan(node:PMNode,raw:EditorNode,base:number){
  if(node.isTextblock)return;
  node.forEach((child,offset,i)=>{
   const item=raw.content![i],pos=base+offset,entry=plan.get(item);
   if(entry){
    items.set(pos,entry);
    const {level,value,marker,rules,custom,depth}=entry,rule=rules.levels[level-1];
    const attrs:Record<string,string>={value:String(value),'data-level':String(level),'data-marker':marker};
    const standard=level<=3&&rule.format===(level===3?'lowerLetter':'decimal')&&rule.prefix===(level===1?'':'（')&&rule.suffix===(level===1?'.':'）')&&rule.indent===(level-1)*26&&rule.textIndent===rule.indent+58;
    const customLayout=custom&&(!standard||!rules.bodyIndent||node.attrs.independent||level!==depth);
    if(customLayout||depth!==level||node.attrs.independent)attrs['data-explicit']='true';
    if(custom){
     const delta=rule.textIndent-(level>1?rules.levels[level-2].textIndent:0);
     attrs.style=`--number-gap:${rule.textIndent-rule.indent}px;--number-indent:${delta}px;--body-offset:${rules.bodyIndent?0:-rule.textIndent}px`;
     attrs['data-custom']='true';
    }
    decorations.push(Decoration.node(pos,pos+child.nodeSize,attrs));
   }
   scan(child,item,pos+1);
  });
 }
 scan(doc,json,0);return {items,decorations:DecorationSet.create(doc,decorations)};
}
const cache=new WeakMap<PMNode,ReturnType<typeof collect>>();
export function numberState(doc:PMNode){
 let result=cache.get(doc);if(!result){result=collect(doc);cache.set(doc,result);}return result;
}
export function listContext(state:EditorState){
 const {$from}=state.selection;
 if(!['paragraph','heading'].includes($from.parent.type.name)||$from.depth<3||$from.node(-1).type.name!=='listItem'||$from.node(-2).type.name!=='orderedList')return null;
 const depth=$from.depth-2,list=$from.node(depth),index=$from.index(depth),item=$from.node(-1),itemPos=$from.before(-1);
 let rootDepth=depth;
 while(rootDepth>2&&!$from.node(rootDepth).attrs.independent&&$from.node(rootDepth-1).type.name==='listItem'&&$from.node(rootDepth-2).type.name==='orderedList')rootDepth-=2;
 const root=$from.node(rootDepth),entry=numberState(state.doc).items.get(itemPos)!;
 const linked=root.attrs.numberingStyle==='multilevel'&&root.attrs.headingLinked!==false;
 return {depth,pos:$from.before(depth),list,index,item,itemPos,rootPos:$from.before(rootDepth),root,entry,level:entry.level,rules:rulesFor(root.attrs),linked,body:$from.index(-1)>0};
}
// Materialize stable sequence IDs and paragraph levels only when editing; opening
// an old note does not rewrite it. IDs survive list splits around other blocks.
export function persistLevels(tr:Transaction){
 function walk(node:PMNode,base:number,depth=0,root?:PMNode){
  if(node.isTextblock)return;
  node.forEach((child,offset)=>{
   const pos=base+offset;
   if(child.type.name==='orderedList'){
    const outer=!root||child.attrs.independent||node.type.name!=='listItem';
    if(outer&&!child.attrs.seriesId)tr.setNodeMarkup(pos,undefined,{...child.attrs,seriesId:crypto.randomUUID()});
    walk(child,pos+1,outer?1:Math.min(9,depth+1),outer?child:root);
   }else if(child.type.name==='listItem'&&root&&node.type.name==='orderedList'){
    const heading=child.firstChild,attrs=root.attrs;
    const mapped=attrs.scheme&&attrs.headingLinked!==false&&heading?.type.name==='heading'?rulesFor(attrs).levels.findIndex(r=>r.heading===heading.attrs.level)+1:0;
    const level=mapped||child.attrs.numberLevel||depth;
    if(child.attrs.numberLevel!==level)tr.setNodeMarkup(pos,undefined,{...child.attrs,numberLevel:level});
    walk(child,pos+1,depth,root);
   }else walk(child,pos+1);
  });
 }
 walk(tr.doc,0);
}
