import {validIndent,indentCss} from './paragraph-indent';
import {sourceQuoteOutline} from './source-quote-outline';
import type {EditorNode,MindMapData} from './index';
import {validFontSize} from './font-size';
import {validTextColor,HEADING_SCALES} from './note-style';
import type {MarkdownContext} from './content';
import {validRowHeight} from './table-size';
import {orderedListStart,multilevelListDepth,multilevelListMarker} from './list-numbering';
// Keep the HTML block on one physical line. Raw empty lines inside <pre>
// otherwise end a CommonMark HTML table block and reinterpret later code.
const escape=(value:unknown)=>String(value??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/\r\n?|\n/g,'&#10;');
const dimension=(value:unknown,max=16384):value is number=>typeof value==='number'&&Number.isInteger(value)&&value>0&&value<=max;
function textStyle(size:unknown,color:unknown){return [typeof size==='number'&&Number.isFinite(size)&&size>0?`font-size:${size}pt`:'',validTextColor(color)?`color:${color}`:''].filter(Boolean).join(';');}
export function hasFlushBody(list:EditorNode):boolean{
 return !!list.content?.some(item=>item.content?.some((block,index)=>index>0&&(
  block.type==='paragraph'&&validIndent(block.attrs?.indent)&&block.attrs.indent.flushLeft||
  (block.type==='orderedList'||block.type==='bulletList')&&hasFlushBody(block))));
}
export function needsHtmlTable(node:EditorNode){return (node.content??[]).some(row=>validRowHeight(row.attrs?.height)||(row.content??[]).some(cell=>Number(cell.attrs?.colspan)>1||Number(cell.attrs?.rowspan)>1||Array.isArray(cell.attrs?.colwidth)&&cell.attrs.colwidth.some(width=>dimension(width))));}
// Markdown tables cannot represent merged cells or column widths. Use an HTML
// table for those cases, rendering every cell's content as HTML as well.
export function tableHtml(node:EditorNode,context:MarkdownContext={}):string{
 const inner=()=>(node.content??[]).map(child=>tableHtml(child,context)).join('');
 const defaults=context.textStyle;
 const listDepth=context.listDepth??0;
 const padded=(node.type==='orderedList'||node.type==='bulletList')&&(listDepth||hasFlushBody(node))?' style="padding-left:3em"':'';
 switch(node.type){
  case 'text':{
   let text=escape(node.text),size:unknown,color:unknown,link:string|undefined;
   for(const mark of node.marks??[]){const tag=({bold:'strong',italic:'em',underline:'u',strike:'s',code:'code'} as Record<string,string>)[mark.type];if(tag)text=`<${tag}>${text}</${tag}>`;if(mark.type==='fontSize'&&validFontSize(mark.attrs?.size))size=mark.attrs.size;if(mark.type==='textColor'&&validTextColor(mark.attrs?.color))color=mark.attrs.color;if(mark.type==='link'&&/^(https?:|mailto:)/i.test(String(mark.attrs?.href)))link=String(mark.attrs?.href);}
   if(link)text=`<a href="${escape(link)}">${text}</a>`;const style=textStyle(size,color);return style?`<span style="${style}">${text}</span>`:text;
  }
  case 'table':{
   const widths=(node.content?.[0]?.content??[]).flatMap(cell=>Array.from({length:dimension(cell.attrs?.colspan,1000)?cell.attrs.colspan:1},(_,i)=>Array.isArray(cell.attrs?.colwidth)?cell.attrs.colwidth[i]:undefined));
   const resolved=widths.map(width=>dimension(width)?width:50),total=resolved.reduce((sum,width)=>sum+width,0);
   const cols='<colgroup>'+resolved.map(width=>`<col style="width:${width}px">`).join('')+'</colgroup>';
   const style=textStyle(defaults?.fontSize,defaults?.color);
   return `<table style="border-collapse:collapse;table-layout:fixed;width:${total}px${style?';'+style:''}">${cols}<tbody>${inner()}</tbody></table>`;
  }
  case 'tableRow':return `<tr${validRowHeight(node.attrs?.height)?` style="height:${node.attrs.height}px"`:''}>${inner()}</tr>`;
  case 'tableCell':case 'tableHeader':{
   const tag=node.type==='tableHeader'?'th':'td',attrs=['colspan','rowspan'].filter(key=>dimension(node.attrs?.[key],1000)&&Number(node.attrs?.[key])>1).map(key=>` ${key}="${node.attrs![key]}"`).join('');
   return `<${tag}${attrs} style="border:1px solid #d1d5db;padding:6px;overflow-wrap:anywhere;vertical-align:top">${inner()}</${tag}>`;
  }
  case 'paragraph':{
   const indent=node.attrs?.indent;
   if(!validIndent(indent))return '<p>'+inner()+'</p>';
   const style=textStyle(defaults?.fontSize,defaults?.color);
   const offset=indent.flushLeft&&listDepth?`margin-left:-${3*listDepth}em;`:'';
   return `<p style="${offset}${indentCss(indent)}${style?';'+style:''}">${inner()}</p>`;
  }
  case 'heading':{const level=dimension(node.attrs?.level,6)?node.attrs.level:2,style=textStyle(defaults?.fontSize===undefined?undefined:defaults.fontSize*(HEADING_SCALES[level]??1),undefined);return `<h${level}${style?` style="${style}"`:''}>${inner()}</h${level}>`;}
  case 'codeBlock':{const style=textStyle(validFontSize(node.attrs?.fontSize)?node.attrs.fontSize:defaults?.fontSize,validTextColor(node.attrs?.textColor)?node.attrs.textColor:defaults?.color);return `<pre style="white-space:pre-wrap;overflow-wrap:anywhere${style?';'+style:''}"><code${node.attrs?.language?` class="language-${escape(node.attrs.language)}"`:''}>${escape((node.content??[]).map(n=>n.text??'').join(''))}</code></pre>`;}
  case 'bulletList':return `<ul${padded}>`+(node.content??[]).map(item=>tableHtml(item,{...context,listDepth:listDepth+1})).join('')+'</ul>';
  case 'orderedList':{
   const start=orderedListStart(node.attrs?.start),depth=multilevelListDepth(node.attrs?.numberingStyle,node.attrs?.independent?undefined:context.multilevelDepth),startAttr=start===1?'':` start="${start}"`;
   if(depth===undefined){const children=(node.content??[]).map((item,i)=>{
    const value=context.numbers?.get(item)?.value,html=tableHtml(item,{...context,listDepth:listDepth+1,multilevelDepth:undefined});return value&&value!==start+i?html.replace('<li>',`<li value="${value}">`):html;
   });return `<ol${startAttr}${padded}>${children.join('')}</ol>`;}
   const childContext={...context,listDepth:listDepth+1,multilevelDepth:depth},style=textStyle(defaults?.fontSize,defaults?.color);
   const items=(node.content??[]).map((item,index)=>{
    // Markdown has no parenthesized list markers. Explicit marker text in a
    // semantic HTML list survives readers that do not support CSS counters.
    const marker=`<span data-list-marker="true">${escape(context.numbers?.get(item)?.marker??multilevelListMarker(start+index,depth))} </span>`,children=item.content??[];
    const textBlock=(child:EditorNode|undefined)=>child?.type==='paragraph'||child?.type==='heading';
    const body=children.map((child,i)=>{const rendered=tableHtml(child,childContext);return i===0&&textBlock(child)?rendered.replace(/^<(?:p|h[1-6])(?:\s[^>]*)?>/,tag=>tag+marker):rendered;}).join('');
    return '<li>'+(textBlock(children[0])?'':'<p>'+marker+'</p>')+body+'</li>';
   }).join('');
   return `<ol${startAttr}${node.attrs?.numberingStyle==='multilevel'?' data-numbering-style="multilevel"':''} style="list-style:none;padding-left:3em${style?';'+style:''}">${items}</ol>`;
  }
  case 'listItem':return '<li>'+inner()+'</li>';case 'blockquote':return '<blockquote>'+inner()+'</blockquote>';
  case 'hardBreak':return '<br>';case 'horizontalRule':return '<hr>';
  case 'image':{const url=context.assetUrl?.(String(node.attrs?.assetId??''))??'assets/'+encodeURIComponent(String(node.attrs?.assetId??'')),attrs=['width','height'].filter(key=>dimension(node.attrs?.[key])).map(key=>` ${key}="${node.attrs![key]}"`).join('');return `<img src="${escape(url)}" alt="${escape(node.attrs?.alt)}" style="max-width:100%;height:auto"${attrs}>${node.attrs?.caption?'<p>'+escape(node.attrs.caption)+'</p>':''}`;}
  case 'sourceQuote':{const {level,title}=sourceQuoteOutline(node.attrs),tag=level?'h'+level:'p';return (title?`<${tag}>${escape(title)}</${tag}>`:'')+'<blockquote>'+escape(node.attrs?.quote)+`<br>${escape(node.attrs?.sectionTitle||'原文引用')} · PDF 第 ${Number(node.attrs?.pageIndex)+1} 页</blockquote>`;}
  case 'noteLink':return `<a href="${escape(context.noteUrl?.(String(node.attrs?.noteId??''))??'#note-'+String(node.attrs?.noteId??''))}">${escape(node.attrs?.label??'关联笔记')}</a>`;
  case 'mindMap':return '<ul>'+((node.attrs?.data as MindMapData)?.nodes??[]).map(n=>'<li>'+escape(n.text)+'</li>').join('')+'</ul>';
  default:return inner();
 }
}
