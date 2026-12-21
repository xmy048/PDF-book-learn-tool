import type {EditorNode} from './index';
import {validListStart,orderedListStart} from './list-numbering';

export const formats={decimal:'数字 1, 2',lowerLetter:'字母 a, b',upperLetter:'字母 A, B',decimalEnclosedCircle:'带圈 ①, ②',upperRoman:'罗马 I, II',lowerRoman:'罗马 i, ii'};
export type Rule={format:keyof typeof formats;prefix:string;suffix:string;start:number;restart:number;heading:number;indent:number;textIndent:number};
export type Scheme={levels:Rule[];bodyIndent:boolean;doubleEnter:boolean;nextBody:boolean};
export function scheme(kind:'study'|'legacy'|'decimal'='study'):Scheme{
 const levels=Array.from({length:9},(_,i):Rule=>{
  const format=kind==='decimal'||i<2?'decimal':kind==='legacy'?'lowerLetter':(['lowerLetter','decimalEnclosedCircle','upperRoman','upperLetter','lowerRoman','decimal','lowerLetter'] as const)[i-2];
  const wrapped=i>0&&kind!=='decimal'&&(i<3||kind==='legacy'||i>=6);
  return {format,prefix:wrapped?'（':'',suffix:wrapped?'）':i===3&&kind==='study'?'':'.',start:1,restart:i,heading:i<6?i+1:0,indent:i*26,textIndent:i*26+58};
 });
 return {levels,bodyIndent:true,doubleEnter:true,nextBody:false};
}
const integer=(n:unknown,max:number)=>Number.isInteger(n)&&Number(n)>=0&&Number(n)<=max;
const affix=(s:unknown)=>typeof s==='string'&&!/[\x00-\x1f%]/.test(s)&&s.length<=12;
export function validScheme(s:any):s is Scheme{
 if(!s||!Array.isArray(s.levels)||s.levels.length!==9||![s.bodyIndent,s.doubleEnter,s.nextBody].every(v=>typeof v==='boolean'))return false;
 const used=new Set<number>();
 return s.levels.every((r:any,i:number)=>{
  if(!r||!Object.hasOwn(formats,r.format)||!affix(r.prefix)||!affix(r.suffix)||!validListStart(r.start)||!integer(r.restart,i)||!integer(r.heading,6)||!integer(r.indent,480)||!integer(r.textIndent,540)||r.textIndent<=r.indent||r.heading&&used.has(r.heading))return false;
  used.add(r.heading);return true;
 });
}
const defaults={multi:scheme('legacy'),decimal:scheme('decimal')};
export function rulesFor(attrs?:Record<string,unknown>):Scheme{
 return validScheme(attrs?.scheme)?attrs.scheme:attrs?.numberingStyle==='multilevel'?defaults.multi:defaults.decimal;
}
export function label(n:number,rule:Rule){
 let text=String(n);
 if(rule.format==='decimalEnclosedCircle'&&n<=50)text=String.fromCodePoint(n<=20?9311+n:n<=35?12860+n:12941+n);
 else if(rule.format.endsWith('Letter')){
  text='';for(let k=n;k>0;k=Math.floor((k-1)/26))text=String.fromCharCode(97+(k-1)%26)+text;
  if(rule.format==='upperLetter')text=text.toUpperCase();
 }else if(rule.format.endsWith('Roman')&&n<=3999){
  text='';for(const [v,str] of [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],[50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']] as const)while(n>=v){text+=str;n-=v;}
  if(rule.format==='lowerRoman')text=text.toLowerCase();
 }
 return rule.prefix+text+rule.suffix;
}
export type NumberEntry={series:string;level:number;value:number;marker:string;rules:Scheme;custom:boolean;depth:number};
export type NumberPlan=Map<EditorNode,NumberEntry>;
// Keys are the actual list items, not positions in the document. Only a numbered
// paragraph advances a counter. Non-list content can never restart a sequence.
export function numberingPlan(doc:EditorNode):NumberPlan{
 const plan:NumberPlan=new Map(),series=new Map<string,{counts:number[];rules:Scheme;custom:boolean}>();let next=0;
 function visit(node:EditorNode,parent?:string,depth=1){
  if(node.type!=='orderedList'){
   for(const child of node.content??[])visit(child);
   return;
  }
  const attrs=node.attrs,independent=attrs?.independent===true;
  if(independent){depth=1;parent=undefined;}
  const id=parent??(attrs?.seriesId?'id:'+attrs.seriesId:'local:'+next++);
  if(!series.has(id))series.set(id,{counts:[],rules:rulesFor(attrs),custom:validScheme(attrs?.scheme)});
  const {counts,rules,custom}=series.get(id)!;
  for(const [i,item] of (node.content??[]).entries()){
   const logical=item.attrs?.numberLevel;
   const level=validListStart(logical)&&logical<=9?logical:Math.min(depth,9),rule=rules.levels[level-1];
   const start=orderedListStart(attrs?.start),override=item.attrs?.numberValue;
   const value=validListStart(override)?override:i===0&&start!==1&&(!counts[level]||parent&&!attrs?.continued)?start:(counts[level]??rule.start-1)+1;
   counts[level]=value;
   for(let k=level+1;k<=9;k++)if(rules.levels[k-1].restart>=level)delete counts[k];
   plan.set(item,{series:id,level,value,marker:label(value,rule),rules,custom,depth});
   for(const block of item.content??[])visit(block,id,level+1);
  }
 }
 visit(doc);return plan;
}
