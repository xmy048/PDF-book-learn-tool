export const MIN_FONT_SIZE=6,MAX_FONT_SIZE=72;
export function validFontSize(value:unknown):value is number{return typeof value==='number'&&Number.isFinite(value)&&value>=MIN_FONT_SIZE&&value<=MAX_FONT_SIZE;}
export function parseFontSize(value:string):number|null{
 const match=/^(\d+(?:\.\d+)?)(pt|px)$/i.exec(value.trim());if(!match)return null;
 const size=Math.round(Number(match[1])*(match[2].toLowerCase()==='px'?.75:1)*100)/100;
 return validFontSize(size)?size:null;
}
