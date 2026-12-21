// CommonMark accepts at most nine digits in an ordered-list marker.
export function validListStart(value:unknown):value is number{
 return typeof value==='number'&&Number.isInteger(value)&&value>=1&&value<=999999999;
}
export function orderedListStart(value:unknown):number{return validListStart(value)?value:1;}
export function multilevelListDepth(style:unknown,parentDepth:number|undefined):number|undefined{
 return parentDepth===undefined?(style==='multilevel'?0:undefined):parentDepth+1;
}
export function multilevelListMarker(number:number,depth:number):string{
 if(depth===0)return `${number}.`;
 if(depth===1)return `（${number}）`;
 let letters='';for(let remaining=number;remaining>0;remaining=Math.floor((remaining-1)/26))letters=String.fromCharCode(97+(remaining-1)%26)+letters;
 return `（${letters}）`;
}
