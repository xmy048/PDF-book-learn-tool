import type {ParagraphIndent} from '../../../../../packages/shared/src/paragraph-indent';
import {Extension} from '@tiptap/core';
import {Plugin,PluginKey,type EditorState,type Transaction} from '@tiptap/pm/state';
import type {Mark,Node as ProseMirrorNode} from '@tiptap/pm/model';
import {closeHistory} from '@tiptap/pm/history';
import {validFontSize} from '../../../../../packages/shared/src/font-size';
import {validTextColor} from '../../../../../packages/shared/src/note-style';

const paintable=new Set(['bold','italic','underline','strike','code','fontSize','textColor']);
export type TextFormat={marks:readonly Mark[];indent?:ParagraphIndent|null;block:'paragraph'|'heading'|null;level?:number;fontSize:number|null;textColor:string|null};
export const painterKey=new PluginKey<TextFormat|null>('note-format-painter');
export function captureTextFormat(state:EditorState):TextFormat|null{
 const {selection}=state;let parent:ProseMirrorNode|null=selection.$from.parent,marks=state.storedMarks??selection.$from.marks();
 if(!selection.empty){let found=false;for(const {$from,$to} of selection.ranges)state.doc.nodesBetween($from.pos,$to.pos,(node,_pos,container)=>{if(found)return false;if(node.isText){marks=node.marks;parent=container;found=true;}return !found;});}
 if(!parent?.isTextblock)return null;
 const block=parent.type.name==='heading'?'heading':parent.type.name==='paragraph'?'paragraph':null;
 const size=parent.type.name==='codeBlock'?parent.attrs.fontSize:marks.find(mark=>mark.type.name==='fontSize')?.attrs.size;
 const color=parent.type.name==='codeBlock'?parent.attrs.textColor:marks.find(mark=>mark.type.name==='textColor')?.attrs.color;
 const copied=marks.filter(mark=>paintable.has(mark.type.name));
 if(validFontSize(size)&&!copied.some(mark=>mark.type.name==='fontSize'))copied.push(state.schema.marks.fontSize.create({size}));
 if(validTextColor(color)&&state.schema.marks.textColor&&!copied.some(mark=>mark.type.name==='textColor'))copied.push(state.schema.marks.textColor.create({color}));
 return {marks:copied,block,indent:parent.attrs.indent??null,level:block==='heading'?parent.attrs.level:undefined,fontSize:validFontSize(size)?size:null,textColor:validTextColor(color)?color:null};
}
export function paintTextFormat(tr:Transaction,format:TextFormat):boolean{
 const {selection}=tr,ranges=selection.ranges.map(({$from,$to})=>({from:$from.pos,to:$to.pos}));
 if(selection.empty){if(!selection.$from.parent.isTextblock)return false;ranges[0]={from:selection.$from.start(),to:selection.$from.end()};}
 const blocks=new Map<number,ProseMirrorNode>();
 for(const {from,to} of ranges)tr.doc.nodesBetween(from,to,(node,pos)=>{if(node.isTextblock)blocks.set(pos,node);});
 if(!blocks.size&&selection.$from.parent.isTextblock)blocks.set(selection.$from.before(),selection.$from.parent);
 if(!blocks.size)return false;
 // Only copy visual marks. Links, reference IDs and non-text blocks retain
 // their own meaning and targets throughout the formatting transaction.
 for(const {from,to} of ranges){
  for(const name of paintable){const type=tr.doc.type.schema.marks[name];if(type)tr.removeMark(from,to,type);}
  for(const mark of format.marks)tr.addMark(from,to,mark);
 }
 for(const [pos,node] of blocks){
  if(node.type.name==='codeBlock'){tr.setNodeMarkup(pos,undefined,{...node.attrs,fontSize:format.fontSize,textColor:format.textColor});continue;}
  if(!format.block||!['paragraph','heading'].includes(node.type.name))continue;
  const type=tr.doc.type.schema.nodes[format.block],resolved=tr.doc.resolve(pos);
  if(resolved.parent.canReplaceWith(resolved.index(),resolved.index()+1,type))tr.setNodeMarkup(pos,type,format.block==='heading'?{...node.attrs,level:format.level}:{...node.attrs,...(selection.empty?{indent:format.indent??null}:{})});
 }
 if(selection.empty&&selection.$from.parent.type.name!=='codeBlock')tr.setStoredMarks([...selection.$from.marks().filter(mark=>!paintable.has(mark.type.name)),...format.marks]);
 return true;
}
declare module '@tiptap/core'{interface Commands<ReturnType>{formatPainter:{startFormatPainter:()=>ReturnType;cancelFormatPainter:()=>ReturnType;applyFormatPainter:()=>ReturnType}}}
export const FormatPainter=Extension.create({
 name:'formatPainter',
 addCommands(){return {
  startFormatPainter:()=>({state,tr})=>{const format=captureTextFormat(state);if(!format)return false;tr.setMeta(painterKey,format).setMeta('addToHistory',false);return true;},
  cancelFormatPainter:()=>({tr})=>{tr.setMeta(painterKey,null).setMeta('addToHistory',false);return true;},
  applyFormatPainter:()=>({state,tr})=>{const format=painterKey.getState(state);if(!format||!paintTextFormat(tr,format))return false;closeHistory(tr).setMeta(painterKey,null).setMeta('format-painter-applied',true);return true;},
 };},
 addProseMirrorPlugins(){
  const editor=this.editor;let frame=0;
  return [new Plugin<TextFormat|null>({key:painterKey,
   state:{init:()=>null,apply(tr,previous){const format=tr.getMeta(painterKey);return format!==undefined?format:tr.docChanged?null:previous;}},
   appendTransaction(transactions,_old,state){if(transactions.some(tr=>tr.getMeta('format-painter-applied')))return closeHistory(state.tr).setMeta('addToHistory',false);return null;},
   props:{attributes:state=>{const attrs:Record<string,string>={};if(painterKey.getState(state))attrs['data-format-painter']='active';return attrs;},
    handleKeyDown(_view,event){if(!painterKey.getState(editor.state))return false;if(event.key==='Escape'){editor.commands.cancelFormatPainter();return true;}if(event.key==='Enter'){return editor.commands.applyFormatPainter();}return false;},
    handleDOMEvents:{mouseup(_view,event){if(event.button!==0||!painterKey.getState(editor.state))return false;cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{if(!editor.isDestroyed&&painterKey.getState(editor.state))editor.commands.applyFormatPainter();});return false;}},
   },view:()=>({destroy(){cancelAnimationFrame(frame);}}),
  })];
 },
});
