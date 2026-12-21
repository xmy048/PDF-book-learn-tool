import type {SectionDTO} from '../../../../../packages/shared/src';
export function destinationTop(dest:any[]):number|null{
 const type=dest[1]?.name,index=type==='FitH'||type==='FitBH'?2:type==='XYZ'?3:-1;
 return index>=0&&typeof dest[index]==='number'?dest[index]:null;
}
export function sectionAt(sections:SectionDTO[],pageIndex:number,topPdf=Infinity):string|null{
 const onPage=sections.filter(s=>s.destination?.pageIndex===pageIndex).sort((a,b)=>(b.destination!.topPdf??Infinity)-(a.destination!.topPdf??Infinity)||a.order-b.order);
 const candidates=sections.filter(s=>s.destination&&(s.destination.pageIndex<pageIndex||(s.destination.pageIndex===pageIndex&&(s.destination.topPdf===null||topPdf<=s.destination.topPdf+6))));
 candidates.sort((a,b)=>a.destination!.pageIndex-b.destination!.pageIndex||(b.destination!.topPdf??Infinity)-(a.destination!.topPdf??Infinity)||a.order-b.order);
 const first=onPage[0];if(first&&!candidates.some(s=>s.destination?.pageIndex===pageIndex)&&(topPdf===Infinity||first.destination!.topPdf!==null&&topPdf-first.destination!.topPdf!<=110))return first.id;
 return candidates.at(-1)?.id??null;
}
