import {validIndent} from './paragraph-indent';
import {numberingPlan,validScheme,type NumberPlan} from './numbering-plan';
import {sourceQuoteOutline} from './source-quote-outline';
import type {EditorNode,MindMapData} from './index';
import {validFontSize} from './font-size';
import {validTextColor,HEADING_SCALES} from './note-style';
import {hasFlushBody,needsHtmlTable,tableHtml} from './table-html';
import {validRowHeight} from './table-size';
import {orderedListStart,validListStart} from './list-numbering';
import {normalizeHeadingNumbering} from './heading-numbering';
function html(value:unknown){return String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
// Markdown still parses text between inline HTML tags. Character references
// keep punctuation literal instead of introducing emphasis, code or links.
function markdownHtmlText(value:unknown){return String(value).replace(/[!-/:-@\[-`{-~]/g,character=>`&#${character.charCodeAt(0)};`);}
export function validateMindMap(data:MindMapData):MindMapData{
 if(!data||!Array.isArray(data.nodes)||data.nodes.length>2000)throw Error('思维导图格式或大小无效');const map=new Map(data.nodes.map(n=>[n.id,n]));if(map.size!==data.nodes.length)throw Error('思维导图节点重复');
 if(!map.has(data.rootId)||map.get(data.rootId)!.parentId!==null||data.nodes.filter(n=>n.parentId===null).length!==1)throw Error('思维导图需要一个根节点');
 for(const n of data.nodes){if(typeof n.text!=='string')throw Error('节点文字无效');const seen=new Set<string>();let current:typeof n|undefined=n;while(current){if(seen.has(current.id))throw Error('思维导图不能有环');seen.add(current.id);if(current.parentId&&!map.has(current.parentId))throw Error('父节点不存在');current=current.parentId?map.get(current.parentId):undefined;}}
 return data;
}
const allowed=new Set(['doc','paragraph','text','heading','bulletList','orderedList','listItem','blockquote','codeBlock','hardBreak','horizontalRule','image','table','tableRow','tableHeader','tableCell','mindMap','noteLink','sourceQuote']);
export function validateContent(node:EditorNode,depth=0):void{
 if(depth>50||!node||!allowed.has(node.type))throw Error('不支持的笔记内容');
 if(node.type==='paragraph'&&node.attrs?.indent!=null&&!validIndent(node.attrs.indent))throw Error('正文段落缩进设置无效');
 if(node.type==='mindMap')validateMindMap(node.attrs?.data as MindMapData);
 if(node.type==='listItem'){
  const {numberValue,numberLevel}=node.attrs??{};
  if(numberValue!=null&&!validListStart(numberValue)||numberLevel!=null&&(!validListStart(numberLevel)||numberLevel>9))throw Error('编号值或级别无效');
 }
 if(node.type==='orderedList'){
  const {seriesId,scheme,independent,continued}=node.attrs??{};
  if(seriesId!=null&&(typeof seriesId!=='string'||!/^[-\w]{1,80}$/.test(seriesId))||scheme!=null&&!validScheme(scheme)||[independent,continued].some(v=>v!=null&&typeof v!=='boolean'))throw Error('多级编号方案无效');
 }
 if(node.type==='orderedList'&&node.attrs?.numberingStyle!=null&&node.attrs.numberingStyle!=='multilevel')throw Error('不支持的编号样式');
 if(node.type==='orderedList'&&node.attrs?.headingLinked!=null&&typeof node.attrs.headingLinked!=='boolean')throw Error('标题编号联动设置无效');
 if(node.type==='heading'&&node.attrs?.numberingExcluded!=null&&typeof node.attrs.numberingExcluded!=='boolean')throw Error('标题编号设置无效');
 if(node.type==='sourceQuote'&&(typeof node.attrs?.anchorId!=='string'||typeof node.attrs?.quote!=='string'||!Number.isInteger(node.attrs?.pageIndex)||Number(node.attrs?.pageIndex)<0))throw Error('原文引用块格式无效');
 if(node.type==='sourceQuote'){const {outlineTitle,outlineLevel}=node.attrs??{};if(outlineTitle!=null&&(typeof outlineTitle!=='string'||outlineTitle.length>500))throw Error('引用大纲标题需要不超过 500 字的文字');if(outlineLevel!=null&&(!Number.isInteger(outlineLevel)||Number(outlineLevel)<0||Number(outlineLevel)>6))throw Error('引用大纲层级需要 0 至 6 的整数');}
 if(node.type==='codeBlock'&&node.attrs?.fontSize!=null&&!validFontSize(node.attrs.fontSize))throw Error('字号需要 6 至 72 磅的数字');
 if(node.type==='tableRow'&&node.attrs?.height!=null&&!validRowHeight(node.attrs.height))throw Error('行高需要 28 至 16384 像素的整数');
 if(node.type==='doc'&&node.attrs?.defaultFontSize!=null&&!validFontSize(node.attrs.defaultFontSize))throw Error('默认字号需要 6 至 72 磅的数字');
 if(node.type==='doc'&&node.attrs?.defaultColor!=null&&!validTextColor(node.attrs.defaultColor)||node.type==='codeBlock'&&node.attrs?.textColor!=null&&!validTextColor(node.attrs.textColor))throw Error('文字颜色需要六位十六进制颜色');
 if(node.type==='image'){
  for(const key of ['assetId','originalAssetId']){const id=node.attrs?.[key];if(id!=null&&(typeof id!=='string'||!/^[\w-]+$/.test(id)))throw Error('图片资产 ID 无效');}
  for(const key of ['width','height']){const size=node.attrs?.[key];if(size!=null&&(typeof size!=='number'||!Number.isInteger(size)||size<1||size>16384))throw Error('图片尺寸需要 1 至 16384 的整数');}
 }
 for(const mark of node.marks??[]){if(!['bold','italic','strike','code','link','underline','fontSize','textColor'].includes(mark.type))throw Error('不支持的文本样式');if(mark.type==='fontSize'&&!validFontSize(mark.attrs?.size))throw Error('字号需要 6 至 72 磅的数字');if(mark.type==='textColor'&&!validTextColor(mark.attrs?.color))throw Error('文字颜色需要六位十六进制颜色');if(mark.type==='link'&&!/^(https?:|mailto:)/i.test(String(mark.attrs?.href)))throw Error('链接只支持 http、https、mailto');}
 for(const child of node.content??[])validateContent(child,depth+1);
}
export function extractSearchText(node:EditorNode):string{
 const pieces=[node.text??''];for(const mark of node.marks??[])if(mark.type==='link')pieces.push(String(mark.attrs?.href??''));
 if(node.type==='image')pieces.push(String(node.attrs?.alt??''),String(node.attrs?.caption??''));if(node.type==='noteLink')pieces.push(String(node.attrs?.label??''));
 if(node.type==='sourceQuote')pieces.push(String(node.attrs?.quote??''),String(node.attrs?.sectionTitle??''),sourceQuoteOutline(node.attrs).title);
 if(node.type==='mindMap'){const data=node.attrs?.data as MindMapData;pieces.push(...(data?.nodes??[]).map(n=>n.text));}
 pieces.push(...(node.content??[]).map(extractSearchText));return pieces.filter(Boolean).join(node.type==='text'?'':'\n');
}
export function contentAssets(node:EditorNode):string[]{return [...(node.type==='image'?[node.attrs?.assetId,node.attrs?.originalAssetId].filter((id):id is string=>typeof id==='string'):[]),...(node.content??[]).flatMap(contentAssets)];}
export function contentReferences(node:EditorNode):string[]{return [...(node.type==='noteLink'&&typeof node.attrs?.noteId==='string'?[node.attrs.noteId]:[]),...(node.type==='mindMap'?((node.attrs?.data as MindMapData)?.nodes??[]).flatMap(n=>n.linkedNoteId?[n.linkedNoteId]:[]):[]),...(node.content??[]).flatMap(contentReferences)];}
export type MarkdownContext={numbers?:NumberPlan;assetUrl?:(assetId:string)=>string|undefined;noteUrl?:(noteId:string)=>string|undefined;textStyle?:{fontSize?:number;color?:string};multilevelDepth?:number;listDepth?:number};
export function toMarkdown(node:EditorNode,context:MarkdownContext={}):string{
 const inner=()=> (node.content??[]).map(child=>toMarkdown(child,context)).join('');
 switch(node.type){
 case 'doc':{const doc=normalizeHeadingNumbering(node);context={...context,numbers:numberingPlan(doc)};return (doc.content??[]).map(child=>toMarkdown(child,{...context,textStyle:{fontSize:validFontSize(node.attrs?.defaultFontSize)?node.attrs.defaultFontSize:undefined,color:validTextColor(node.attrs?.defaultColor)?node.attrs.defaultColor:undefined}})).join('');}
 case 'text':{
  const marks=node.marks??[],localSize=marks.find(mark=>mark.type==='fontSize')?.attrs?.size,localColor=marks.find(mark=>mark.type==='textColor')?.attrs?.color,link=marks.find(mark=>mark.type==='link');
  const size=validFontSize(localSize)?localSize:context.textStyle?.fontSize,color=validTextColor(localColor)?localColor:context.textStyle?.color;
  if(size!==undefined||validTextColor(color)){
   let text=markdownHtmlText(node.text??'');
   for(const mark of marks){const tag=({bold:'strong',italic:'em',code:'code',underline:'u',strike:'s'} as Record<string,string>)[mark.type];if(tag)text=`<${tag}>${text}</${tag}>`;}
   if(link)text=`<a href="${html(link.attrs?.href??'')}">${text}</a>`;
   return `<span style="${[size!==undefined?`font-size:${size}pt`:'',validTextColor(color)?`color:${color}`:''].filter(Boolean).join(';')}">${text}</span>`;
  }
  let text=node.text??'';
  for(const mark of marks){if(mark.type==='bold')text=`**${text}**`;if(mark.type==='italic')text=`*${text}*`;if(mark.type==='code')text='`'+text+'`';}
  return link?`[${text}](${String(link.attrs?.href??'')})`:text;
 }
 case 'paragraph':return (validIndent(node.attrs?.indent)?tableHtml(node,context):inner())+'\n\n';case 'heading':{const level=Number(node.attrs?.level??2),style=context.textStyle;return '#'.repeat(level)+' '+(node.content??[]).map(child=>toMarkdown(child,{...context,textStyle:style?{...style,fontSize:style.fontSize===undefined?undefined:style.fontSize*(HEADING_SCALES[level]??1)}:undefined})).join('')+'\n\n';}
 case 'hardBreak':return '\n';case 'horizontalRule':return '\n---\n';
 case 'codeBlock':{const text=(node.content??[]).map(n=>n.text??'').join(''),size=validFontSize(node.attrs?.fontSize)?node.attrs.fontSize:context.textStyle?.fontSize,color=validTextColor(node.attrs?.textColor)?node.attrs.textColor:context.textStyle?.color;if(size!==undefined||validTextColor(color))return `<pre style="${[size!==undefined?`font-size:${size}pt`:'',validTextColor(color)?`color:${color}`:''].filter(Boolean).join(';')}"><code${node.attrs?.language?` class="language-${html(node.attrs.language)}"`:''}>${markdownHtmlText(text)}</code></pre>\n\n`;const longest=Math.max(2,...[...text.matchAll(/`+/g)].map(m=>m[0].length));const fence='`'.repeat(longest+1);return `${fence}${node.attrs?.language??''}\n${text}\n${fence}\n\n`;}
 case 'bulletList':case 'orderedList':{
  const start=orderedListStart(node.attrs?.start),items=node.content??[];
  if((node.type==='orderedList'&&node.attrs?.numberingStyle==='multilevel')||hasFlushBody(node))return tableHtml(node,context)+'\n\n';
  if(node.type==='orderedList'&&items.length&&!validListStart(start+items.length-1))return tableHtml(node,context)+'\n\n';
  return items.map((n,i)=>{const marker=node.type==='orderedList'?`${context.numbers?.get(n)?.value??start+i}. `:'- ';return marker+toMarkdown(n,context).trim().replace(/\n/g,'\n'+' '.repeat(marker.length));}).join('\n')+'\n\n';
 }
 case 'listItem':return inner();case 'blockquote':return inner().trim().split('\n').map(x=>'> '+x).join('\n')+'\n\n';
 case 'image':{
  const attrs=node.attrs??{},escape=(v:unknown)=>String(v).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const sizes=['width','height'].filter(k=>typeof attrs[k]==='number'&&Number.isInteger(attrs[k])&&Number(attrs[k])>0&&Number(attrs[k])<=16384).map(k=>`${k}="${attrs[k]}"`);
  const url=context.assetUrl?.(String(attrs.assetId??''))??`assets/${encodeURIComponent(String(attrs.assetId??''))}`;
  const image=sizes.length?`<img src="${escape(url)}" alt="${escape(attrs.alt??'图片')}" ${sizes.join(' ')} />`:`![${String(attrs.alt??'图片').replace(/([\\\[\]])/g,'\\$1')}](${url})`;
  return image+`\n\n${attrs.caption??''}\n\n`;
 }
 case 'noteLink':return `[${node.attrs?.label??'关联笔记'}](${context.noteUrl?.(String(node.attrs?.noteId??''))??`#note-${node.attrs?.noteId}`})`;
 case 'sourceQuote':{const {level,title}=sourceQuoteOutline(node.attrs);return (title?(level?'#'.repeat(level)+' ':'')+markdownHtmlText(title)+'\n\n':'')+String(node.attrs?.quote??'区域引用').split('\n').map(line=>'> '+line).join('\n')+`\n> ${node.attrs?.sectionTitle||'原文引用'} · PDF 第 ${Number(node.attrs?.pageIndex)+1} 页\n\n`;}
 case 'mindMap':{const d=node.attrs?.data as MindMapData;const walk=(id:string,depth:number):string=>{const n=d.nodes.find(n=>n.id===id);if(!n)return '';return '  '.repeat(depth)+'- '+n.text+'\n'+d.nodes.filter(x=>x.parentId===id).map(x=>walk(x.id,depth+1)).join('');};return walk(d.rootId,0)+'\n';}
 case 'table':{if(needsHtmlTable(node))return tableHtml(node,context)+'\n\n';const rows=node.content??[];return rows.map((r,i)=>'| '+(r.content??[]).map(c=>toMarkdown(c,context).trim().replace(/\|/g,'\\|').replace(/\n/g,'<br>')).join(' | ')+' |\n'+(i===0?'| '+(r.content??[]).map(()=>'---').join(' | ')+' |\n':'')).join('')+'\n';}
 default:return inner();
 }
}
