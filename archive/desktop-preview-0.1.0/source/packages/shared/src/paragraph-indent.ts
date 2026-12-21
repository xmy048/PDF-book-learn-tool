// In characters of the paragraph font. Negative first = hanging: the first
// line starts at left, and all subsequent lines are inset by |first|.
export type ParagraphIndent={left:number;right:number;first:number;flushLeft?:boolean};
export const noIndent:ParagraphIndent={left:0,right:0,first:0};
export const maxIndent=20;
export function validIndent(value:unknown):value is ParagraphIndent{
 if(!value||typeof value!=='object'||Array.isArray(value))return false;
 const {left,right,first,flushLeft}=value as ParagraphIndent;
 return (flushLeft===undefined||typeof flushLeft==='boolean')&&[left,right,first].every(n=>Number.isFinite(n)&&Math.abs(n)<=maxIndent)&&left>=0&&right>=0;
}
export function indentCss({left,right,first}:ParagraphIndent){
 return `padding-left:${left+Math.max(0,-first)}em;padding-right:${right}em;text-indent:${first}em`;
}
