/** Outline metadata belongs to this note's quote block, independently of the PDF anchor. */
export function sourceQuoteOutline(attrs?:Record<string,unknown>){
 const value=attrs?.outlineLevel,level=typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=6?value:0;
 const custom=typeof attrs?.outlineTitle==='string'?attrs.outlineTitle.replace(/\s+/g,' ').trim():'';
 const original=String(attrs?.quote||attrs?.sectionTitle||'原文引用').replace(/\s+/g,' ').trim()||'原文引用';
 const characters=Array.from(original),fallback=characters.slice(0,60).join('')+(characters.length>60?'…':'');
 return {level,title:custom||(level?fallback:'')};
}
