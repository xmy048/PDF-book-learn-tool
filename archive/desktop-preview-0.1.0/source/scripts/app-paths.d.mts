export type PathInput={root:string;platform:'linux'|'win32';home:string;env:NodeJS.ProcessEnv;documents:string|null;registry?:string;profileRoot?:string;layout:'source'|'release'};
export type AppPaths=Readonly<{
 appRoot:string;webRoot:string;pdfjsRoot:string;fontRoot:string;
 configDir:string;stateDir:string;registryDir:string;cacheDir:string;logDir:string;defaultProjectsDir:string|null;
}>;
export function resolveAppPaths(input:PathInput):AppPaths;
export function runtimePaths(options:{registry?:string|null;profileRoot?:string|null},root?:string,discoverDocuments?:boolean):AppPaths;
export function preparePaths(paths:AppPaths):Promise<{warnings:string[]}>;
