import {Extension,Mark,mergeAttributes,type Editor} from '@tiptap/core';
import {Plugin} from '@tiptap/pm/state';
import {validFontSize} from '../../../../../packages/shared/src/font-size';
import {noteStyle,validTextColor,parseTextColor} from '../../../../../packages/shared/src/note-style';

declare module '@tiptap/core'{interface Commands<ReturnType>{noteStyle:{setNoteStyle:(style:{fontSize?:number|null;color?:string|null})=>ReturnType};textColor:{setTextColor:(color:string|null)=>ReturnType}}}
export const NoteStyle=Extension.create({
 name:'noteStyle',
 addGlobalAttributes(){return [{types:['doc'],attributes:{defaultFontSize:{default:null},defaultColor:{default:null}}}];},
 addCommands(){return {setNoteStyle:style=>({tr,dispatch})=>{
  if(style.fontSize!=null&&!validFontSize(style.fontSize)||style.color!=null&&!validTextColor(style.color))return false;
  if(dispatch){if(style.fontSize!==undefined)tr.setDocAttribute('defaultFontSize',style.fontSize);if(style.color!==undefined)tr.setDocAttribute('defaultColor',style.color);}
  return true;
 }};},
 addProseMirrorPlugins(){return [new Plugin({props:{attributes:state=>{
  const style=noteStyle(state.doc.attrs);
  return {style:`--note-font-size:${style.fontSize}pt;--note-text-color:${style.color};--note-code-size:${validFontSize(state.doc.attrs.defaultFontSize)?style.fontSize+'pt':'12px'}`};
 }}})];},
});
export function selectionTextColor(editor:Editor):string|null{
 const color=editor.isActive('codeBlock')?editor.getAttributes('codeBlock').textColor:editor.getAttributes('textColor').color;
 return validTextColor(color)?color:null;
}
export const TextColor=Mark.create({
 name:'textColor',
 addAttributes(){return {color:{default:null,parseHTML:element=>parseTextColor(element.style.color),renderHTML:attrs=>validTextColor(attrs.color)?{style:`color:${attrs.color}`}:{}}};},
 parseHTML(){return [{style:'color',getAttrs:value=>{const color=parseTextColor(value);return color?{color}:false;}}];},
 renderHTML({HTMLAttributes}){return ['span',mergeAttributes(HTMLAttributes),0];},
 addGlobalAttributes(){return [{types:['codeBlock'],attributes:{textColor:{default:null,parseHTML:element=>parseTextColor(element.style.color),renderHTML:attrs=>validTextColor(attrs.textColor)?{style:`color:${attrs.textColor}`}:{}}}}];},
 addCommands(){return {setTextColor:color=>({chain,state})=>{
  if(color!==null&&!validTextColor(color))return false;
  const run=chain(),blocks=new Map<number,Record<string,unknown>>();
  for(const {$from,$to} of state.selection.ranges)state.doc.nodesBetween($from.pos,$to.pos,(node,pos)=>{if(node.type.name==='codeBlock')blocks.set(pos,{...node.attrs,textColor:color});});
  if(state.selection.empty&&state.selection.$from.parent.type.name==='codeBlock'&&!blocks.size)blocks.set(state.selection.$from.before(),{...state.selection.$from.parent.attrs,textColor:color});
  for(const [pos,attrs] of blocks)run.command(({tr})=>{tr.setNodeMarkup(pos,undefined,attrs);return true;});
  if(!state.selection.empty||state.selection.$from.parent.type.name!=='codeBlock'){if(color===null)run.unsetMark('textColor');else run.setMark('textColor',{color});}
  return run.run();
 }};},
});
