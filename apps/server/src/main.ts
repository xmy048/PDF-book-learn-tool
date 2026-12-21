import {createApp} from './app';
import {resolve} from 'node:path';
import {existsSync,createReadStream} from 'node:fs';
import fastifyStatic from '@fastify/static';
const args=process.argv.slice(2);const arg=(name:string,fallback:string)=>{const i=args.indexOf(name);return i>=0?args[i+1]:fallback;};
if(Number(process.versions.node.split('.')[0])!==24)throw Error('请使用 Node.js 24 启动知页');
const app=await createApp({registryRoot:resolve(arg('--registry','app-state'))});
await app.register(fastifyStatic,{root:resolve('node_modules/pdfjs-dist'),prefix:'/pdfjs/',decorateReply:false});
if(existsSync('dist/web')){await app.register(fastifyStatic,{root:resolve('dist/web'),prefix:'/',decorateReply:false});app.setNotFoundHandler((req,reply)=>req.url.startsWith('/api/')?reply.code(404).send({message:'接口不存在'}):reply.type('text/html').send(createReadStream(resolve('dist/web/index.html'))));}
try{const url=await app.listen({host:'127.0.0.1',port:Number(arg('--port','3210'))});console.log(`知页学习工作台 ${url}`);}catch(e){console.error('启动失败，端口可能已被占用。可使用 --port 指定其他端口。',e);await app.close();process.disconnect?.();process.exitCode=1;}
let closing=false;
async function shutdown(){if(closing)return;closing=true;await app.close();if(process.connected)process.disconnect?.();process.exit(process.exitCode??0);}
for(const sig of ['SIGINT','SIGTERM'] as const)process.on(sig,shutdown);
// The launcher asks Windows to close databases and locks before terminating.
process.on('message',message=>{if(message&&typeof message==='object'&&'type' in message&&message.type==='zhiye:shutdown')void shutdown();});
if(process.connected)process.on('disconnect',shutdown);
