import {StorageDialog} from '../features/transfer/StorageManager';
import {useState,useRef} from 'react';
import {BookOpen,HardDrive,ArrowLeft,Upload,LoaderCircle} from 'lucide-react';
import {projectApi} from './api-client';
import type {DocumentDTO,ProjectDTO} from '../../../../packages/shared/src';
import {PdfReader} from '../features/pdf/PdfReader';
import {ProjectShelf} from './ProjectShelf';
export function App(){
 const [storage,setStorage]=useState(false);
 const leave=useRef<(()=>Promise<void>)|null>(null);
 const [project,setProject]=useState<ProjectDTO|null>(null),[docs,setDocs]=useState<DocumentDTO[]>([]),[doc,setDoc]=useState<DocumentDTO|null>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState('');
 async function home(){
  try{await leave.current?.();setDoc(null);setProject(null);history.replaceState(null,'','/');}
  catch(reason){setError(String(reason));}
 }
 async function enter(opened:ProjectDTO){
  const books=await projectApi(opened.projectId)<DocumentDTO[]>('/documents');
  const url=new URL(location.href);
  const requested=url.searchParams.get('project')===opened.projectId?url.searchParams.get('document'):null;
  const document=books.find(book=>book.id===requested);
  if(!document)url.searchParams.delete('document');
  url.searchParams.set('project',opened.projectId);history.replaceState(null,'',url);
  setProject(opened);setDocs(books);setDoc(document??null);setError('');
 }
 async function importPdf(file:File){if(!project)return;setBusy('复制教材到项目中…');setError('');try{const form=new FormData();form.append('file',file);const d=await projectApi(project.projectId)<DocumentDTO>('/documents/import',{method:'POST',body:form});setDocs(await projectApi(project.projectId)('/documents'));setDoc(d);const u=new URL(location.href);u.searchParams.set('document',d.id);history.replaceState(null,'',u);}catch(e){setError(String(e));}finally{setBusy('');}}
 return <div className="app"><header className="app-header"><button className="brand" onClick={home}><span className="brand-icon"><BookOpen size={21}/></span><span>知页<small>让理解留在原文旁</small></span></button><div className="header-trail">{project&&<><button className="plain" onClick={async()=>{try{await leave.current?.();setDoc(null);const u=new URL(location.href);u.searchParams.delete('document');history.replaceState(null,'',u);}catch(e){setError(String(e));}}}>{project.name}</button><span>/</span>{doc?<span>{doc.title}</span>:<span>项目教材</span>}</>}</div><span className="local-label"><span className="status-dot"/> 本地学习空间</span></header>
 {error&&<div role="alert" className="error-banner">{error}<button className="plain" onClick={()=>setError('')}>关闭</button></div>}
 {busy&&<div className="busy"><LoaderCircle className="spin" size={16}/>{busy}</div>}
 {!project?<ProjectShelf onEnter={enter}/>:doc?<PdfReader project={project} document={doc} onDocument={d=>{setDoc(d);setDocs(old=>old.map(x=>x.id===d.id?d:x));}} onError={setError} onRegisterLeave={fn=>leave.current=fn}/>:<main className="project-home"><button className="text-button" onClick={home}><ArrowLeft size={15}/>全部项目</button><div className="home-heading"><div><div className="eyebrow">独立项目 · {project.rootPath}</div><h1>{project.name}</h1><p>选择教材，继续上次的思考。</p></div><div className="actions"><button className="button" onClick={()=>setStorage(true)}><HardDrive size={16}/>存储管理</button><label className="button primary"><Upload size={16}/>导入 PDF<input type="file" hidden accept="application/pdf" onChange={e=>{const f=e.target.files?.[0];if(f)importPdf(f);e.target.value='';}}/></label></div></div><div className="project-grid">{docs.map(d=><button className="project-card book-card" key={d.id} onClick={async()=>{try{const fresh=await projectApi(project.projectId)<DocumentDTO>('/documents/'+d.id);setDoc(fresh);const u=new URL(location.href);u.searchParams.set('document',d.id);history.replaceState(null,'',u);}catch(e){setError(String(e));}}}><span className="book-cover"><BookOpen size={28}/></span><h2>{d.title}</h2><p>{d.pageCount?`${d.pageCount.toLocaleString()} 页`:'等待解析'} · {(d.byteSize/1024**2).toFixed(1)} MB</p><span className="text-button">打开教材 →</span></button>)}</div>{!docs.length&&<label className="import-empty"><BookOpen size={40}/><h2>为这个项目添加第一本教材</h2><p>选择 PDF 文件，自动导入原文与目录</p><span className="button primary">选择 PDF</span><input hidden type="file" accept="application/pdf" onChange={e=>{const f=e.target.files?.[0];if(f)importPdf(f);}}/></label>}</main>}
 {storage&&project&&<StorageDialog projectId={project.projectId} onClose={()=>setStorage(false)}/>}
 </div>;
}
