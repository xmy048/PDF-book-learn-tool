import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {useEditorState,type Editor} from '@tiptap/react';
import type {EditorState,Transaction} from '@tiptap/pm/state';
import {closeHistory} from '@tiptap/pm/history';
import {IndentIncrease,IndentDecrease} from 'lucide-react';
import {orderedListStart,validListStart} from '../../../../../packages/shared/src/list-numbering';
import {scheme,type Scheme} from '../../../../../packages/shared/src/numbering-plan';
import {changeLinkedHeadingLevel,linkedHeading} from './HeadingNumbering';
import {listContext,numberState} from './NumberingState';
import {insertAfterNumber} from './NoteListItem';
import {NumberingDialog} from './NumberingDialog';

type Context=NonNullable<ReturnType<typeof listContext>>;
function previous(state:EditorState,ctx:Context){
 const {$from}=state.selection,parent=$from.node(ctx.depth-1);
 let pos=ctx.pos;
 for(let i=$from.index(ctx.depth-1)-1;i>=0;i--){
  const node=parent.child(i);pos-=node.nodeSize;
  if(node.type.name!=='orderedList'||!!node.attrs.independent!==!!ctx.list.attrs.independent)continue;
  const item=numberState(state.doc).items.get(pos+node.nodeSize-1-node.lastChild!.nodeSize);
  if(item&&item.level===ctx.level&&validListStart(item.value+1))return {pos,next:item.value+1};
 }
 return null;
}
function update(tr:Transaction,pos:number,attrs:Record<string,unknown>){
 const node=tr.doc.nodeAt(pos)!;tr.setNodeMarkup(pos,undefined,{...node.attrs,...attrs});
}
function updateGroup(tr:Transaction,ctx:Context,attrs:Record<string,unknown>){
 const id=ctx.root.attrs.seriesId;
 tr.doc.descendants((node,pos)=>{if(node.type.name==='orderedList'&&(pos===ctx.rootPos||id&&node.attrs.seriesId===id))update(tr,pos,attrs);});
}
export function NumberedListTools({editor}:{editor:Editor|null}){
 const list=useEditorState({editor,selector:({editor})=>{
  if(!editor)return null;const ctx=listContext(editor.state);if(!ctx)return null;
  return {pos:ctx.pos,level:ctx.level,start:orderedListStart(ctx.list.attrs.start),current:ctx.entry.value,linked:ctx.linked,
   multi:ctx.root.attrs.numberingStyle==='multilevel',continuation:previous(editor.state,ctx)?.next??null,
   canSink:ctx.level<9&&editor.can().sinkListItem('listItem'),canLift:ctx.level>1};
 }});
 const details=useRef<HTMLDetailsElement>(null),[value,setValue]=useState('1'),[error,setError]=useState('');
 const [editingItem,setEditingItem]=useState(false);
 const [popup,setPopup]=useState<{x:number;y:number}|null>(null),[dialog,setDialog]=useState<Scheme|null>(null);
 useEffect(()=>{setValue(String(list?.start??1));setError('');},[list?.pos,list?.start]);
 useEffect(()=>{
  if(!editor)return;
  const el=editor.view.dom;
  function menuPosition(e:MouseEvent){
   const target=e.target as Element,li=target.closest('ol>li'),first=li?.firstElementChild;
   if(!li||!first||target.closest('td,th,pre,ul>li,button,img,[contenteditable=false]')||!editor!.state.selection.empty)return -1;
   if(target!==li&&!first.contains(target))return -1;
   return editor!.view.posAtDOM(first,0);
  }
  // Right-click focus can wrap the toolbar and shift the row under the pointer
  // before contextmenu fires. Defer focus until after the row is resolved.
  function deferFocus(e:MouseEvent){if(e.button===2&&menuPosition(e)>=0)e.preventDefault();}
  function menu(e:MouseEvent){
   const pos=menuPosition(e);if(pos<0)return;
   e.preventDefault();editor!.commands.setTextSelection(pos);editor!.view.focus();
   setEditingItem(false);setError('');setPopup({x:Math.max(4,Math.min(innerWidth-216,e.clientX)),y:Math.max(4,Math.min(innerHeight-404,e.clientY))});
  }
  el.addEventListener('mousedown',deferFocus,true);el.addEventListener('contextmenu',menu);
  return ()=>{el.removeEventListener('mousedown',deferFocus,true);el.removeEventListener('contextmenu',menu);};
 },[editor]);
 useEffect(()=>{
  if(!popup)return;
  function dismiss(e:Event){if(!(e.target as Element)?.closest?.('.number-context'))setPopup(null);}
  function escape(e:KeyboardEvent){if(e.key==='Escape'){e.preventDefault();setPopup(null);editor?.view.focus();}}
  document.addEventListener('pointerdown',dismiss,true);document.addEventListener('keydown',escape,true);window.addEventListener('wheel',dismiss,true);
  return ()=>{document.removeEventListener('pointerdown',dismiss,true);document.removeEventListener('keydown',escape,true);window.removeEventListener('wheel',dismiss,true);};
 },[popup,editor]);
 if(!editor||!list)return null;
 function close(){if(details.current)details.current.open=false;setPopup(null);setDialog(null);editor!.view.focus();}
 function change(fn:(ctx:Context,tr:Transaction)=>void){
  const ctx=listContext(editor!.state);if(!ctx)return;
  const tr=closeHistory(editor!.state.tr);fn(ctx,tr);editor!.view.dispatch(tr);editor!.view.dispatch(closeHistory(editor!.state.tr).setMeta('addToHistory',false));close();
 }
 function configure(){const ctx=listContext(editor!.state)!;close();
  const initial=ctx.root.attrs.scheme??scheme();
  if(ctx.root.attrs.start>1&&ctx.root.attrs.start!==initial.levels[0].start){const copy=structuredClone(initial);copy.levels[0].start=ctx.root.attrs.start;setDialog(copy);return;}
  setDialog(initial);}
 function setStyle(multi:boolean){change((ctx,tr)=>{
  updateGroup(tr,ctx,{numberingStyle:multi?'multilevel':null,headingLinked:multi,scheme:multi?scheme():null});
 });}
 function apply(start:number,continueList=false){
  if(!validListStart(start)){setError('请输入 1 至 999999999 的整数');return;}
  change((ctx,tr)=>{
   const prior=continueList&&previous(editor!.state,ctx);
   if(prior&&ctx.rootPos===ctx.pos){
    const attrs=tr.doc.nodeAt(prior.pos)!.attrs,seriesId=attrs.seriesId??crypto.randomUUID();
    update(tr,prior.pos,{seriesId});update(tr,ctx.pos,{seriesId,start,continued:true,scheme:attrs.scheme,numberingStyle:attrs.numberingStyle,headingLinked:attrs.headingLinked});
   }else update(tr,ctx.pos,{start,continued:prior?true:null,...(ctx.root.attrs.continued&&ctx.rootPos===ctx.pos?{seriesId:crypto.randomUUID()}: {})});
   update(tr,ctx.pos+1,{numberValue:prior?null:start});
  });
 }
 function numberHere(n:number|null){
  if(n!==null&&!validListStart(n)){setError('请输入 1 至 999999999 的整数');return;}
  change((ctx,tr)=>update(tr,ctx.itemPos,{numberValue:n}));
 }
 function levelHere(level:number){change((ctx,tr)=>{
  update(tr,ctx.itemPos,{numberLevel:level,numberValue:null});
  const heading=linkedHeading(editor!.state),style=ctx.rules.levels[level-1].heading;
  if(!ctx.root.attrs.scheme&&ctx.root.attrs.numberingStyle==='multilevel')updateGroup(tr,ctx,{scheme:ctx.rules});
  if(heading)tr.setNodeMarkup(heading.pos,style?editor!.schema.nodes.heading:editor!.schema.nodes.paragraph,style?{level:style}:{});
 });}
 function indent(delta:1|-1){close();changeLinkedHeadingLevel(editor!,delta);}
 function insert(mode:'same'|'child'|'body'){close();insertAfterNumber(editor!,mode);}
 function openSettings(){setEditingItem(true);setError('');setValue(String(list!.current));}
 return <><details ref={details} className="note-numbering-settings">
  <summary title="修改自动编号，或接续前面的步骤" onClick={()=>{if(!details.current?.open){setValue(String(list.start));setError('');}}}>编号设置</summary>
  <div className="note-numbering-popover" onKeyDown={e=>{if(e.nativeEvent.isComposing)return;if(e.key==='Enter'&&e.target instanceof HTMLInputElement&&e.target.type==='number'){e.preventDefault();apply(Number(value));}if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}}}>
   <label>编号样式<select aria-label="编号样式" value={list.multi?'multilevel':'decimal'} onChange={e=>setStyle(e.target.value==='multilevel')}><option value="decimal">普通：1. → 1. → 1.</option><option value="multilevel">多级：1. →（1）→（a）</option></select></label>
   {list.multi&&<label className="heading-numbering-toggle"><input aria-label="标题与编号联动" type="checkbox" checked={list.linked} onChange={e=>change((ctx,tr)=>updateGroup(tr,ctx,{headingLinked:e.target.checked}))}/>标题与编号联动</label>}
   <button onClick={configure}>多级编号设置…</button>
   <label>起始编号<input aria-label="起始编号" type="number" min="1" max="999999999" step="1" value={value} onChange={e=>{setValue(e.target.value);setError('');}}/></label>
   <div className="number-pair"><button onClick={()=>apply(Number(value))}>应用编号</button><button onClick={()=>numberHere(Number(value))}>仅从此项开始</button></div>
   <button onClick={()=>apply(1)}>从 1 重新编号</button>
   <button disabled={list.continuation===null} title={list.continuation===null?'前面没有同层级的编号列表':`当前列表将从 ${list.continuation} 开始`} onClick={()=>apply(list.continuation!,true)}>接续前段编号</button>
   <small>当前第 {list.level} 级。Tab 降一级，Shift+Tab 升一级。右键编号可在下方插入正文。</small>
   {error&&<span role="alert">{error}</span>}
  </div>
 </details><button aria-label="增加编号层级" title="增加编号层级（Tab）" aria-keyshortcuts="Tab" disabled={!list.canSink} onClick={()=>indent(1)}><IndentIncrease size={16}/></button><button aria-label="减少编号层级" title="减少编号层级（Shift+Tab）" aria-keyshortcuts="Shift+Tab" disabled={!list.canLift} onClick={()=>indent(-1)}><IndentDecrease size={16}/></button>
 {popup&&createPortal(<div className="number-context" role="menu" style={{left:popup.x,top:popup.y}} onMouseDown={e=>{if((e.target as Element).closest('button'))e.preventDefault();}}>
  <button onClick={()=>{const ctx=listContext(editor.state)!;if(!ctx.index&&list.continuation)apply(list.continuation,true);else numberHere(null);}}>继续上一组编号</button>
  <button onClick={()=>numberHere(1)}>从此项重新编号</button>{editingItem?<form onSubmit={e=>{e.preventDefault();numberHere(Number(value));}}><label>当前项<input autoFocus aria-label="当前项编号值" type="number" min={1} max={999999999} required value={value} onChange={e=>setValue(e.target.value)}/></label><button type="submit">应用到当前项</button>{error&&<span role="alert">{error}</span>}</form>:<button onClick={openSettings}>设置编号值…</button>}
  <hr/><button disabled={!list.canLift} onClick={()=>indent(-1)}>提升一级 <small>Shift + Tab</small></button><button disabled={!list.canSink} onClick={()=>indent(1)}>降低一级 <small>Tab</small></button>
  <label>更改编号级别<select aria-label="更改编号级别" value={list.level} onChange={e=>levelHere(+e.target.value)}>{Array.from({length:9},(_,i)=><option value={i+1} key={i}>第 {i+1} 级</option>)}</select></label>
  <hr/><button onClick={()=>{close();editor.commands.toggleOrderedList();}}>取消编号</button>
  <button onClick={()=>insert('body')}>编号下方插入正文</button><button onClick={()=>insert('same')}>插入同级编号</button><button disabled={list.level===9} onClick={()=>insert('child')}>插入下级编号</button>
  <hr/><button onClick={configure}>多级编号设置…</button>
 </div>,document.body)}
 {dialog&&<NumberingDialog initial={dialog} current={list.level} linked={!list.multi||list.linked} cancel={close} save={(rules,linked)=>change((ctx,tr)=>{
  updateGroup(tr,ctx,{scheme:rules,numberingStyle:'multilevel',headingLinked:linked});
  if(dialog.levels[0].start!==rules.levels[0].start){
   update(tr,ctx.rootPos,{start:rules.levels[0].start});update(tr,ctx.rootPos+1,{numberValue:null});
  }
 })}/>}
 </>;
}
