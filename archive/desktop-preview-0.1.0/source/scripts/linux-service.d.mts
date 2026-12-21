import type {ServerOptions} from './launcher-utils.mjs';
export type ServiceOptions=ServerOptions&{mode:string};
export function serviceConfig(options:ServiceOptions,root?:string,node?:string):{name:string;registry:string;start:{command:string;args:string[]}};
export function managementCommand(options:ServiceOptions,action:string,root?:string):string;
export function unitStatus(name:string):{active:boolean;state:string;pid:number;owned:boolean;loaded:boolean};
export function manageLinuxService(options:ServiceOptions):Promise<void>;
