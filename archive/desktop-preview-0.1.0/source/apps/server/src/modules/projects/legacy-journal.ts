import { randomUUID } from 'node:crypto';
import { mkdir, realpath, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join } from 'node:path';
import { z } from 'zod';
import { AppError } from '../../core/errors';
import { atomicBytes, atomicJson, digest, parseRegistry, projectSchema, readOptional, syncDirectory, type RegistryStore } from './registry-store';

const checksum=z.string().regex(/^[a-f\d]{64}$/);
const operation=z.strictObject({
  migrationId:z.string().uuid(),undoOf:z.string().uuid().nullable(),
  sourceRoot:z.string().refine(isAbsolute),sourceDigest:checksum,
  beforeDigest:checksum.nullable(),afterDigest:checksum.nullable(),
  selected:z.array(z.strictObject({project:projectSchema,status:z.enum(['ready','offline'])})).min(1)
});
const journalSchema=z.strictObject({history:z.array(operation),pending:operation.nullable()});
type Operation=z.infer<typeof operation>;
type Journal=z.infer<typeof journalSchema>;
const recoveryError=()=>new AppError(409,'RECOVERY_REQUIRED','清单或迁移记录已变化，已保留原件和恢复材料。请先核对清单。');
const unavailable=()=>new AppError(409,'UNDO_NOT_AVAILABLE','清单已有后续变化或项目仍打开，请逐项移除登记');

export class LegacyJournal {
  private directory!:string;
  private records:Journal={history:[],pending:null};
  constructor(private store:RegistryStore,private stateDir:string){}
  get history(){return this.records.history;}
  get latest(){const last=this.history.at(-1);return last?.undoOf?undefined:last;}
  private get path(){return join(this.directory,'journal.json');}
  private snapshot(id:string){return join(this.directory,id+'.snapshot');}
  private temporary(id:string){return this.store.path+'.'+id+'.partial';}
  private async save(records:Journal){
    await atomicJson(this.path,records);
    this.records=records;
  }
  private async finish(record:Operation){
    await this.save({history:[...this.history,record],pending:null});
    this.store.blocked=false;
  }
  async recoverRegistry(){
    const root=await realpath(dirname(this.store.path));
    this.directory=join(this.stateDir,'migrations',digest(root)!);
    const bytes=await readOptional(this.path);
    if(!bytes)return;
    try{this.records=journalSchema.parse(JSON.parse(bytes.toString('utf8')));}
    catch{throw recoveryError();}
    const pending=this.records.pending;
    if(!pending)return;
    this.store.blocked=true;
    const disk=await readOptional(this.store.path);
    if(digest(disk)===pending.beforeDigest){
      await this.discard(pending);
    }else if(digest(disk)===pending.afterDigest){
      parseRegistry(disk);
      await this.finish(pending);
    }else throw recoveryError();
  }
  private async discard(record:Operation){
    await unlink(this.temporary(record.migrationId)).catch((error:NodeJS.ErrnoException)=>{if(error.code!=='ENOENT')throw error;});
    await this.save({history:this.history,pending:null});
    this.store.blocked=false;
  }
  async commit(details:Pick<Operation,'selected'|'sourceRoot'|'sourceDigest'|'undoOf'>,next:Buffer|null,expectedDigest:string|null){
    parseRegistry(next);
    const prior=await this.store.snapshot();
    if(digest(prior)!==expectedDigest)throw recoveryError();
    const migrationId=randomUUID();
    const record={...details,migrationId,beforeDigest:digest(prior),afterDigest:digest(next)};
    if(record.beforeDigest===record.afterDigest)throw unavailable();
    await mkdir(this.directory,{recursive:true,mode:0o700});
    if(prior)await atomicBytes(this.snapshot(migrationId),prior);
    this.store.blocked=true;
    await this.save({history:this.history,pending:record});
    const check=async()=>{
      if(digest(await readOptional(this.store.path))!==record.beforeDigest)throw recoveryError();
    };
    try{
      if(next===null){
        await check();
        await unlink(this.store.path);
        await syncDirectory(dirname(this.store.path));
      }else await atomicBytes(this.store.path,next,this.temporary(migrationId),check);
      const disk=await readOptional(this.store.path);
      if(digest(disk)!==record.afterDigest)throw recoveryError();
      parseRegistry(disk);
      await this.finish(record);
      this.store.publish(disk);
      return migrationId;
    }catch(error){
      if(digest(await readOptional(this.store.path))===record.beforeDigest)await this.discard(record);
      throw error;
    }
  }
  async undoLegacy(id:string,opened:boolean){
    const previous=this.latest;
    if(opened||previous?.migrationId!==id||digest(await this.store.snapshot())!==previous.afterDigest)throw unavailable();
    const original=previous.beforeDigest===null?null:await readOptional(this.snapshot(id));
    if(digest(original)!==previous.beforeDigest)throw recoveryError();
    await this.commit({...previous,undoOf:id},original,previous.afterDigest);
  }
}
