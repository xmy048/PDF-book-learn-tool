import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PDFDocument} from 'pdf-lib';
import {createApp} from '../apps/server/src/app';
export async function setup(){
 const root=await mkdtemp(join(tmpdir(),'zhiye-test-'));const app=await createApp({registryRoot:join(root,'registry')});
 const token=(await app.inject('/api/session')).json().token;
 const headers={'x-zhiye-session':token};
 const project=(await app.inject({method:'POST',url:'/api/projects',headers,payload:{name:'测试教材',rootPath:join(root,'project')}})).json();
 const base=`/api/projects/${project.projectId}`;
 const req=(method:'POST'|'PUT'|'PATCH'|'DELETE',path:string,payload?:Record<string,unknown>)=>app.inject({method,url:base+path,headers,payload});
 async function upload(path:string,bytes:Uint8Array,filename:string){const boundary='zhiye-test-boundary';return app.inject({method:'POST',url:base+path,headers:{...headers,'content-type':`multipart/form-data; boundary=${boundary}`},payload:Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),Buffer.from(bytes),Buffer.from(`\r\n--${boundary}--\r\n`)])});}
 async function pdf(){const p=await PDFDocument.create();p.addPage([600,800]).drawText('Linux open driver');p.addPage([600,800]).drawText('Second page');return p.save();}
 async function doc(){const bytes=await pdf();const r=await upload('/documents/import',bytes,'教程.pdf');if(r.statusCode!==200)throw Error(r.body);const d=r.json();await req('PUT',`/documents/${d.id}/metadata`,{validation:'ok',pageCount:2,outline:[],pageLabels:[]});return {...d,pageCount:2};}
 return {root,app,project,base,headers,req,upload,pdf,doc,close:async()=>{await app.close();await rm(root,{recursive:true,force:true});}};
}
