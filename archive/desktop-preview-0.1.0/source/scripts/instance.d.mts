export type InstanceState='absent'|'ready'|'starting'|'conflict';
export const conflictMessage:string;
export function canonicalRegistry(directory:string):string;
export function acquireInstance(registryDir:string,port:number):Promise<{id:string;release:()=>Promise<void>}>;
export function probeInstance(registryDir:string,port:number,expectedPid?:number):Promise<InstanceState>;
