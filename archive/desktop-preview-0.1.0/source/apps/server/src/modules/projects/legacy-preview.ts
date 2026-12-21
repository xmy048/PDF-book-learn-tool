import { randomUUID } from 'node:crypto';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import type { LegacyItem, LegacyPreview } from '../../../../../packages/shared/src/legacy-projects';
import type { ProjectDTO } from '../../../../../packages/shared/src';
import { AppError } from '../../core/errors';
import { relativeWithin } from '../../core/platform-paths';
import { databaseIdentity, inspectProject, offline, overlaps, registeredPath, samePath } from './project-inspection';
import type { ProjectRegistry } from './registry';
import { digest, projectSchema } from './registry-store';

type Candidate=LegacyItem & {identity?:string};
type PreviewRecord={sourceRoot:string;requestedRoot:string;sourceDigest:string;targetDigest:string|null;items:Candidate[];expiresAt:number};
const instances=new WeakMap<ProjectRegistry,Map<string,PreviewRecord>>();
export function previews(registry:ProjectRegistry){
  let records=instances.get(registry);
  if(!records){records=new Map();instances.set(registry,records);}
  for(const [id,record] of records)if(record.expiresAt<=Date.now())records.delete(id);
  return records;
}

export async function readSource(sourceRoot:string,registry:ProjectRegistry){
  if(!isAbsolute(sourceRoot))throw new AppError(400,'INVALID_PATH','请选择旧版程序的绝对路径');
  try{
    const root=await realpath(sourceRoot);
    const path=join(root,'app-state','projects.json');
    const file=await stat(path,{bigint:true});
    const target=await stat(registry.store.path,{bigint:true}).catch((error:NodeJS.ErrnoException)=>{if(error.code!=='ENOENT')throw error;return null;});
    if((target&&file.dev===target.dev&&file.ino===target.ino)||samePath(await realpath(path),await registeredPath(registry.store.path))){
      throw new AppError(409,'SAME_REGISTRY','源清单与当前清单相同，无需接入');
    }
    if(!file.isFile()||!samePath(await realpath(path),path))throw new Error();
    const bytes=await readFile(path);
    const entries:unknown=JSON.parse(bytes.toString('utf8'));
    if(!Array.isArray(entries))throw new Error();
    return {root,sourceDigest:digest(bytes)!,entries:entries as unknown[]};
  }catch(error){
    if(error instanceof AppError)throw error;
    throw new AppError(400,'INVALID_SOURCE','无法读取旧版 app-state/projects.json，请检查文件位置、权限和格式');
  }
}

async function inspectEntry(entry:unknown):Promise<Candidate>{
  const entryId=randomUUID();
  const parsed=projectSchema.safeParse(entry);
  if(!parsed.success){
    const project={projectId:'',name:'无法识别的项目',rootPath:'',lastOpenedAt:''};
    return {entryId,project,status:'invalid',reason:'登记信息不完整或路径无效'};
  }
  const project=parsed.data;
  try{
    const {root}=await inspectProject(project.rootPath,project.projectId);
    const directory=await stat(root,{bigint:true});
    const identity=[directory.dev,directory.ino,await databaseIdentity(root),digest(await readFile(join(root,'project.json')))].join(':');
    return {entryId,project:{...project,rootPath:root},identity,status:'ready',reason:'可接入，首次打开时检查数据库'};
  }catch(error){
    if(offline(error)){
      const link=await lstat(project.rootPath).catch(()=>null);
      if(!link)return {entryId,project,status:'offline',reason:'存储位置暂不可用，可保留原位置'};
    }
    return {entryId,project,status:'invalid',reason:error instanceof AppError?error.message:'目录或文件无法读取，请检查权限'};
  }
}
function collision(first:ProjectDTO,second:ProjectDTO){
  if(first.projectId===second.projectId)return samePath(first.rootPath,second.rootPath)?'duplicate':'conflict';
  if(overlaps(first.rootPath,second.rootPath))return 'conflict';
}
function rejectItem(item:Candidate,status:'conflict'|'duplicate'){
  item.status=status;
  item.reason=status==='duplicate'?'已登记或重复，保留原有记录':'项目 ID 或目录冲突，请核实位置';
}
export async function scanLegacy(sourceRoot:string,registry:ProjectRegistry){
  const {root,sourceDigest,entries}=await readSource(sourceRoot,registry);
  const targetDigest=digest(await registry.store.snapshot());
  const registered:ProjectDTO[]=[];
  for(const project of registry.projects)registered.push({...project,rootPath:await registeredPath(project.rootPath)});
  const items:Candidate[]=[];
  for(const entry of entries){
    const item=await inspectEntry(entry);
    items.push(item);
    if(item.status==='invalid'&&!item.project.projectId)continue;
    const location={...item.project,rootPath:await registeredPath(item.project.rootPath).catch(()=>item.project.rootPath)};
    const collisionType=registered.map(project=>collision(location,project)).find(Boolean);
    if(collisionType){rejectItem(item,collisionType);continue;}
    if(item.status==='invalid')continue;
    try{await registry.checkLocation(location.rootPath);}
    catch{rejectItem(item,'conflict');}
  }
  const eligible=items.filter(item=>item.status==='ready'||item.status==='offline');
  const locations:ProjectDTO[]=[];
  for(const {project} of eligible)locations.push({...project,rootPath:await registeredPath(project.rootPath)});
  for(const [index,item] of eligible.entries()){
    for(let previous=0;previous<index;previous++){
      const type=collision(locations[index],locations[previous]);
      if(!type)continue;
      const other=eligible[previous];
      if(type==='duplicate'){rejectItem(item,type);continue;}
      if(item.project.projectId===other.project.projectId){rejectItem(other,type);rejectItem(item,type);}
      else if(other.status==='offline'&&item.status==='ready')rejectItem(other,type);
      else if(other.status==='ready'&&item.status==='offline')rejectItem(item,type);
      else {rejectItem(other,type);rejectItem(item,type);}
    }
  }
  return {sourceRoot:root,sourceDigest,targetDigest,items};
}
export async function previewLegacy(sourceRoot:string,registry:ProjectRegistry):Promise<LegacyPreview>{
  return registry.store.exclusive(async()=>{
    const record=await scanLegacy(sourceRoot,registry);
    const previewId=randomUUID(),expiresAt=Date.now()+600000;
    previews(registry).set(previewId,{...record,requestedRoot:sourceRoot,expiresAt});
    const items=record.items.map(({entryId,project,status,reason})=>({entryId,project:{...project},status,reason}));
    return {previewId,expiresAt,items,keepOldRoot:items.some(({project})=>project.rootPath&&relativeWithin(record.sourceRoot,project.rootPath)!==null)};
  });
}
