import {Extension,type Editor} from '@tiptap/core';
import {listContext} from './NumberingState';
import {closeHistory} from '@tiptap/pm/history';
import type {EditorState} from '@tiptap/pm/state';
import {validIndent,noIndent,indentCss,type ParagraphIndent} from '../../../../../packages/shared/src/paragraph-indent';

export const ParagraphIndentExtension=Extension.create({
 name:'paragraphIndent',priority:110,
 addKeyboardShortcuts(){return {Backspace:()=>{
  const {state}=this.editor,{$from,empty}=state.selection;
  if(!empty||$from.parentOffset!==0||$from.parent.type.name!=='paragraph'||!$from.parent.content.size||$from.node(-1)?.type.name!=='listItem'||$from.index(-1)===0)return false;
  const indent=$from.parent.attrs.indent??noIndent;
  if((indent.flushLeft||listContext(state)?.rules.bodyIndent===false)&&!indent.left&&!indent.first)return false;
  applyIndent(this.editor,bodyParagraphs(state),{left:0,first:0,flushLeft:true});
  return true;
 }};},
 addGlobalAttributes(){return [{types:['paragraph'],attributes:{indent:{
  default:null,keepOnSplit:true,
  parseHTML:el=>{
   const parts=el.getAttribute('data-indent')?.split(',').map(Number);
   if(parts?.length!==3)return null;
   const [left,right,first]=parts,value={left,right,first,...(el.dataset.flushLeft==='true'?{flushLeft:true}:{})};return validIndent(value)?value:null;
  },
  renderHTML:({indent})=>validIndent(indent)?{'data-indent':[indent.left,indent.right,indent.first].join(','),...(indent.flushLeft?{'data-flush-left':'true'}:{}),style:indentCss(indent)}:{},
 }}}];},
});

// Ignore the marker paragraph: its position is managed by the numbering scheme.
export function bodyParagraphs({doc,selection}:EditorState,all=false){
 const result=new Map<number,ParagraphIndent>();
 const ranges=all?[{from:0,to:doc.content.size}]:selection.ranges.map(({$from,$to})=>({from:$from.pos,to:$to.pos}));
 for(const {from,to} of ranges)doc.nodesBetween(from,to,(node,pos,parent,index)=>{
  if(all&&node.type.name==='table')return false;
  if(node.type.name!=='paragraph')return !node.isTextblock;
  if(parent?.type.name==='listItem'&&index===0)return false;
  if(from!==to&&pos+1===to)return false;
  result.set(pos,validIndent(node.attrs.indent)?node.attrs.indent:noIndent);
  return false;
 });
 return result;
}
export function isListBody(doc:EditorState['doc'],pos:number){
 const at=doc.resolve(pos);
 return at.parent.type.name==='listItem'&&at.index()>0;
}
export function applyIndent(editor:Editor,targets:Map<number,ParagraphIndent>,patch:Partial<ParagraphIndent>){
 const {tr}=editor.state;
 for(const [pos,before] of targets){
  const indent={...before,...patch};
  if(!indent.flushLeft||!isListBody(tr.doc,pos))delete indent.flushLeft;
  if(!validIndent(indent)||before.left===indent.left&&before.right===indent.right&&before.first===indent.first&&!!before.flushLeft===!!indent.flushLeft)continue;
  tr.setNodeAttribute(pos,'indent',indent.left||indent.right||indent.first||indent.flushLeft?indent:null);
 }
 if(tr.docChanged){
  editor.view.dispatch(closeHistory(tr));
  editor.view.dispatch(closeHistory(editor.state.tr));
 }
}
