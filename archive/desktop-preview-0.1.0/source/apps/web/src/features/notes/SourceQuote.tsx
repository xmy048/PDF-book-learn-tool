import {createContext,useContext,useState,createElement} from 'react';
import {Node,mergeAttributes} from '@tiptap/core';
import {closeHistory} from '@tiptap/pm/history';
import {NodeViewWrapper,ReactNodeViewRenderer,type NodeViewProps} from '@tiptap/react';
import {Crosshair,X,ListTree} from 'lucide-react';
import {sourceQuoteOutline} from '../../../../../packages/shared/src/source-quote-outline';
export const SourceQuoteContext=createContext<(id:string)=>void>(()=>{});
function SourceQuoteView({node,deleteNode,editor,updateAttributes}:NodeViewProps){
 const locate=useContext(SourceQuoteContext),[settings,setSettings]=useState(false),outline=sourceQuoteOutline(node.attrs);
 const boundary=()=>editor.view.dispatch(closeHistory(editor.state.tr));
 return <NodeViewWrapper className="source-quote-block" data-source-anchor={node.attrs.anchorId} contentEditable={false}>
  {outline.title&&createElement(outline.level?'h'+outline.level:'p',{className:'source-quote-outline-title'},outline.title)}
  <button type="button" className="source-quote" title="定位到 PDF 原文" onClick={()=>locate(node.attrs.anchorId)}><span>{node.attrs.sectionTitle||'原文引用'} · PDF 第 {Number(node.attrs.pageIndex)+1} 页 <Crosshair size={12}/></span><p>{node.attrs.quote||'教材图片 / 区域引用'}</p></button>
  <button type="button" className="source-quote-settings-toggle" aria-label="引用大纲设置" title="设置引用标题和大纲级别" aria-expanded={settings} onClick={()=>{boundary();setSettings(!settings);}}><ListTree size={14}/></button>
  <button type="button" className="source-quote-remove" aria-label="移除此引用" title="移除笔记中的引用" onClick={()=>{boundary();deleteNode();boundary();}}><X size={13}/></button>
  {settings&&<div className="source-quote-settings" role="group" aria-label="引用大纲设置">
   <label>大纲显示文字<input aria-label="引用大纲标题" maxLength={500} value={String(node.attrs.outlineTitle??'')} placeholder="留空时使用原句摘要" onFocus={boundary} onBlur={boundary} onChange={e=>updateAttributes({outlineTitle:e.target.value})}/></label>
   <label>段落格式<select aria-label="引用段落格式" value={outline.level} onChange={e=>{boundary();updateAttributes({outlineLevel:Number(e.target.value)});boundary();}}><option value="0">正文（不进入大纲）</option>{['一级标题','二级标题','三级标题','四级标题','五级标题','六级标题'].map((label,index)=><option key={label} value={index+1}>{label}</option>)}</select></label>
   <p>选择标题级别后，导出的 Word 和 Markdown 会以此名称生成大纲项。原句和 PDF 定位保留。</p>
  </div>}
 </NodeViewWrapper>;
}
export const SourceQuoteExtension=Node.create({
 name:'sourceQuote',group:'block',atom:true,
 addAttributes(){return {
  anchorId:{default:''},quote:{default:''},pageIndex:{default:0,parseHTML:element=>{const n=Number(element.getAttribute('pageIndex'));return Number.isInteger(n)&&n>=0?n:0;}},sectionTitle:{default:''},
  outlineTitle:{default:'',parseHTML:element=>(element.getAttribute('data-outline-title')??element.getAttribute('outlineTitle')??'').slice(0,500),renderHTML:attrs=>({'data-outline-title':attrs.outlineTitle})},
  outlineLevel:{default:0,parseHTML:element=>{const n=Number(element.getAttribute('data-outline-level')??element.getAttribute('outlineLevel'));return Number.isInteger(n)&&n>=0&&n<=6?n:0;},renderHTML:attrs=>({'data-outline-level':attrs.outlineLevel})},
 };},
 parseHTML(){return [{tag:'div[data-source-quote]'}];},
 renderHTML({HTMLAttributes}){return ['div',mergeAttributes(HTMLAttributes,{'data-source-quote':''})];},
 addNodeView(){return ReactNodeViewRenderer(SourceQuoteView);}
});
