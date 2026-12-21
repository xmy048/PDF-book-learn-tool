import {rulesFor,scheme} from './numbering-plan';
import type {EditorNode} from './index';

const headingLevel=(node:EditorNode|undefined)=>node?.type==='heading'&&Number.isInteger(node.attrs?.level)?Number(node.attrs!.level):null;
const linked=(node:EditorNode)=>node.type==='orderedList'&&node.attrs?.numberingStyle==='multilevel'&&node.attrs?.headingLinked!==false;
function group(root:EditorNode):EditorNode{
 type Entry={item:EditorNode;list:EditorNode;owner:Entry|null;depth:number;first:boolean;output?:EditorNode;logical?:number};
 type Event={entry:Entry;block?:EditorNode};
 const events:Event[]=[];
 const rules=rulesFor(root.attrs);
 function mapped(block:EditorNode|undefined){
  const heading=headingLevel(block);if(!heading||block?.attrs?.numberingExcluded)return null;
  return rules.levels.findIndex(rule=>rule.heading===heading)+1||null;
 }
 function flatten(list:EditorNode,depth:number,owner:Entry|null){
  for(const [index,item] of (list.content??[]).entries()){
   const entry:Entry={item,list,owner,depth,first:index===0};events.push({entry});
   for(const [i,child] of (item.content??[]).entries()){
    if(child.type==='orderedList'&&!child.attrs?.independent)flatten(child,depth+1,entry);
    else if(i>0&&mapped(child)){
     const sibling={...entry,first:false,item:{type:'listItem',content:[child]}};
     events.push({entry:sibling},{entry:sibling,block:child});
    }else events.push({entry,block:child});
   }
  }
 }
 flatten(root,1,null);
 if(!events.some(event=>mapped(event.entry.item.content?.[0])!==null))return root;
 const output:EditorNode={...root,content:[]},stack:Entry[]=[],sources=new Map<EditorNode,EditorNode>();
 for(const {entry,block} of events){
  if(block){
   // Body blocks follow the most recent item in reading order. Keeping them
   // on an older ancestor would let a subsequent deeper heading jump ahead.
   const owner=stack.at(-1)??entry;
   owner.output!.content!.push(block);continue;
  }
  const level=mapped(entry.item.content?.[0]);
  if(level!==null){while(stack.length&&stack.at(-1)!.logical!>=level)stack.pop();}
  else while(stack.length>=entry.depth)stack.pop();
  const parent=stack.at(-1);entry.logical=level??(parent?.logical??0)+1;
  entry.output={...entry.item,content:[]};
  if(entry.item.attrs?.numberLevel!=null&&level!==null){
   entry.output.attrs={...entry.item.attrs,numberLevel:root.attrs?.scheme?level:stack.length+1};
  }
  let list=output;
  if(parent){
   const children=parent.output!.content!,last=children.at(-1),retainStart=entry.first&&entry.owner===parent;
   if(last?.type==='orderedList'&&!last.attrs?.independent&&(!retainStart||sources.get(last)===entry.list))list=last;
   else{
    list={type:'orderedList',attrs:retainStart?{...entry.list.attrs}:{start:1,type:null,numberingStyle:null,headingLinked:null},content:[]};children.push(list);sources.set(list,entry.list);
   }
  }
  list.content!.push(entry.output);stack.push(entry);
 }
 return JSON.stringify(output)===JSON.stringify(root)?root:output;
}

/** Heading styles define the hierarchy of linked numbered groups. */
export function normalizeHeadingNumbering(content:EditorNode):EditorNode{
 function visit(node:EditorNode,inOrdered=false):EditorNode{
  if(!node.content)return node;
  const children=node.content.map(child=>visit(child,inOrdered||node.type==='orderedList'));
  let next=children.every((child,i)=>child===node.content![i])?node:{...node,content:children};
  if(next.type==='orderedList'){
   // Numbering a first-level heading starts a heading outline unless the user
   // explicitly chose independent numbering.
   if(!inOrdered&&next.attrs?.headingLinked!==false&&next.attrs?.numberingStyle!=='multilevel'){
    const levels=(next.content??[]).map(item=>headingLevel(item.content?.[0]));
    if(levels.includes(1))next={...next,attrs:{...next.attrs,numberingStyle:'multilevel',scheme:scheme()}};
   }
   return linked(next)?group(next):next;
  }
  if(inOrdered||next.type==='listItem')return next;
  const result:EditorNode[]=[];let active=-1;
  for(const child of next.content??[]){
   if(active>=0&&headingLevel(child)!==null&&child.attrs?.numberingExcluded!==true&&rulesFor(result[active].attrs).levels.some(r=>r.heading===headingLevel(child))){
    const outline=result[active],items=outline.content!,last=items.at(-1)!;
    const body=result.splice(active+1).map(node=>node.type==='orderedList'?{...node,attrs:{...node.attrs,independent:true}}:node);
    result[active]=group({...outline,content:[...items.slice(0,-1),{...last,content:[...(last.content??[]),...body]},{type:'listItem',content:[child]}]});
   }else{
    result.push(child);
    if(linked(child)&&child.content?.some(item=>headingLevel(item.content?.[0])!==null))active=result.length-1;
    else if(child.type==='horizontalRule'||child.type==='orderedList'&&child.attrs?.numberingStyle==='multilevel')active=-1;
   }
  }
  return result.length===next.content!.length&&result.every((child,i)=>child===next.content![i])?next:{...next,content:result};
 }
 return visit(content);
}
