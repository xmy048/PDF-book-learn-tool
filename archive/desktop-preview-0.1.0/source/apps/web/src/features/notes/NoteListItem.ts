import {canJoin} from '@tiptap/pm/transform';
import {TextSelection} from '@tiptap/pm/state';
import {closeHistory} from '@tiptap/pm/history';
import {ListItem} from '@tiptap/extension-list';
import type {Editor} from '@tiptap/core';
import {changeLinkedHeadingLevel,linkedHeading,noteListHintKey} from './HeadingNumbering';
import {listContext} from './NumberingState';

function indentWithTab(editor:Editor,delta:1|-1){
 const {$from}=editor.state.selection;
 if(!['paragraph','heading'].includes($from.parent.type.name)||$from.node(-1)?.type.name!=='listItem')return false;
 const handled=changeLinkedHeadingLevel(editor,delta)??(delta===1?editor.commands.sinkListItem('listItem'):editor.commands.liftListItem('listItem'));
 if(!handled){
  const hint=delta<0?'当前已是最高编号级别。':listContext(editor.state)?.level===9?'最多支持九级编号。':'当前项前没有同级项目可作为父项；先新建下一项，再按 Tab。';
  editor.commands.command(({tr})=>{tr.setMeta(noteListHintKey,hint);return true;});
 }
 return true;
}

export function insertAfterNumber(editor:Editor,mode:'body'|'same'|'child'){
 const ctx=listContext(editor.state);if(!ctx)return false;
 const {schema,tr}=editor.state,{itemPos,item,level,rules}=ctx;
 const child=mode==='child',target=level+Number(child);if(target>9)return false;
 const heading=mode!=='body'&&linkedHeading(editor.state)&&rules.levels[target-1].heading;
 const block=heading?schema.nodes.heading.create({level:heading}):schema.nodes.paragraph.create();
 const newItem=schema.nodes.listItem.create({numberLevel:target},block);
 let pos=itemPos+item.nodeSize,offset=2;
 if(mode==='body'){
  pos=itemPos+1+item.firstChild!.nodeSize;offset=1;tr.insert(pos,block);
 }else if(child){
  const last=item.lastChild!;pos--;
  if(last.type.name==='orderedList'&&!last.attrs.independent)tr.insert(--pos,newItem);
  else{tr.insert(pos,schema.nodes.orderedList.create(null,newItem));offset=3;}
 }else tr.insert(pos,newItem);
 tr.setSelection(TextSelection.create(tr.doc,pos+offset));editor.view.dispatch(closeHistory(tr).scrollIntoView());editor.view.focus();return true;
}

function exitEmpty(editor:Editor){
 const {selection,doc,tr,schema}=editor.state,ctx=listContext(editor.state);
 if(!ctx||ctx.body||!selection.empty||selection.$from.parent.content.size)return false;
 if(!ctx.index||!canJoin(doc,ctx.itemPos))return editor.commands.toggleOrderedList();
 // Preserve all following blocks (including existing children) on the original
 // item. A lift would instead promote the rest of the nested list.
 tr.setNodeMarkup(ctx.itemPos+1,schema.nodes.paragraph).join(ctx.itemPos);
 tr.setSelection(TextSelection.create(tr.doc,ctx.itemPos));
 editor.view.dispatch(tr.scrollIntoView());return true;
}
function enter(editor:Editor){
 const ctx=listContext(editor.state),{selection}=editor.state;
 if(!ctx)return editor.commands.splitListItem('listItem');
 if(ctx.body)return editor.commands.splitBlock();
 if(ctx.rules.doubleEnter&&exitEmpty(editor))return true;
 const heading=linkedHeading(editor.state);
 if(heading&&selection.empty&&selection.$from.parentOffset===selection.$from.parent.content.size){
  if(ctx.rules.nextBody)return insertAfterNumber(editor,'body');
  return editor.chain().splitListItem('listItem',{numberLevel:ctx.level}).setHeading({level:heading.node.attrs.level}).run();
 }
 return editor.commands.splitListItem('listItem',{numberLevel:ctx.level});
}
export const NoteListItem=ListItem.extend({
 content:'(paragraph | heading) block*',
 addAttributes(){return {...this.parent?.(),numberLevel:{default:null,rendered:false},numberValue:{default:null,rendered:false,keepOnSplit:false}};},
 addKeyboardShortcuts(){return {...this.parent?.(),Enter:()=>enter(this.editor),Backspace:()=>exitEmpty(this.editor),Tab:()=>indentWithTab(this.editor,1),'Shift-Tab':()=>indentWithTab(this.editor,-1)};},
});
