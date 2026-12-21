type Snapshot=Record<string,any>;
type Options={revision:number;send:(input:Snapshot)=>Promise<Snapshot>;onState:(state:string,error?:unknown)=>void;onSaved:(result:Snapshot,sequence:number)=>void};
export function createSaveQueue(options:Options){
 let revision=options.revision,sequence=0,pending:{value:Snapshot;seq:number}|null=null,retry:Snapshot|null=null,retrySeq=0,active:Promise<void>|null=null,timer:ReturnType<typeof setTimeout>|undefined,maxTimer:ReturnType<typeof setTimeout>|undefined,disposed=false;
 const clear=()=>{clearTimeout(timer);clearTimeout(maxTimer);timer=undefined;maxTimer=undefined;};
 async function run():Promise<void>{
  if(active)return active;if(!pending&&!retry)return;clear();const current=retry??{...pending!.value,expectedRevision:revision,mutationId:crypto.randomUUID()};const seq=retry?retrySeq:pending!.seq;if(!retry)pending=null;retry=current;retrySeq=seq;options.onState('saving');
  active=(async()=>{try{const result=await options.send(current);revision=result.revision??result.note?.revision;retry=null;options.onSaved(result,seq);options.onState(seq===sequence?'saved':'dirty');}catch(e){options.onState('error',e);throw e;}finally{active=null;if(pending&&!retry&&!disposed)schedule();}})();return active;
 }
 function schedule(){clearTimeout(timer);timer=setTimeout(()=>{run().catch(()=>{});},700);if(!maxTimer)maxTimer=setTimeout(()=>{run().catch(()=>{});},2000);}
 return {enqueue(value:Snapshot){if(disposed)return;pending={value:structuredClone(value),seq:++sequence};options.onState('dirty');schedule();},async flush(){clear();if(active)await active;while(pending||retry)await run();},dispose(){disposed=true;clear();},get dirty(){return !!(pending||retry||active);},get sequence(){return sequence;},get revision(){return revision;}};
}
