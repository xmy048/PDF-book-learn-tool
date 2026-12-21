type Snapshot = {id:string};
type DraftEntry=[string,Record<string,unknown>];
/** FreeText stays outside AnnotationStorage until commit. A recovery snapshot
 * must include the DOM text while retaining the original annotation identity. */
export function mergeUncommittedFreeText(drafts:DraftEntry[],active:{editorId:string;annotationId:string|null;pageIndex:number;value:string;data:Record<string,unknown>|null}):DraftEntry[]{
 const value=active.value.replaceAll('\u00a0',' ').trimEnd();
 let data:Record<string,unknown>|null=null;
 if(!value.trim()){if(active.annotationId)data={id:active.annotationId,deleted:true,pageIndex:active.pageIndex};}
 else if(active.data){const {isCopy:_,...serialized}=active.data;data={...serialized,value,id:active.annotationId};}
 else return drafts;
 const index=drafts.findIndex(([id])=>id===active.editorId),result=drafts.slice();
 if(index>=0){if(data)result[index]=[active.editorId,data];else result.splice(index,1);}
 else if(data)result.push([active.editorId,data]);
 return result;
}
export type PdfSaveState = 'dirty'|'draft-saved'|'saving'|'saved'|'error';
type Options<T extends Snapshot,Payload> = {
 initialDraftId?:string;
 initialPublishedId?:string;
 draftDelayMs?:number;
 publishDelayMs?:number;
 captureLatest?:()=>T;
 saveDraft:(snapshot:T,context:{matchesPublished:boolean})=>Promise<void>;
 prepare?:(snapshot:T)=>Promise<Payload>;
 publish:(snapshot:T,payload:Payload)=>Promise<void>;
 onState?:(state:PdfSaveState,error?:unknown)=>void;
};

/** Each callback owns a stable, idempotent request for its snapshot. Draft
 * backups and PDF writes have separate locks; a PDF write waits for its backup.
 * Failed snapshots remain queued until an explicit flush or a new edit. */
export function createPdfAutosaveCoordinator<T extends Snapshot,Payload=undefined>(options:Options<T,Payload>) {
 type Entry={value:T;version:number};
 let latest:Entry|null=null,draftId=options.initialDraftId,publishedId=options.initialPublishedId,version=0,draftVersion=0;
 let draftRetry:{entry:Entry;matchesPublished:boolean}|null=null,publishRetry:{entry:Entry;payload:Payload}|null=null;
 let draftFlight:Promise<void>|null=null,publishFlight:Promise<void>|null=null;
 let draftTimer:ReturnType<typeof setTimeout>|undefined,publishTimer:ReturnType<typeof setTimeout>|undefined;
 let editedAt=0,disposed=false;
 let draftError:unknown,publishError:unknown;
 const pdfDirty=()=>!!latest&&(latest.value.id!==publishedId||!!publishRetry);
 const draftDirty=()=>!!draftRetry||!!draftFlight||!!latest&&latest.value.id!==draftId;
 const dirty=()=>pdfDirty()||draftDirty()||!!publishFlight;
 const notify=(state:PdfSaveState,error?:unknown)=>{if(!disposed)options.onState?.(state,error);};
 function schedulePublish(){
  clearTimeout(publishTimer);
  if(disposed||publishFlight||draftError||publishError||!pdfDirty())return;
  const delay=Math.max(0,editedAt+(options.publishDelayMs??4500)-Date.now());
  publishTimer=setTimeout(()=>{publishTimer=undefined;void runPublish().catch(()=>{});},delay);
 }
 function enqueue(snapshot:T){
  if(disposed||latest?.value.id===snapshot.id)return;
  latest={value:structuredClone(snapshot),version:++version};editedAt=Date.now();
  if(dirty())notify('dirty');
  clearTimeout(draftTimer);
  draftTimer=setTimeout(()=>{draftTimer=undefined;void saveDraftThrough(latest!).catch(()=>{});},options.draftDelayMs??0);
  schedulePublish();
 }
 function capture(){if(options.captureLatest&&!disposed)enqueue(options.captureLatest());}
 async function saveDraftThrough(target:Entry):Promise<void>{
  while(draftFlight)await draftFlight;
  while(draftRetry||(target.version>draftVersion&&draftId!==target.value.id)){
   const request=draftRetry??{entry:target,matchesPublished:target.value.id===publishedId&&!publishRetry&&!publishFlight};draftRetry=request;
   const snapshot=request.entry;
   draftFlight=(async()=>{
    try{await options.saveDraft(snapshot.value,{matchesPublished:request.matchesPublished});draftId=snapshot.value.id;draftVersion=snapshot.version;draftRetry=null;draftError=undefined;}
    catch(error){draftError=error;clearTimeout(publishTimer);publishTimer=undefined;notify('error',error);throw error;}
    finally{draftFlight=null;}
   })();
   await draftFlight;
   if(!publishFlight)notify('draft-saved');
   schedulePublish();
  }
 }
 async function runPublish():Promise<void>{
  if(publishFlight)return publishFlight;
  clearTimeout(publishTimer);publishTimer=undefined;
  const task=async()=>{
   // Reading again after the backup avoids exporting a later editor state with
   // the sequence number of an earlier snapshot.
   capture();
   while(pdfDirty()){
    const snapshot=publishRetry?.entry??latest!;
    await saveDraftThrough(snapshot);
    if(!publishRetry){capture();if(latest!.value.id!==snapshot.value.id)continue;}
    notify('saving');
    if(!publishRetry){const payload=options.prepare?await options.prepare(snapshot.value):undefined as Payload;publishRetry={entry:snapshot,payload};}
    await options.publish(snapshot.value,publishRetry.payload);
    publishedId=snapshot.value.id;publishRetry=null;publishError=undefined;
    notify(pdfDirty()||draftDirty()?'dirty':'saved');
    break;
   }
  };
  publishFlight=task().catch(error=>{if(draftError!==error){publishError=error;notify('error',error);}throw error;}).finally(()=>{publishFlight=null;schedulePublish();});
  return publishFlight;
 }
 return {
  enqueue,
  async flushDrafts(){
   clearTimeout(draftTimer);draftTimer=undefined;
   do{capture();if(latest)await saveDraftThrough(latest);capture();}while(draftDirty());
  },
  async flush(){
   clearTimeout(draftTimer);clearTimeout(publishTimer);draftTimer=publishTimer=undefined;
   // An explicit retry may clear the PDF error; background draft success must
   // keep it visible until the failed PDF operation is retried or succeeds.
   publishError=undefined;
   for(;;){
    capture();if(publishFlight)await publishFlight;capture();
    if(pdfDirty()){await runPublish();continue;}
    // Reverted edits also need a backup, then another capture: typing can
    // continue during this final request just as it can during a PDF write.
    if(latest)await saveDraftThrough(latest);
    capture();if(!dirty())return;
   }
  },
  get dirty(){return dirty();},
  get error(){return publishError??draftError;},
  dispose(){disposed=true;clearTimeout(draftTimer);clearTimeout(publishTimer);},
 };
}
