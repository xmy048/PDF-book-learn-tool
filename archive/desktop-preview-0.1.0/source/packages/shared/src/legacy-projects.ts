import type { ProjectDTO } from './index';

export type LegacyItem={
  entryId:string;
  project:ProjectDTO;
  status:'ready'|'offline'|'duplicate'|'conflict'|'invalid';
  reason:string;
};
export type LegacyPreview={previewId:string;expiresAt:number;items:LegacyItem[];keepOldRoot:boolean};
export type LegacyStatus={suggest:boolean;lastMigrationId:string|null;keepOldRoot:boolean;offlineIds:string[]};
export type LegacyResult={migrationId:string;added:number;offline:number;skipped:number;conflicts:number};
