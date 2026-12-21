import {randomUUID,createHash} from 'node:crypto';import {writeFile,rename,rm} from 'node:fs/promises';import {createReadStream} from 'node:fs';import {join} from 'node:path';import sharp from 'sharp';import {z} from 'zod';import type {FastifyInstance} from 'fastify';import {AppError,requireValue} from '../../core/errors';import {readJson} from '../../core/database';import type {ProjectContext,ProjectRegistry} from '../projects/registry';import {prefix,params} from '../documents/service';
export function ensureAssets(c:ProjectContext){c.db.exec('CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY,data TEXT NOT NULL)');}
export async function assetRoutes(app:FastifyInstance,registry:ProjectRegistry){
 app.post(prefix+'/assets',async req=>{const c=await registry.get(params(req).projectId);ensureAssets(c);const part=await req.file({limits:{fileSize:20*1024**2}});if(!part)throw new AppError(400,'IMAGE','请选择图片');let bytes:Buffer;try{bytes=await part.toBuffer();}catch{throw new AppError(413,'IMAGE_SIZE','图片最大为 20 MiB');}let meta;try{meta=await sharp(bytes,{limitInputPixels:40_000_000}).metadata();}catch{throw new AppError(400,'IMAGE','不是可识别的图片');}if(!meta.format||!['png','jpeg','webp'].includes(meta.format))throw new AppError(400,'IMAGE','仅支持 PNG / JPEG / WebP');const id=randomUUID();const path=id+'.'+meta.format;const temp=join(c.root,'staging',id);await writeFile(temp,bytes);await rename(temp,join(c.root,'assets',path));const asset={id,path,mime:'image/'+meta.format,byteSize:bytes.length,width:meta.width,height:meta.height,sha256:createHash('sha256').update(bytes).digest('hex'),filename:part.filename};c.db.prepare('INSERT INTO assets VALUES(?,?)').run(id,JSON.stringify(asset));return asset;});
 app.get(prefix+'/assets/:id',async(req,reply)=>{const c=await registry.get(params(req).projectId);ensureAssets(c);const a=requireValue(readJson<any>(c.db.prepare('SELECT data FROM assets WHERE id=?').get(params(req).id)));return reply.type(a.mime).header('x-content-type-options','nosniff').send(createReadStream(join(c.root,'assets',a.path)));});
 app.post(prefix+'/assets/:id/crop',async req=>{
  const c=await registry.get(params(req).projectId);ensureAssets(c);
  const bounds=z.object({left:z.number().int().min(0),top:z.number().int().min(0),width:z.number().int().min(1),height:z.number().int().min(1)}).strict().parse(req.body);
  const source=requireValue(readJson<any>(c.db.prepare('SELECT data FROM assets WHERE id=?').get(params(req).id)));
  // Only server-generated asset filenames from this project's database are used.
  if(typeof source.id!=='string'||!/^[-\w]+$/.test(source.id)||!['png','jpeg','webp'].some(extension=>source.path===source.id+'.'+extension))throw new AppError(400,'IMAGE_PATH','图片资产路径无效');
  let normalized;
  try{normalized=await sharp(join(c.root,'assets',source.path),{limitInputPixels:40_000_000}).autoOrient().toBuffer({resolveWithObject:true});}
  catch{throw new AppError(400,'IMAGE','无法读取图片资产');}
  if(bounds.left+bounds.width>normalized.info.width||bounds.top+bounds.height>normalized.info.height)throw new AppError(400,'IMAGE_BOUNDS','裁剪范围超出图片边界');
  const bytes=await sharp(normalized.data,{limitInputPixels:40_000_000}).extract(bounds).png().toBuffer();
  const id=randomUUID(),path=id+'.png',temp=join(c.root,'staging',id),destination=join(c.root,'assets',path);
  const asset={id,path,mime:'image/png',byteSize:bytes.length,width:bounds.width,height:bounds.height,sha256:createHash('sha256').update(bytes).digest('hex'),filename:'裁剪-'+String(source.filename??'图片')+'.png',originalAssetId:source.originalAssetId??source.id,derivedFromAssetId:source.id,crop:bounds};
  try{await writeFile(temp,bytes);await rename(temp,destination);c.db.prepare('INSERT INTO assets VALUES(?,?)').run(id,JSON.stringify(asset));}
  catch(e){await rm(temp,{force:true});await rm(destination,{force:true});throw e;}
  return asset;
 });
}
