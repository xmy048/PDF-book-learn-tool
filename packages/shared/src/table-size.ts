export const MIN_TABLE_COLUMN_WIDTH=50,MIN_TABLE_ROW_HEIGHT=28,MAX_TABLE_SIZE=16384;
export function validRowHeight(value:unknown):value is number{return typeof value==='number'&&Number.isInteger(value)&&value>=MIN_TABLE_ROW_HEIGHT&&value<=MAX_TABLE_SIZE;}
export function parseRowHeight(value:string):number|null{const match=/^(\d+)(?:px)?$/i.exec(value.trim()),height=match?Number(match[1]):0;return validRowHeight(height)?height:null;}
export function resizeTableTo(widths:number[],heights:number[],width:number,height:number){
 const scale=(values:number[],target:number,min:number)=>{const total=values.reduce((sum,n)=>sum+n,0)||1,goal=Math.max(values.length*min,Math.min(MAX_TABLE_SIZE,Number.isFinite(target)?target:total));return values.map(n=>Math.max(min,Math.min(MAX_TABLE_SIZE,Math.round(n*goal/total))));};
 return {widths:scale(widths,width,MIN_TABLE_COLUMN_WIDTH),heights:scale(heights,height,MIN_TABLE_ROW_HEIGHT)};
}
