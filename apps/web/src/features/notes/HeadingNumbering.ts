import {Extension,type Editor} from '@tiptap/core';
import {Plugin,PluginKey,TextSelection,NodeSelection,AllSelection,type EditorState} from '@tiptap/pm/state';
import {listContext,numberState,persistLevels} from './NumberingState';
import {CellSelection} from '@tiptap/pm/tables';
import {closeHistory} from '@tiptap/pm/history';
import type {Node as PMNode} from '@tiptap/pm/model';
import {normalizeHeadingNumbering} from '../../../../../packages/shared/src/heading-numbering';
import type {EditorNode} from '../../../../../packages/shared/src';
export const noteListHintKey=new PluginKey<string>('note-list-indent-hint');

export function linkedHeading(state:EditorState){
 const ctx=listContext(state),node=ctx?.item.firstChild;
 if(!ctx?.linked||node?.type.name!=='heading')return null;
 const level=ctx.rules.levels.findIndex(r=>r.heading===node.attrs.level)+1;
 return level?{node,pos:ctx.itemPos+1,level}:null;
}
export function changeLinkedHeadingLevel(editor:Editor,delta:number):boolean|null{
 const ctx=listContext(editor.state);if(!ctx)return null;
 const current=linkedHeading(editor.state),level=(current?.level??ctx.level)+delta;
 if(level<1||level>9||delta>0&&!editor.can().sinkListItem('listItem'))return false;
 const heading=ctx.rules.levels[level-1].heading;
 const chain=editor.chain().focus().command(({tr})=>{
  closeHistory(tr);
  if(current)tr.setNodeMarkup(current.pos,heading?tr.doc.type.schema.nodes.heading:tr.doc.type.schema.nodes.paragraph,heading?{level:heading}:{});
  tr.setNodeMarkup(ctx.itemPos,undefined,{...ctx.item.attrs,numberLevel:level,numberValue:null});return true;
 });
 if(!current||!heading){if(delta>0)chain.sinkListItem('listItem');else if(ctx.depth>1&&!ctx.list.attrs.independent)chain.liftListItem('listItem');}
 const result=chain.run();
 editor.commands.command(({tr})=>{closeHistory(tr).setMeta('addToHistory',false);return true;});return result;
}

// List containers move; all other nodes retain their reading order and text.
// Map bookmarks by those stable nodes so typing does not jump to the note end.
function positionMapper(before:PMNode,after:PMNode){
 const old=new Map<number,number>(),positions:number[]=[];
 before.descendants((node,pos)=>{if(!['orderedList','listItem'].includes(node.type.name))old.set(pos,old.size);});
 after.descendants((node,pos)=>{if(!['orderedList','listItem'].includes(node.type.name))positions.push(pos);});
 return (pos:number)=>{
  const direct=old.get(pos);if(direct!==undefined)return positions[direct]??pos;
  const resolved=before.resolve(pos);
  for(let d=resolved.depth;d>0;d--){const start=resolved.before(d),index=old.get(start);if(index!==undefined)return Math.min(after.content.size,positions[index]+pos-start);}
  return Math.min(pos,after.content.size);
 };
}
export const HeadingNumbering=Extension.create({
 name:'headingNumbering',
 addGlobalAttributes(){return [{types:['heading'],attributes:{numberingExcluded:{default:null,parseHTML:element=>element.getAttribute('data-numbering-excluded')==='true'?true:null,renderHTML:attrs=>attrs.numberingExcluded===true?{'data-numbering-excluded':'true'}:{}}}}];},
 addProseMirrorPlugins(){return [new Plugin<string>({key:noteListHintKey,state:{init:()=>'',apply:(tr,previous)=>{const hint=tr.getMeta(noteListHintKey);return typeof hint==='string'?hint:tr.docChanged||tr.selectionSet?'':previous;}}}),new Plugin({props:{decorations:state=>numberState(state.doc).decorations},appendTransaction(transactions,_old,state){
  if(!transactions.some(tr=>tr.docChanged))return null;
  const content=state.doc.toJSON() as EditorNode,normalized=normalizeHeadingNumbering(content);
  const next=normalized===content?state.doc:state.schema.nodeFromJSON(normalized);
  if(next.eq(state.doc)){
   const tr=state.tr;persistLevels(tr);return tr.docChanged?tr:null;
  }
  const map=positionMapper(state.doc,next),selection=state.selection,tr=state.tr.replaceWith(0,state.doc.content.size,next.content);
  if(selection instanceof AllSelection)tr.setSelection(new AllSelection(tr.doc));
  else if(selection instanceof CellSelection)tr.setSelection(new CellSelection(tr.doc.resolve(map(selection.$anchorCell.pos)),tr.doc.resolve(map(selection.$headCell.pos))));
  else if(selection instanceof NodeSelection&&tr.doc.nodeAt(map(selection.from))&&NodeSelection.isSelectable(tr.doc.nodeAt(map(selection.from))!))tr.setSelection(NodeSelection.create(tr.doc,map(selection.from)));
  else tr.setSelection(TextSelection.create(tr.doc,map(selection.anchor),map(selection.head)));
  persistLevels(tr);return tr;
 }})];},
});
