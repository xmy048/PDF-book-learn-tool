export type StorageKind='automatic'|'manual'|'export'|'temporary';
export type StorageFile={id:string;kind:StorageKind;name:string;label:string;date:string;bytes:number};
export type StorageScan={
 name:string;root:string;total:number;
 sizes:Record<'backups'|'database'|'pdf'|'assets'|'exports'|'temporary'|'other',number>;
 files:StorageFile[];keep:number;enabled:boolean;manualCount:number;automaticCount:number;skipped:number;
};
export type CleanupResult={count:number;bytes:number;failed:string[]};
