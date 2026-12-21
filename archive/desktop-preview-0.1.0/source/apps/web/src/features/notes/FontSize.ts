import {Mark,mergeAttributes,type Editor} from '@tiptap/core';
import {parseFontSize,validFontSize} from '../../../../../packages/shared/src/font-size';

declare module '@tiptap/core'{interface Commands<ReturnType>{fontSize:{setFontSize:(size:number|null)=>ReturnType}}}
export function selectionFontSize(editor:Editor):number|null{
 const size=editor.isActive('codeBlock')?editor.getAttributes('codeBlock').fontSize:editor.getAttributes('fontSize').size;
 return validFontSize(size)?size:null;
}
export const FontSize=Mark.create({
 name:'fontSize',
 addAttributes(){return {size:{default:null,parseHTML:element=>parseFontSize(element.style.fontSize),renderHTML:attrs=>validFontSize(attrs.size)?{style:`font-size:${attrs.size}pt`}:{}}};},
 parseHTML(){return [{style:'font-size',getAttrs:value=>{const size=parseFontSize(value);return size===null?false:{size};}}];},
 renderHTML({HTMLAttributes}){return ['span',mergeAttributes(HTMLAttributes),0];},
 addGlobalAttributes(){return [{types:['codeBlock'],attributes:{fontSize:{default:null,parseHTML:element=>parseFontSize(element.style.fontSize),renderHTML:attrs=>validFontSize(attrs.fontSize)?{style:`font-size:${attrs.fontSize}pt`}:{}}}}];},
 addCommands(){return {setFontSize:size=>({chain,state})=>{
  if(size!==null&&!validFontSize(size))return false;
  const run=chain(),blocks=new Map<number,Record<string,unknown>>();
  for(const {$from,$to} of state.selection.ranges)state.doc.nodesBetween($from.pos,$to.pos,(node,pos)=>{if(node.type.name==='codeBlock')blocks.set(pos,{...node.attrs,fontSize:size});});
  if(state.selection.empty&&state.selection.$from.parent.type.name==='codeBlock'&&!blocks.size)blocks.set(state.selection.$from.before(),{...state.selection.$from.parent.attrs,fontSize:size});
  for(const [pos,attrs] of blocks)run.command(({tr})=>{tr.setNodeMarkup(pos,undefined,attrs);return true;});
  if(!state.selection.empty||state.selection.$from.parent.type.name!=='codeBlock'){if(size===null)run.unsetMark('fontSize');else run.setMark('fontSize',{size});}
  return run.run();
 }};},
});
