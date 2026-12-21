import {openDB} from 'idb';
const database=()=>openDB('zhiye-recovery-v1',1,{upgrade(db){db.createObjectStore('drafts');}});
export const draftStore={
 async get(key:string){return(await database()).get('drafts',key);},
 async latest(prefix:string){const db=await database(),keys=await db.getAllKeys('drafts'),rows=await Promise.all(keys.filter(k=>String(k).startsWith(prefix+'/')||k===prefix).map(async key=>({...(await db.get('drafts',key)),key:String(key)})));return rows.sort((a,b)=>(b.updatedAt??0)-(a.updatedAt??0))[0];},
 async put(key:string,value:unknown){return(await database()).put('drafts',value,key);},
 async remove(key:string){return(await database()).delete('drafts',key);},
 async acknowledge(key:string,sequence:number){const db=await database(),tx=db.transaction('drafts','readwrite'),value=await tx.store.get(key);if(value?.sequence===sequence)await tx.store.delete(key);await tx.done;},
};
