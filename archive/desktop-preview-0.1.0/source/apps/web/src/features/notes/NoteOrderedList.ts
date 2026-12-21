import {OrderedList} from '@tiptap/extension-list';
import {findParentNode} from '@tiptap/core';
import {Fragment} from '@tiptap/pm/model';
import {TextSelection} from '@tiptap/pm/state';
import type {Transaction} from '@tiptap/pm/state';
import {canJoin} from '@tiptap/pm/transform';

function joinCompatibleLists(tr:Transaction,backwards:boolean){
 const list=findParentNode(node=>node.type.name==='orderedList')(tr.selection);if(!list)return true;
 const pos=backwards?list.pos:list.pos+list.node.nodeSize,$pos=tr.doc.resolve(pos),before=$pos.nodeBefore,after=$pos.nodeAfter;
 if(before?.type.name!=='orderedList'||after?.type.name!=='orderedList')return true;
 const type=(value:unknown)=>!value||value==='1'?null:value;
 if(before.attrs.seriesId&&after.attrs.seriesId&&before.attrs.seriesId!==after.attrs.seriesId||before.attrs.independent!==after.attrs.independent)return true;
 if(type(before.attrs.type)!==type(after.attrs.type)||(before.attrs.numberingStyle??null)!==(after.attrs.numberingStyle??null)||(before.attrs.headingLinked??null)!==(after.attrs.headingLinked??null))return true;
 if(canJoin(tr.doc,pos))tr.join(pos);return true;
}
function markHeadingExclusion(tr:Transaction,excluded:boolean){
 const {from,to}=tr.selection;
 tr.doc.nodesBetween(from,to,(node,pos)=>{if(node.type.name==='heading'&&(node.attrs.numberingExcluded===true)!==excluded)tr.setNodeMarkup(pos,undefined,{...node.attrs,numberingExcluded:excluded?true:null});});
 return true;
}

export const NoteOrderedList=OrderedList.extend({
 addAttributes(){return {...this.parent?.(),seriesId:{default:null,rendered:false},scheme:{default:null,rendered:false},continued:{default:null,rendered:false},independent:{default:null,rendered:false},numberingStyle:{
  default:null,
  parseHTML:element=>element.getAttribute('data-numbering-style')==='multilevel'?'multilevel':null,
  renderHTML:attrs=>attrs.numberingStyle==='multilevel'?{'data-numbering-style':'multilevel'}:{},
 },headingLinked:{default:null,parseHTML:element=>element.hasAttribute('data-heading-linked')?element.getAttribute('data-heading-linked')==='true':null,renderHTML:attrs=>typeof attrs.headingLinked==='boolean'?{'data-heading-linked':String(attrs.headingLinked)}:{}}};},
 addCommands(){
  const parent=this.parent!();
  return {...parent,toggleOrderedList:()=>props=>{
   const {state,chain,commands,can}=props,range=state.selection.$from.blockRange(state.selection.$to);
   if(!range)return false;
   const list=findParentNode(node=>node.type.name==='orderedList'||node.type.name==='bulletList')(state.selection);
   const {$from,$to}=state.selection;
   if(list?.node.type.name==='orderedList'&&$from.node(-1)?.type.name==='listItem'&&$from.index(-1)>0&&$from.sameParent($to)&&$from.parent.type.name==='paragraph'){
    return chain().wrapInList('orderedList',{independent:true,headingLinked:false,seriesId:crypto.randomUUID()}).run();
   }
   const all=state.selection.from===0&&state.selection.to===state.doc.content.size;
   // Keep upstream removal/whole-document selection handling. Creating or
   // converting a list needs joins that compare our numbering style too.
   const removing=list?.node.type.name==='orderedList'&&range.depth>=1&&range.depth-list.depth<=1||all&&state.doc.childCount===1&&state.doc.firstChild!.type.name==='orderedList';
   if(removing){
    // Lifting an inner item promotes it, which is not the same as removing
    // its marker. Keep the text and children in place without moving siblings.
    if(state.selection.empty&&list?.node.type.name==='orderedList'&&$from.node(-1).type.name==='listItem'&&$from.index(-1)===0){
     const pos=$from.before(-1),idx=$from.index(-2),item=$from.node(-1),offset=$from.parentOffset;
     if(idx>0&&($from.depth>3||idx+1<list.node.childCount)&&canJoin(state.doc,pos))return commands.command(({tr})=>{
      markHeadingExclusion(tr,true);tr.join(pos);tr.setSelection(TextSelection.create(tr.doc,pos+offset));return true;
     });
     if($from.depth>3&&$from.node(-3).type.name==='listItem'&&(list.node.childCount>1||list.node.attrs.independent||$from.parent.type.name!=='heading')){
      return commands.command(({tr})=>{
       markHeadingExclusion(tr,true);
       const first=tr.doc.nodeAt(pos)!,rest=list.node.content.cut(item.nodeSize);
       const blocks=rest.size?first.content.append(Fragment.from(list.node.copy(rest))):first.content;
       tr.replaceWith(list.pos,list.pos+list.node.nodeSize,blocks);tr.setSelection(TextSelection.create(tr.doc,list.pos+1+offset));return true;
      });
     }
    }
    const from=state.selection.$from;let linked=false,levels=0;
    for(let d=from.depth;d>0;d--){const node=from.node(d);if(node.type.name==='listItem')levels++;if(node.type.name==='orderedList'&&node.attrs.independent)break;if(node.type.name==='orderedList'&&node.attrs.numberingStyle==='multilevel'&&node.attrs.headingLinked!==false)linked=true;}
    if(linked&&from.parent.type.name==='heading'){
     const remove=chain().command(({tr})=>markHeadingExclusion(tr,true));for(let i=0;i<levels;i++)remove.liftListItem('listItem');return remove.run();
    }
    return chain().command(({tr})=>markHeadingExclusion(tr,true)).command(context=>parent.toggleOrderedList!()(context)).run();
   }
   if(all&&state.doc.childCount===1&&state.doc.firstChild!.type.name==='bulletList')return chain().command(({tr})=>markHeadingExclusion(tr,false)).command(context=>parent.toggleOrderedList!()(context)).run();
   const run=chain().command(({tr})=>markHeadingExclusion(tr,false));
   if(list?.node.type.name==='bulletList'&&range.depth>=1&&range.depth-list.depth<=1){
    run.command(({tr})=>{tr.setNodeMarkup(list.pos,state.schema.nodes.orderedList);return true;});
   }else{
    run.command(()=>can().wrapInList('orderedList')||commands.clearNodes()).wrapInList('orderedList');
   }
   return run.command(({tr})=>joinCompatibleLists(tr,true)).command(({tr})=>joinCompatibleLists(tr,false)).run();
  }};
 },
});
