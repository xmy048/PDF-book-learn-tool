import {ParagraphIndentTool} from './ParagraphIndentDialog';
import {useEditorState,type Editor} from '@tiptap/react';
import {Bold,Italic,List,ListOrdered,Code2,ImagePlus,Link as LinkIcon,Quote,Network,Table2,Paintbrush} from 'lucide-react';
import {selectionFontSize} from './FontSize';
import {TableTools} from './TableTools';
import {NumberedListTools} from './NumberedListTools';
import {noteListHintKey} from './HeadingNumbering';
import {selectionTextColor} from './NoteStyle';
import {noteStyle} from '../../../../../packages/shared/src/note-style';
import {captureTextFormat,painterKey} from './FormatPainter';
import {newMindMap} from '../knowledge/MindMapBlock';
import type {NoteDTO} from '../../../../../packages/shared/src';

const headings=[['1','一级标题'],['2','二级标题'],['3','三级标题'],['4','四级标题'],['5','五级标题'],['6','六级标题']];
const fontSizes=[6,8,9,10,10.5,11,12,14,16,18,20,22,24,26,28,32,36,48,72];
export function NoteToolbar({editor,notes,currentNoteId,onInsertImage}:{editor:Editor|null;notes:NoteDTO[];currentNoteId:string;onInsertImage:()=>void}){
 const state=useEditorState({editor,selector:({editor})=>editor?{
  heading:editor.isActive('heading')?String(editor.getAttributes('heading').level):'0',
  bold:editor.isActive('bold'),italic:editor.isActive('italic'),list:editor.isActive('bulletList'),orderedList:editor.isActive('orderedList'),quote:editor.isActive('blockquote'),code:editor.isActive('codeBlock'),table:editor.isActive('table'),
  fontSize:selectionFontSize(editor),textColor:selectionTextColor(editor),defaults:noteStyle(editor.state.doc.attrs),painting:!!painterKey.getState(editor.state),canPaint:!!captureTextFormat(editor.state),
  listHint:noteListHintKey.getState(editor.state)??'',
 }:null});
 const mac=/Mac|iPhone|iPad/.test(navigator.platform),modifier=mac?'⌘':'Ctrl',keyModifier=mac?'Meta':'Control';
 return <div className="editor-toolbar" role="group" aria-label="笔记格式工具栏" onMouseDown={event=>{if((event.target as Element).closest('button'))event.preventDefault();}}>
  <details className="note-style-settings"><summary>整篇样式</summary><div className="note-style-popover"><strong>当前笔记的默认样式</strong><label>默认字号<select aria-label="默认字号" value={state?.defaults.fontSize??12} disabled={!editor} onChange={event=>editor?.commands.setNoteStyle({fontSize:Number(event.target.value)})}>{fontSizes.map(size=><option key={size} value={size}>{size} 磅</option>)}{state?.defaults.fontSize&&!fontSizes.includes(state.defaults.fontSize)&&<option value={state.defaults.fontSize}>{state.defaults.fontSize} 磅</option>}</select></label><label>默认颜色<input type="color" aria-label="默认文字颜色" value={state?.defaults.color??'#222222'} disabled={!editor} onChange={event=>editor?.commands.setNoteStyle({color:event.target.value})}/></label><button disabled={!editor} onClick={()=>editor?.commands.setNoteStyle({fontSize:null,color:null})}>重置整篇样式</button><small>自动保存到当前笔记。已单独设置的文字格式优先。</small></div></details>
  <select className="paragraph-style-select" aria-label="段落格式" title={`正文：${modifier}+Alt+0；一至六级标题：${modifier}+Alt+1～6`} disabled={!editor} value={state?.heading??'0'} onChange={event=>{
   if(event.target.value==='0')editor?.chain().focus().setParagraph().run();
   else editor?.chain().focus().setHeading({level:Number(event.target.value) as 1|2|3|4|5|6}).run();
  }}><option value="0">正文</option>{headings.map(([level,label])=><option key={level} value={level}>{label}</option>)}</select>
  <ParagraphIndentTool editor={editor}/>
  <select className="font-size-select" aria-label="字号" title="选中文字调整字号，单位为磅；默认表示继承段落样式" disabled={!editor} value={state?.fontSize===null||state?.fontSize===undefined?'default':String(state.fontSize)} onChange={event=>editor?.chain().focus().setFontSize(event.target.value==='default'?null:Number(event.target.value)).run()}><option value="default">字号：默认</option>{state?.fontSize&&!fontSizes.includes(state.fontSize)&&<option value={String(state.fontSize)}>{state.fontSize} 磅</option>}{fontSizes.map(size=><option key={size} value={String(size)}>{size} 磅</option>)}</select>
  <label className="note-text-color" title="设置选中文字的颜色；未选中文字时，设置接下来输入的文字颜色">文字色<input type="color" aria-label="文字颜色" value={state?.textColor??state?.defaults.color??'#222222'} disabled={!editor} onChange={event=>editor?.chain().focus().setTextColor(event.target.value).run()}/></label><button className="note-color-reset" title="清除选中文字单独设置的颜色，恢复跟随整篇默认颜色" aria-label="跟随默认颜色" disabled={!editor||!state?.textColor} onClick={()=>editor?.chain().focus().setTextColor(null).run()}>默认色</button>
  <button className="format-painter-button" aria-label="格式刷" title={state?.painting?'取消格式刷（Esc）':'先选择或点击格式来源，再点击格式刷，然后选中目标文字；点击目标段落可刷整段'} aria-pressed={state?.painting??false} disabled={!editor||!state?.canPaint&&!state?.painting} onClick={()=>{if(state?.painting)editor?.commands.cancelFormatPainter();else editor?.commands.startFormatPainter();}}><Paintbrush size={15}/><span>格式刷</span></button>
  <button aria-label="加粗" title={`加粗（${modifier}+B）`} aria-keyshortcuts={`${keyModifier}+b`} aria-pressed={state?.bold??false} disabled={!editor} onClick={()=>editor?.chain().focus().toggleBold().run()}><Bold size={15}/></button>
  <button aria-label="斜体" title={`斜体（${modifier}+I）`} aria-keyshortcuts={`${keyModifier}+i`} aria-pressed={state?.italic??false} disabled={!editor} onClick={()=>editor?.chain().focus().toggleItalic().run()}><Italic size={15}/></button>
  <button aria-label="列表" title={`无序列表（${modifier}+Shift+8）`} aria-keyshortcuts={`${keyModifier}+Shift+8`} aria-pressed={state?.list??false} disabled={!editor} onClick={()=>editor?.chain().focus().toggleBulletList().run()}><List size={16}/></button>
  <button aria-label="编号列表" title={`编号列表（${modifier}+Shift+7）；再次点击可取消编号`} aria-keyshortcuts={`${keyModifier}+Shift+7`} aria-pressed={state?.orderedList??false} disabled={!editor} onClick={()=>editor?.chain().focus().toggleOrderedList().run()}><ListOrdered size={16}/></button>
  <NumberedListTools editor={editor}/>
  <button aria-label="引用" title={`引用（${modifier}+Shift+B）`} aria-keyshortcuts={`${keyModifier}+Shift+b`} aria-pressed={state?.quote??false} disabled={!editor} onClick={()=>editor?.chain().focus().toggleBlockquote().run()}><Quote size={15}/></button>
  <button aria-label="代码块" title={`代码块（${modifier}+Alt+C）`} aria-keyshortcuts={`${keyModifier}+Alt+c`} aria-pressed={state?.code??false} disabled={!editor} onClick={()=>editor?.chain().focus().toggleCodeBlock({language:'c'}).run()}><Code2 size={17}/></button>
  <button aria-label="插入表格" title="插入表格" aria-pressed={state?.table??false} disabled={!editor} onClick={()=>editor?.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run()}><Table2 size={15}/></button>
  <button aria-label="插入图片" title="插入图片" disabled={!editor} onClick={onInsertImage}><ImagePlus size={16}/></button>
  <button aria-label="插入思维导图" title="插入思维导图" disabled={!editor} onClick={()=>editor?.chain().focus().insertContent({type:'mindMap',attrs:{data:newMindMap()}}).run()}><Network size={16}/></button>
  <select className="note-ref-select" aria-label="引用笔记" title="引用其他笔记" disabled={!editor} value="" onChange={event=>{const note=notes.find(item=>item.id===event.target.value);if(note)editor?.chain().focus().insertContent({type:'noteLink',attrs:{noteId:note.id,label:note.title}}).run();}}><option value="">引用笔记</option>{notes.filter(note=>note.id!==currentNoteId).map(note=><option key={note.id} value={note.id}>{note.title}</option>)}</select>
  <button aria-label="外部链接" title="插入外部链接" disabled={!editor} onClick={()=>{const href=prompt('输入外部链接（https://…）');if(href&&/^(https?:|mailto:)/i.test(href))editor?.chain().focus().extendMarkRange('link').setLink({href}).run();}}><LinkIcon size={15}/></button>
  {state?.painting&&<span className="format-painter-hint" role="status">已复制格式，请选中文字或点击目标段落；Esc 取消</span>}
  {state?.listHint&&<span className="note-list-hint" role="status">{state.listHint}</span>}
  <TableTools editor={editor}/>
 </div>;
}
