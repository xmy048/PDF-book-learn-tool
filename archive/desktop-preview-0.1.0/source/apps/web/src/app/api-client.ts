export class ApiError extends Error{constructor(message:string,public status:number,public details?:unknown,public code?:string){super(message);}}
let token='';
export async function api<T=any>(path:string,init:RequestInit={}):Promise<T>{
 if(!token)token=(await(await fetch('/api/session')).json()).token;
 const headers=new Headers(init.headers);if(init.method&&init.method!=='GET')headers.set('x-zhiye-session',token);
 if(init.body&&!(init.body instanceof FormData)&&!(init.body instanceof Blob)&&!headers.has('content-type'))headers.set('content-type','application/json');
 const res=await fetch('/api'+path,{...init,headers});if(!res.ok){const body=await res.json().catch(()=>({message:res.statusText}));throw new ApiError(body.message,res.status,body.details,body.code);}return res.json();
}
export const projectApi=(projectId:string)=><T=any>(path:string,init:RequestInit={})=>api<T>(`/projects/${projectId}${path}`,init);
export const json=(value:unknown)=>JSON.stringify(value);
