import {randomUUID} from 'node:crypto';
import {lstatSync,realpathSync,unlinkSync} from 'node:fs';
import {basename,join,resolve} from 'node:path';
import {AppError} from '../../core/errors';
import {relativeWithin} from '../../core/platform-paths';
import type {AppCleanupResult} from '../../../../../packages/shared/src/app-storage';

type Entry={category:string;name:string;busy:()=>boolean};
type Candidate={entry:Entry;identity:string;bytes:number};
const overlap=(a:string,b:string)=>relativeWithin(a,b)!==null||relativeWithin(b,a)!==null;

// A cache producer must opt in with an exact file name and a liveness check.
// No producer owns application-level files yet. Never fall back to walking a directory.
export class CacheCatalog {
  private previews=new Map<string,{until:number;files:Candidate[]}>();
  constructor(private root:string,private protectedDirs:()=>string[],private catalog:Entry[]=[]){ }

  private inspect(entry:Entry):Candidate|undefined {
    if(!entry.name||basename(entry.name)!==entry.name||/[\\/:]/.test(entry.name)||entry.busy())return;
    const root=realpathSync(this.root);
    if(root!==resolve(this.root)||lstatSync(root).isSymbolicLink())return;
    for(const dir of this.protectedDirs()){
      if(overlap(root,resolve(dir))||overlap(root,realpathSync(dir)))return;
    }
    const path=join(root,entry.name),s=lstatSync(path,{bigint:true});
    if(!s.isFile()||s.nlink!==1n||realpathSync(path)!==path)return;
    return {entry,identity:[s.dev,s.ino,s.size,s.ctimeNs,s.mtimeNs].join(':'),bytes:Number(s.size)};
  }

  async scan(){
    const files:Candidate[]=[],groups=new Map<string,number>();
    for(const entry of this.catalog){
      try{
        const candidate=this.inspect(entry);if(!candidate)continue;
        files.push(candidate);
        groups.set(entry.category,(groups.get(entry.category)??0)+candidate.bytes);
      }catch{/* Unavailable, linked or inaccessible paths are never candidates. */}
    }
    const previewId=randomUUID();
    for(const [id,p] of this.previews)if(p.until<=Date.now()||this.previews.size>=32)this.previews.delete(id);
    this.previews.set(previewId,{files,until:Date.now()+600000});
    return {previewId,bytes:files.reduce((n,x)=>n+x.bytes,0),items:Array.from(groups,([category,bytes])=>({category,bytes}))};
  }

  async cleanup(previewId:string,categories:string[]):Promise<AppCleanupResult>{
    const preview=this.previews.get(previewId);this.previews.delete(previewId);
    if(!preview||preview.until<=Date.now())throw new AppError(409,'EXPIRED','请重新扫描缓存');
    const selected=new Set(categories);
    if(categories.some(c=>!preview.files.some(f=>f.entry.category===c)))throw new AppError(400,'CATEGORY','缓存类别不在本次扫描中');
    let removedBytes=0,changed=0;
    for(const {entry,identity,bytes} of preview.files){
      if(!selected.has(entry.category))continue;
      try{
        if(this.inspect(entry)?.identity!==identity){changed++;continue;}
        unlinkSync(join(this.root,entry.name));removedBytes+=bytes;
      }catch{changed++;}
    }
    return {removedBytes,skipped:changed?[{reason:'文件已变化、正在使用或不可访问',count:changed}]:[]};
  }
}
