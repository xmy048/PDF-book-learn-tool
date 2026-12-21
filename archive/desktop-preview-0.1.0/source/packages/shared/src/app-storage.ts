export type AppStorageReport = {
  appRoot:string; configDir:string; registryFile:string; logDir:string; cacheDir:string;
  defaultProjectsDir:string|null; separator:'/'|'\\'; warnings:string[];
  previewId:string; bytes:number; items:{category:string;bytes:number}[];
};
export type AppCleanupResult = {removedBytes:number;skipped:{reason:string;count:number}[]};

export function suggestedPath(report:Pick<AppStorageReport,'defaultProjectsDir'|'separator'>|undefined,name:string){
 const child=name.trim();
 if(!report?.defaultProjectsDir||!child||/[<>:"/\\|?*\x00-\x1f]|\.$/.test(child))return '';
 if(/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i.test(child))return '';
 if(new TextEncoder().encode(child).length>255)return '';
 const {defaultProjectsDir,separator}=report;
 return defaultProjectsDir+(defaultProjectsDir.endsWith(separator)?'':separator)+child;
}

export type FolderListing={
  path:string;parent:string|null;separator:AppStorageReport['separator'];empty:boolean;
  places:{name:string;path:string}[];folders:{name:string;path:string}[];
};
