import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

export async function isolatedRoot(){
  const root=await mkdtemp(join(tmpdir(),'zhiye-isolated-'));
  return {root,registry:join(root,'registry'),cleanup:()=>rm(root,{recursive:true,force:true})};
}
