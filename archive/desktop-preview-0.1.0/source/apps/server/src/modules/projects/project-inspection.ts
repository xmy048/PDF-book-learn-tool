import { access, lstat, readFile, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { platform } from 'node:process';
import { AppError } from '../../core/errors';
import { canonicalPath, relativeWithin } from '../../core/platform-paths';

export const projectIdPattern=/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const unavailable=new Set(['ENOENT','ENODEV','ENETDOWN','ENETUNREACH','EHOSTUNREACH','ENOTCONN','ECONNRESET','ETIMEDOUT']);
export function offline(error:unknown){
  const code=(error as NodeJS.ErrnoException).code??'';
  return unavailable.has(code)||(platform==='win32'&&code==='UNKNOWN');
}
export async function registeredPath(path:string){
  try{return await canonicalPath(path);}
  catch(error){if(!offline(error))throw error;return resolve(path);}
}
export const samePath=(first:string,second:string)=>relative(first,second)==='';
export const overlaps=(first:string,second:string)=>relativeWithin(first,second)!==null||relativeWithin(second,first)!==null;

export async function databaseIdentity(root:string){
  const path=join(root,'library.sqlite');
  const file=await lstat(path,{bigint:true});
  if(!file.isFile())throw new Error('library.sqlite');
  await access(path,constants.R_OK);
  return [file.dev,file.ino,file.size,file.mtimeNs,file.ctimeNs].join(':');
}
export async function inspectProject(path:string,expectedId?:string){
  if(!isAbsolute(path))throw new AppError(400,'INVALID_PATH','请选择绝对路径');
  const root=await realpath(path);
  const metadata=join(root,'project.json');
  let data;
  try{
    if(!(await lstat(metadata)).isFile())throw new Error();
    data=JSON.parse(await readFile(metadata,'utf8'));
    if(data.formatVersion!==1||typeof data.name!=='string'||!data.name.trim()||typeof data.projectId!=='string'||!projectIdPattern.test(data.projectId))throw new Error();
  }catch{throw new AppError(400,'INVALID_PROJECT','项目标识缺失、无法读取或格式不受支持');}
  if(expectedId!==undefined&&data.projectId!==expectedId)throw new AppError(409,'PROJECT_ID_MISMATCH','此位置的项目 ID 与登记不符，请重新定位');
  try{await databaseIdentity(root);}catch{throw new AppError(409,'MISSING_DATABASE','项目数据库缺失或无法读取，请检查位置或使用备份恢复');}
  return {id:data.projectId as string,root,name:data.name as string};
}
