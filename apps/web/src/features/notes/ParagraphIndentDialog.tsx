import {useEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {Editor} from '@tiptap/core';
import {TextQuote} from 'lucide-react';
import {applyIndent,bodyParagraphs,isListBody} from './ParagraphIndent';
import {maxIndent,noIndent,validIndent,type ParagraphIndent} from '../../../../../packages/shared/src/paragraph-indent';

export function ParagraphIndentTool({editor}:{editor:Editor|null}){
 const [open,setOpen]=useState(false);
 return <><button className="paragraph-indent-tool" aria-label="段落缩进" title="设置正文的左右、首行或悬挂缩进" disabled={!editor} onClick={()=>setOpen(true)}><TextQuote size={15}/>段落缩进</button>
 {open&&editor&&<IndentDialog editor={editor} close={()=>setOpen(false)}/>}</>;
}
function IndentDialog({editor,close:unmount}:{editor:Editor;close:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 function close(){
  ref.current?.close();
  unmount();
  if(!editor.isDestroyed)editor.view.focus();
 }
 const [initial]=useState(()=>editor.state);
 const [selected]=useState(()=>bodyParagraphs(initial));
 const [all,setAll]=useState(false);
 const [whole]=useState(()=>bodyParagraphs(initial,true));
 const targets=all?whole:selected;
 const [patch,setPatch]=useState<Partial<ParagraphIndent>>({});
 useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close();},[]);
 const sample=targets.values().next().value??noIndent;
 const listBodies=useMemo(()=>[...targets].filter(([pos])=>isListBody(initial.doc,pos)),[initial,targets]);
 const listInset=useMemo(()=>{
  if(!listBodies.length)return 0;
  const item=editor.view.nodeDOM(listBodies[0][0])?.parentElement;
  if(!item)return 0;
  const block=item.closest('td,th,blockquote')??editor.view.dom;
  const base=item.getBoundingClientRect().left-block.getBoundingClientRect().left;
  return Math.max(0,base+parseFloat(getComputedStyle(item).getPropertyValue('--body-offset')||'0'))/parseFloat(getComputedStyle(item).fontSize);
 },[editor,listBodies]);
 const origins=new Set(listBodies.map(([,value])=>!!value.flushLeft));
 const origin=patch.flushLeft!==undefined?patch.flushLeft:origins.size===1?origins.has(true):undefined;
 function common(key:'first'|'left'|'right'){
  if(key in patch)return patch[key];
  for(const indent of targets.values())if(indent[key]!==sample[key])return undefined;
  return sample[key];
 }
 const [specialMode,setSpecialMode]=useState<string>();
 const first=common('first'),kind=specialMode??(first===undefined?'mixed':first===0?'none':first<0?'hanging':'first');
 function changeMode(mode:string,amount=Math.abs(first??0)||2){
  setSpecialMode(mode);
  setPatch({...patch,first:mode==='none'?0:mode==='first'?amount:-amount});
 }
 const preview={...sample,...patch},valid=validIndent(preview)&&!(kind==='first'&&preview.first<0.1||kind==='hanging'&&preview.first>-0.1);
 const disabled=!targets.size;
 function field(key:'first'|'left'|'right',label:string){
  const value=common(key),special=key==='first';
  return <label>{label}<span><input aria-label={label} type="number" min={special?0.1:0} max={maxIndent} step="any" required={value!==undefined} disabled={disabled||special&&(kind==='none'||kind==='mixed')} placeholder="混合" value={value===undefined||Number.isNaN(value)?'':special&&kind==='hanging'?-value:value} onChange={e=>setPatch({...patch,[key]:e.target.valueAsNumber*(special&&kind==='hanging'?-1:1)})}/>字符</span></label>;
 }
 return createPortal(<dialog ref={ref} className="number-dialog indent-dialog" aria-label="段落缩进" onCancel={close} onMouseDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}>
  <form onSubmit={e=>{e.preventDefault();if(valid&&!disabled&&editor.state.doc===initial.doc){applyIndent(editor,targets,patch);close();}}}>
   <header><strong>段落缩进</strong><button type="button" aria-label="关闭段落缩进" onClick={close}>×</button></header>
   <div className="indent-fields">
    <label className="indent-scope">应用范围<select value={all?'all':'selection'} onChange={e=>setAll(e.target.value==='all')}>
     <option value="selection">{initial.selection.empty?'当前段落':`选中正文（${selected.size} 段）`}</option><option value="all">整篇已有正文（{whole.size} 段）</option>
    </select></label>
    {listBodies.length>0&&<label className="indent-scope">编号下正文起点<select aria-label="编号下正文起点" value={origin===undefined?'mixed':origin?'edge':'list'} onChange={e=>setPatch({...patch,flushLeft:e.target.value==='edge'})}>
     {origin===undefined&&<option disabled value="mixed">混合</option>}<option value="list">跟随编号设置</option><option value="edge">笔记左边界</option>
    </select></label>}
    {field('left','左缩进')}{field('right','右缩进')}
    <label>特殊格式<select disabled={disabled} value={kind} onChange={e=>changeMode(e.target.value)}>
     {kind==='mixed'&&<option value="mixed" disabled>混合</option>}<option value="none">无</option><option value="first">首行缩进</option><option value="hanging">悬挂缩进</option>
    </select></label>{field('first','缩进量')}
    <div className="indent-presets"><button type="button" disabled={disabled} onClick={()=>changeMode('first',2)}>首行缩进 2 字符</button>{listBodies.length>0&&<button type="button" onClick={()=>{setSpecialMode('none');setPatch({...patch,first:0,left:0,flushLeft:true});}}>靠左顶格</button>}<span>预览</span></div>
    <div className="indent-preview">{valid&&<p style={{paddingLeft:`${preview.left+Math.max(0,-preview.first)+(origin===false?listInset:0)}em`,paddingRight:`${preview.right}em`,textIndent:`${preview.first}em`}}>阅读教材时，可以把关键步骤整理成笔记。段落换行后，第二行和后面的文字会按这里设置的位置对齐。</p>}</div>
    <small>{disabled?'请先点击正文，或切换到整篇已有正文。编号行请在多级编号设置中调整。':!valid?`左右缩进为 0～${maxIndent} 字符，特殊缩进量为 0.1～${maxIndent} 字符。`:all?'跳过标题、编号行、表格和代码块。':listBodies.length?'选择「靠左顶格」可去掉编号留白。也可在正文开头按退格键。':'只调整正文。混合值未修改时，各段保留原设置。'}</small>
   </div>
   <footer><button type="button" onClick={()=>{setSpecialMode('none');setPatch({...noIndent,flushLeft:true});}}>重置缩进</button><button type="button" onClick={close}>取消</button><button type="submit" disabled={!valid||disabled}>应用</button></footer>
  </form>
 </dialog>,document.body);
}
