import {validIndent} from '../../../../../packages/shared/src/paragraph-indent';
import {sourceQuoteOutline} from '../../../../../packages/shared/src/source-quote-outline';
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import sharp from 'sharp';
import {Document,Packer,Paragraph,TextRun,Tab,ImageRun,ExternalHyperlink,Table,TableRow,TableCell,HeadingLevel,WidthType,HeightRule,TableLayoutType,BorderStyle,LevelFormat,AlignmentType,type IRunOptions,type IParagraphOptions,type INumberingOptions} from 'docx';
import type {EditorNode,NoteDTO,SectionDTO,MindMapData} from '../../../../../packages/shared/src';
import {chapterFor,withSourceQuotes} from '../../../../../packages/shared/src/chapters';
import {noteStyle,HEADING_SCALES,validTextColor} from '../../../../../packages/shared/src/note-style';
import {validFontSize} from '../../../../../packages/shared/src/font-size';
import {numberingPlan,type NumberPlan,type NumberEntry} from '../../../../../packages/shared/src/numbering-plan';
import type {ProjectContext} from '../projects/registry';
import {getDocument} from '../documents/service';
import {readJson} from '../../core/database';
import {AppError,requireValue} from '../../core/errors';
import {relativeWithin} from '../../core/platform-paths';
import {exportNoteFiles} from './export-filenames';

const PAGE_WIDTH=624; // US Letter, one-inch margins, CSS pixels at 96 dpi.
const BODY_FONT={ascii:'Times New Roman',hAnsi:'Times New Roman',eastAsia:'Noto Serif CJK SC',cs:'Times New Roman'};
const CODE_FONT={ascii:'Consolas',hAnsi:'Consolas',eastAsia:'Noto Sans Mono CJK SC',cs:'Consolas'};
const textOf=(node:EditorNode):string=>node.text??(node.type==='hardBreak'?'\n':(node.content??[]).map(textOf).join(''));
const positive=(n:unknown,fallback:number)=>typeof n==='number'&&Number.isFinite(n)&&n>0?n:fallback;
const color=(value:unknown,fallback:string)=>validTextColor(value)?value.slice(1):fallback;
type Block=Paragraph|Table;
type Summary={documentCount:number;imageCount:number;mindMapCount:number;warnings:string[]};
type Asset={id:string;path:string;sha256:string};
type ImageData={data:Buffer;type:'png'|'jpg';width:number;height:number};
type ImageIssue={noteId:string;noteTitle:string;imageLabel:string;position:number;assetId:string;reason:string};
type Scope={documentId:string;sectionId?:string;noteId?:string};
function sectionPath(sections:SectionDTO[],id:string|null){const labels:string[]=[],seen=new Set<string>();while(id&&!seen.has(id)){seen.add(id);const s=sections.find(x=>x.id===id);if(!s)break;labels.unshift(s.title);id=s.parentId;}return labels.join(' / ')||'未归属';}
function imageNodes(node:EditorNode):EditorNode[]{return [...(node.type==='image'?[node]:[]),...(node.content??[]).flatMap(imageNodes)];}
async function assetBytes(c:ProjectContext,asset:Asset){
 if(!/^[-\w]+$/.test(asset.id)||!['png','jpeg','webp'].some(ext=>asset.path===asset.id+'.'+ext))throw Error('图片资源路径无效');
 const root=await realpath(join(c.root,'assets')),path=await realpath(join(root,asset.path));
 if(!relativeWithin(root,path))throw Error('图片资源不属于当前项目');
 const bytes=await readFile(path);
 if(createHash('sha256').update(bytes).digest('hex')!==asset.sha256)throw Error('图片校验不一致，请重新插入图片');
 return bytes;
}
async function preflight(c:ProjectContext,notes:NoteDTO[]){
 const assets=new Map<string,Asset>(),results=new Map<string,string|null>(),issues:ImageIssue[]=[];
 for(const note of notes){let position=0;for(const node of imageNodes(note.content)){
  position++;const id=String(node.attrs?.assetId??'');
  if(!results.has(id))try{
   const asset=requireValue(readJson<Asset>(c.db.prepare('SELECT data FROM assets WHERE id=?').get(id)),'图片资源记录不存在');
   const bytes=await assetBytes(c,asset),meta=await sharp(bytes,{limitInputPixels:40_000_000}).metadata();
   if(!['png','jpeg','webp'].includes(meta.format??'')||!meta.width||!meta.height)throw Error('无法识别图片');
   // Decode pixels as well as headers: truncated images must fail before export.
   await sharp(bytes,{limitInputPixels:40_000_000}).stats();assets.set(id,asset);results.set(id,null);
  }catch(e){results.set(id,e instanceof AppError?e.message:e instanceof Error&&'code' in e&&e.code==='ENOENT'?'图片文件不存在':e instanceof Error?e.message:'无法读取图片');}
  const reason=results.get(id);if(reason)issues.push({noteId:note.id,noteTitle:note.title,imageLabel:String(node.attrs?.caption||node.attrs?.alt||'未命名图片'),position,assetId:id,reason});
 }}
 if(issues.length)throw new AppError(422,'EXPORT_IMAGES',`无法导出，${issues.length} 处图片不可用：\n`+issues.map(i=>`${i.noteTitle}，第 ${i.position} 张「${i.imageLabel}」：${i.reason}`).join('\n'),{images:issues});
 return assets;
}
const escapeXml=(text:string)=>text.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]!));
function mapOutline(data:MindMapData){
 const result:{node:MindMapData['nodes'][number];depth:number}[]=[],seen=new Set<string>();
 const children=new Map<string|null,MindMapData['nodes']>();for(const node of data.nodes){const siblings=children.get(node.parentId)??[];siblings.push(node);children.set(node.parentId,siblings);}
 function visit(node:MindMapData['nodes'][number],depth:number){if(seen.has(node.id))return;seen.add(node.id);result.push({node,depth});for(const child of children.get(node.id)??[])visit(child,depth+1);}
 const root=data.nodes.find(node=>node.id===data.rootId);if(root)visit(root,0);for(const node of data.nodes)if(!seen.has(node.id))visit(node,0);return result;
}
function wrapLabel(text:string,columns:number){const lines:string[]=[];for(const paragraph of text.split('\n')){let line='',width=0;for(const char of paragraph){const size=/[\x20-\x7e]/.test(char)?0.55:1;if(width+size>columns){lines.push(line);line='';width=0;}line+=char;width+=size;}lines.push(line);}return lines;}
async function mapImage(entries:ReturnType<typeof mapOutline>):Promise<ImageData>{
 let y=18;const shapes:string[]=[];const minimum=Math.min(...entries.map(e=>e.depth));
 for(const {node,depth} of entries){const x=20+Math.min(depth-minimum,8)*45,width=1080-x,lines=wrapLabel(node.text,Math.floor((width-32)/23)),height=Math.max(52,lines.length*32+20);
  shapes.push(`<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="6" fill="${depth===0?'#edf2f5':'#ffffff'}" stroke="#667788"/><text font-family="Noto Sans CJK SC, sans-serif" font-size="23" fill="#222222">${lines.map((line,i)=>`<tspan x="${x+16}" y="${y+32+i*32}">${escapeXml(line)}</tspan>`).join('')}</text>`);if(y>18)shapes.push(`<path d="M ${x+8} ${y-14} V ${y}" stroke="#667788" fill="none"/>`);y+=height+14;
 }
 const height=y+4,data=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="${height}"><rect width="100%" height="100%" fill="white"/>${shapes.join('')}</svg>`),{limitInputPixels:40_000_000}).png().toBuffer();return {data,type:'png',width:1120,height};
}

class NoteWord {
 readonly summary={imageCount:0,mindMapCount:0};
 readonly warnings=new Set<string>();
 private readonly style;
 private readonly images=new Map<string,ImageData>();
 private readonly numbering:INumberingOptions['config'][number][]=[];
 constructor(private c:ProjectContext,private note:NoteDTO,private documentTitle:string,private sections:SectionDTO[],private notes:NoteDTO[],private assets:Map<string,Asset>){this.style=noteStyle(note.content.attrs);}
 private target(id:string){const note=this.notes.find(n=>n.id===id);return note?`${note.title}（${sectionPath(this.sections,note.sectionId)}）`:'未找到关联笔记（'+id+'）';}
 private runOptions(node?:EditorNode,extra:IRunOptions={}):IRunOptions{
  const result:{-readonly [K in keyof IRunOptions]:IRunOptions[K]}={font:BODY_FONT,size:this.style.fontSize*2,color:this.style.color.slice(1),...extra};
  // Last valid override wins, just as in the editor.
  for(const mark of node?.marks??[]){switch(mark.type){case 'bold':result.bold=true;break;case 'italic':result.italics=true;break;case 'strike':result.strike=true;break;case 'underline':result.underline={};break;case 'code':result.font=CODE_FONT;result.shading={fill:'F2F2F2'};break;case 'fontSize':if(validFontSize(mark.attrs?.size))result.size=mark.attrs.size*2;break;case 'textColor':if(validTextColor(mark.attrs?.color))result.color=mark.attrs.color.slice(1);break;}}
  return result;
 }
 private textRuns(text:string,options:IRunOptions){return text.split(/(\n|\t)/).map(part=>part==='\n'?new TextRun({...options,break:1}):part==='\t'?new TextRun({...options,children:[new Tab()]}):new TextRun({...options,text:part}));}
 private inline(nodes:EditorNode[]=[],extra:IRunOptions={}):(TextRun|ExternalHyperlink)[]{return nodes.flatMap(node=>{
  if(node.type==='hardBreak')return [new TextRun({break:1})];
  if(node.type==='noteLink')return this.textRuns(`${String(node.attrs?.label||'关联笔记')}：${this.target(String(node.attrs?.noteId??''))}`,this.runOptions(node,extra));
  if(node.type==='text'){
   const runs=this.textRuns(node.text??'',this.runOptions(node,extra));const link=node.marks?.find(mark=>mark.type==='link'),url=String(link?.attrs?.href??'');
   return /^(https?:\/\/|mailto:)/i.test(url)?[new ExternalHyperlink({link:url,children:runs})]:runs;
  }
  return this.inline(node.content,extra);
 });}
 private paragraph(text:string,options:IParagraphOptions={},run:IRunOptions={}){return new Paragraph({...options,children:this.textRuns(text,this.runOptions(undefined,run))});}
 private async image(node:EditorNode,width:number){
  const id=String(node.attrs?.assetId??'');let data=this.images.get(id);
  if(!data){const bytes=await assetBytes(this.c,this.assets.get(id)!),meta=await sharp(bytes).metadata();
   if(meta.format==='webp'||(meta.orientation??1)!==1){const normalized=await sharp(bytes).autoOrient().png().toBuffer({resolveWithObject:true});data={data:normalized.data,type:'png',width:normalized.info.width,height:normalized.info.height};}
   else data={data:bytes,type:meta.format==='jpeg'?'jpg':'png',width:meta.width!,height:meta.height!};this.images.set(id,data);
  }
  this.summary.imageCount++;
  const displayWidth=positive(node.attrs?.width,data.width); // Editor keeps the original aspect ratio.
  const scale=Math.min(displayWidth/data.width,width/data.width,660/data.height);
  const caption=String(node.attrs?.caption??'');return [new Paragraph({keepNext:!!caption,children:[this.imageRun(data,data.width*scale,data.height*scale,String(node.attrs?.alt||caption||'笔记图片'))]}),...(caption?[this.paragraph(caption,{}, {size:20,color:'555555'})]:[])];
 }
 private imageRun(image:ImageData,width:number,height:number,label:string){return new ImageRun({data:image.data,type:image.type,transformation:{width,height},altText:{name:label,title:label,description:label}});}
 private async table(node:EditorNode,width:number,multilevelDepth?:number):Promise<Table>{
  const rows=node.content??[],placed:{node:EditorNode;col:number;span:number}[][]=[],occupied:number[]=[],sizes:number[]=[];let columns=1;
  rows.forEach((row,index)=>{let col=0;placed[index]=[];for(const cell of row.content??[]){while((occupied[col]??0)>index)col++;const span=Math.min(100,Math.floor(positive(cell.attrs?.colspan,1))),rowspan=Math.min(rows.length-index,Math.floor(positive(cell.attrs?.rowspan,1)));placed[index].push({node:cell,col,span});const widths=Array.isArray(cell.attrs?.colwidth)?cell.attrs.colwidth:[];for(let j=0;j<span;j++){if(positive(widths[j],0)>0)sizes[col+j]=positive(widths[j],100);occupied[col+j]=index+rowspan;}col+=span;}columns=Math.max(columns,col,occupied.length);});
  const preferred=Array.from({length:columns},(_,i)=>sizes[i]??100),total=preferred.reduce((a,b)=>a+b,0),target=Math.min(width,total),grid=preferred.map(value=>Math.max(1,Math.round(value/total*target*15)));
  // Correct rounding so nested tables always remain within their available width.
  grid[grid.length-1]+=Math.round(target*15)-grid.reduce((a,b)=>a+b,0);
  const tableRows:TableRow[]=[];let header=true;
  for(let index=0;index<rows.length;index++){const row=rows[index],cells:TableCell[]=[];
   for(const {node:cell,col,span} of placed[index]){const cellWidth=grid.slice(col,col+span).reduce((a,b)=>a+b,0),content=await this.blocks(cell.content??[],Math.max(20,cellWidth/15-14),0,multilevelDepth);if(!content.length||content.at(-1) instanceof Table)content.push(new Paragraph({}));cells.push(new TableCell({children:content,columnSpan:span,rowSpan:Math.min(rows.length-index,Math.floor(positive(cell.attrs?.rowspan,1))),width:{size:cellWidth,type:WidthType.DXA},margins:{top:80,bottom:80,left:100,right:100},...(cell.type==='tableHeader'?{shading:{fill:'EEEEEE'}}:{})}));}
   header=header&&!!row.content?.length&&row.content.every(cell=>cell.type==='tableHeader');
   tableRows.push(new TableRow({children:cells,tableHeader:header,...(positive(row.attrs?.height,0)?{height:{value:Math.round(positive(row.attrs?.height,28)*15),rule:HeightRule.ATLEAST}}:{})}));
  }
  const edge={style:BorderStyle.SINGLE,size:4,color:'D9D9D9'};return new Table({rows:tableRows.length?tableRows:[new TableRow({children:[new TableCell({children:[new Paragraph({})]})]})],width:{size:Math.round(target*15),type:WidthType.DXA},columnWidths:grid,layout:TableLayoutType.FIXED,borders:{top:edge,bottom:edge,left:edge,right:edge,insideHorizontal:edge,insideVertical:edge}});
 }
 private numbers:NumberPlan=new Map();
 private readonly sequences=new Map<string,{reference:string;values:number[];starts:number[]}>();
 // Reuse one native Word sequence for siblings and children. When a manual
 // restart differs from Word's automatic count, start a new native run.
 private wordSequence(entry:NumberEntry){
  const {rules,level,value,series}=entry;
  let run=this.sequences.get(series);
  if(!run||value!==(run.values[level]??run.starts[level-1]-1)+1){
   const reference='list-'+this.numbering.length,starts=rules.levels.map((r,i)=>level===i+1?value:r.start);
   run={reference,values:[],starts};this.sequences.set(series,run);
   this.numbering.push({reference,levels:rules.levels.map((rule,i)=>({level:i,format:rule.format,
    text:`${rule.prefix}%${i+1}${rule.suffix}`,start:starts[i],alignment:AlignmentType.LEFT,
    style:{paragraph:{indent:{left:rule.textIndent*15,hanging:(rule.textIndent-rule.indent)*15}}}
   }))});
  }
  run.values.length=level;run.values[level]=value;
  return {reference:run.reference,level:level-1};
 }
 private paragraphIndent(node:EditorNode,base=0){
  const value=node.attrs?.indent;
  if(!validIndent(value))return base?{left:base}:undefined;
  const twips=(chars:number)=>Math.round(chars*this.style.fontSize*20);
  return {left:base+twips(value.left+Math.max(0,-value.first)),right:twips(value.right),
   ...(value.first<0?{hanging:twips(-value.first)}:value.first>0?{firstLine:twips(value.first)}:{})};
 }
 private async list(node:EditorNode,width:number,depth:number):Promise<Block[]>{
  const bullet='list-'+this.numbering.length;
  if(node.type==='bulletList')this.numbering.push({reference:bullet,levels:Array.from({length:9},(_,i)=>({level:i,format:LevelFormat.BULLET,text:'•',alignment:AlignmentType.LEFT,style:{paragraph:{indent:{left:360*(i+1),hanging:260}}}}))});
  const result:Block[]=[];
  for(const item of node.content??[]){
   const entry=this.numbers.get(item),numbering=entry?this.wordSequence(entry):{reference:bullet,level:Math.min(depth,8)};
   const indent=entry?(entry.rules.bodyIndent?entry.rules.levels[entry.level-1].textIndent*15:0):360*(numbering.level+1);
   let first=true;
   for(const child of item.content??[]){
    if(child.type==='paragraph'||child.type==='heading'){
     const headingLevel=child.type==='heading'?Math.min(6,Math.max(1,Number(child.attrs?.level)||1)):null;
     result.push(new Paragraph({children:this.inline(child.content,headingLevel?{bold:true,size:this.style.fontSize*HEADING_SCALES[headingLevel]*2}:{}),...(headingLevel?{heading:HeadingLevel[`HEADING_${headingLevel}` as keyof typeof HeadingLevel],keepNext:true}:{}),...(first?{numbering}:{indent:this.paragraphIndent(child,validIndent(child.attrs?.indent)&&child.attrs.indent.flushLeft?0:indent)})}));first=false;
    }else{
     if(first){result.push(new Paragraph({numbering}));first=false;}
     result.push(...await this.blocks([child],width,depth+1));
    }
   }
   if(first)result.push(new Paragraph({numbering}));
  }
  return result;
 }
 async blocks(nodes:EditorNode[],width=PAGE_WIDTH,depth=0,multilevelDepth?:number):Promise<Block[]>{const result:Block[]=[];
  for(const node of nodes){switch(node.type){
   case 'paragraph':result.push(new Paragraph({children:this.inline(node.content),indent:this.paragraphIndent(node)}));break;
   case 'heading':{const level=Math.min(6,Math.max(1,Number(node.attrs?.level)||1)),heading=HeadingLevel[`HEADING_${level}` as keyof typeof HeadingLevel];result.push(new Paragraph({heading,keepNext:true,children:this.inline(node.content,{bold:true,size:this.style.fontSize*HEADING_SCALES[level]*2})}));break;}
   case 'codeBlock':{const size=validFontSize(node.attrs?.fontSize)?node.attrs.fontSize:this.style.fontSize;
    if(node.attrs?.language)result.push(this.paragraph(String(node.attrs.language),{keepNext:true},{size:20,color:'555555'}));
    result.push(new Paragraph({shading:{fill:'F3F3F3'},spacing:{before:80,after:120},children:this.textRuns(textOf(node),{font:CODE_FONT,size:size*2,color:color(node.attrs?.textColor,this.style.color.slice(1))})}));break;}
   case 'image':result.push(...await this.image(node,width));break;
   case 'table':result.push(await this.table(node,width,multilevelDepth));result.push(new Paragraph({spacing:{after:60}}));break;
   case 'bulletList':case 'orderedList':result.push(...await this.list(node,width,depth));break;
   case 'blockquote':for(const child of node.content??[])for(const block of await this.blocks([child],Math.max(20,width-24),depth,multilevelDepth))result.push(block instanceof Paragraph?block.with({indent:this.paragraphIndent(child,360),border:{left:{style:BorderStyle.SINGLE,size:12,color:'AAAAAA',space:8}}}):block);break;
   case 'sourceQuote':{const {level,title}=sourceQuoteOutline(node.attrs);if(title)result.push(this.paragraph(title,{...(level?{heading:HeadingLevel[`HEADING_${level}` as keyof typeof HeadingLevel]}:{}),keepNext:true},level?{bold:true,size:this.style.fontSize*HEADING_SCALES[level]*2}:{}));const a=node.attrs??{},anchor=this.note.anchors.find(x=>x.id===a.anchorId),page=Number(a.pageIndex??anchor?.pageIndex??0)+1,section=String(a.sectionTitle||anchor?.sectionTitle||sectionPath(this.sections,this.note.sectionId));
    result.push(this.paragraph(String(a.quote||anchor?.quote||'区域引用'),{keepNext:true,indent:{left:240},border:{left:{style:BorderStyle.SINGLE,size:8,color:'AAAAAA',space:6}}}));result.push(this.paragraph(`原文出处：${this.documentTitle}，${section}，PDF 第 ${page} 页`,{}, {size:20,color:'555555'}));break;}
   case 'mindMap':{const data=node.attrs?.data as MindMapData;if(!data?.nodes?.length)break;const entries=mapOutline(data);this.summary.mindMapCount++;this.warnings.add('思维导图已转换为图片，并附完整层级大纲。');
    result.push(this.paragraph('思维导图',{heading:HeadingLevel.HEADING_2,keepNext:true},{bold:true}));
    // Small panels keep large maps legible and prevent oversized raster buffers.
    for(let i=0;i<entries.length;i+=10){const image=await mapImage(entries.slice(i,i+10)),scale=Math.min(width/image.width,640/image.height);result.push(new Paragraph({children:[this.imageRun(image,image.width*scale,image.height*scale,'思维导图'+(i?`（续 ${i/10+1}）`:''))]}));}
    result.push(this.paragraph('完整层级大纲',{keepNext:true},{bold:true}));for(const {node:entry,depth:indent} of entries)result.push(this.paragraph(`${entry.text}${entry.linkedNoteId?'；关联：'+this.target(entry.linkedNoteId):''}`,{indent:{left:Math.min(indent,16)*240}}));break;}
   case 'horizontalRule':result.push(new Paragraph({border:{bottom:{style:BorderStyle.SINGLE,size:4,color:'D9D9D9'}}}));break;
   default:if(node.content)result.push(...await this.blocks(node.content,width,depth,multilevelDepth));else if(node.text)result.push(this.paragraph(node.text));
  }}return result;
 }
 async build(){
  const content=withSourceQuotes(this.note,this.sections);this.numbers=numberingPlan(content);
  const body:Block[]=[this.paragraph(this.note.title||'学习笔记',{heading:HeadingLevel.TITLE,keepNext:true},{size:36,bold:true}),this.paragraph('教材：'+this.documentTitle,{}, {size:20,color:'555555'}),this.paragraph('所属章节：'+sectionPath(this.sections,this.note.sectionId),{}, {size:20,color:'555555'}),...await this.blocks(content.content??[])];
  const relations=this.c.db.prepare('SELECT * FROM note_relations WHERE sourceId=? OR targetId=?').all(this.note.id,this.note.id) as {sourceId:string;targetId:string;type:string}[];
  if(relations.length){body.push(this.paragraph('笔记关联',{heading:HeadingLevel.HEADING_2,keepNext:true},{bold:true}));for(const relation of relations)body.push(this.paragraph(`${this.target(relation.sourceId)} ${relation.type==='depends_on'?'依赖于':'关联'} ${this.target(relation.targetId)}`));}
  const run={font:BODY_FONT,size:this.style.fontSize*2,color:this.style.color.slice(1)};
  const doc=new Document({creator:'知页',title:this.note.title,description:'含内嵌图片的可编辑学习笔记',styles:{default:{document:{run,paragraph:{spacing:{after:120,line:264}}},title:{run:{...run,bold:true,size:36}},...Object.fromEntries(Array.from({length:6},(_,i)=>['heading'+(i+1),{run:{...run,bold:true,size:this.style.fontSize*HEADING_SCALES[i+1]*2},paragraph:{outlineLevel:i,spacing:{before:240,after:120},keepNext:true}}]))}},numbering:{config:this.numbering},sections:[{properties:{page:{size:{width:12240,height:15840},margin:{top:1440,bottom:1440,left:1440,right:1440}}},children:body}]});return Packer.toBuffer(doc);
 }
}

export async function createWordExport(c:ProjectContext,scope:Scope,zipFolder:(root:string,target:string)=>Promise<void>){
 const document=getDocument(c,scope.documentId),allNotes=c.db.prepare('SELECT data FROM notes WHERE deletedAt IS NULL').all().map(row=>readJson<NoteDTO>(row)!),sections=c.db.prepare('SELECT data FROM sections').all().map(row=>readJson<SectionDTO>(row)!);
 const bookNotes=allNotes.filter(note=>note.documentId===document.id),bookSections=sections.filter(section=>section.documentId===document.id);let notes=bookNotes;
 if(scope.noteId){const note=requireValue(bookNotes.find(note=>note.id===scope.noteId),'当前教材中没有这篇笔记');notes=[note];}
 if(scope.sectionId){requireValue(bookSections.find(section=>section.id===scope.sectionId),'当前教材中没有此章节');const chapter=chapterFor(bookSections,scope.sectionId)?.id??scope.sectionId;notes=notes.filter(note=>chapterFor(bookSections,note.sectionId)?.id===chapter);}
 if(!notes.length)throw new AppError(400,'EXPORT_EMPTY','所选范围没有笔记');
 const names=exportNoteFiles(bookNotes,bookSections),assets=await preflight(c,notes),id=randomUUID(),dir=join(c.root,'staging','word-'+id),path=join(c.root,'staging',id+(notes.length===1?'.docx':'.zip'));
 const summary:Summary={documentCount:notes.length,imageCount:0,mindMapCount:0,warnings:['飞书导入可能调整字号、行高和列宽；完整数据请保留 Markdown 笔记包或项目备份。']};
 await mkdir(dir,{recursive:true});try{
  for(const note of notes){const word=new NoteWord(c,note,document.title,sections,allNotes,assets),bytes=await word.build();await writeFile(join(dir,names.get(note.id)!.replace(/\.md$/,'.docx')),bytes);summary.imageCount+=word.summary.imageCount;summary.mindMapCount+=word.summary.mindMapCount;for(const warning of word.warnings)if(!summary.warnings.includes(warning))summary.warnings.push(warning);}
  const singleName=names.get(notes[0].id)!.replace(/\.md$/,'.docx');if(notes.length===1)await rename(join(dir,singleName),path);else await zipFolder(dir,path);
  return {id,type:'export',format:'docx',status:'completed',stage:'完成',path,createdAt:new Date().toISOString(),downloadName:notes.length===1?singleName:'知页-Word笔记.zip',mime:notes.length===1?'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'application/zip',summary};
 }catch(e){await rm(path,{force:true});await rm(path+'.partial',{force:true});throw e;}finally{await rm(dir,{recursive:true,force:true});}
}
