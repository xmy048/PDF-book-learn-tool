import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {open,readFile,rename,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {isolatedRoot} from '../isolation';
import {acquireProjectLock} from '../../apps/server/src/modules/projects/project-lock';

vi.mock('node:fs/promises',async importOriginal=>{
  const fs=await importOriginal<typeof import('node:fs/promises')>();
  return {...fs,open:vi.fn(fs.open)};
});
let env:Awaited<ReturnType<typeof isolatedRoot>>;
beforeEach(async()=>{env=await isolatedRoot()});
afterEach(async()=>{vi.restoreAllMocks();await env.cleanup()});

it.each([false,true])('锁文件部分写入失败时只回收自己的文件，外部替换：%s',async replaced=>{
  const owner=join(env.root,'.zhiye-lock','owner.json');
  const original=vi.mocked(open).getMockImplementation()!;
  vi.mocked(open).mockImplementationOnce(async(...args)=>{
    const handle=await original(...args);
    vi.spyOn(handle,'writeFile').mockImplementationOnce(async()=>{
      await handle.write('{');
      if(replaced){await rename(owner,join(env.root,'partial'));await writeFile(owner,'other');}
      throw Object.assign(Error('disk full'),{code:'ENOSPC'});
    });
    return handle;
  });
  await expect(acquireProjectLock(env.root)).rejects.toMatchObject({code:'ENOSPC'});
  if(replaced){
    expect(await readFile(owner,'utf8')).toBe('other');
    await expect(acquireProjectLock(env.root)).rejects.toMatchObject({code:'PROJECT_LOCKED'});
  }else{
    const unlock=await acquireProjectLock(env.root);await unlock();
  }
});
