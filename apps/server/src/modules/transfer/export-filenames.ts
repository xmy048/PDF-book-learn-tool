import type {NoteDTO,SectionDTO} from '../../../../../packages/shared/src';
import {chapterFor} from '../../../../../packages/shared/src/chapters';

function filenameTitle(value:string){
 let title=value.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g,'_').replace(/^[.\s]+|[.\s]+$/g,'')||'笔记';
 if(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(title))title='_'+title;
 // Keep complete Unicode characters within common filesystem byte limits.
 let result='';for(const char of title){if(Buffer.byteLength(result+char)>200)break;result+=char;}
 return result.replace(/[.\s]+$/g,'')||'笔记';
}

export function exportNoteFiles(notes:NoteDTO[],sections:SectionDTO[]):Map<string,string>{
 const sectionById=new Map(sections.map(section=>[section.id,section]));
 const group=(note:NoteDTO)=>chapterFor(sections,note.sectionId)?.id??null;
 const counts=new Map<string|null,number>();for(const note of notes){const key=group(note);counts.set(key,(counts.get(key)??0)+1);}
 const files=new Map<string,string>(),used=new Set<string>();
 const sorted=[...notes].sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
 for(const note of sorted){
  const key=group(note),sectionTitle=(key?sectionById.get(key)!.title:'未归属笔记');
  const base=filenameTitle(counts.get(key)!>1?`${sectionTitle} - ${note.title.trim()||'笔记'}`:sectionTitle);
  let filename=base+'.md',number=2;
  while(used.has(filename.normalize('NFKC').toLowerCase()))filename=`${base} (${number++}).md`;
  used.add(filename.normalize('NFKC').toLowerCase());files.set(note.id,filename);
 }
 return files;
}

export function markdownFileLink(filename:string){
 return encodeURIComponent(filename).replace(/[!'()*]/g,char=>'%'+char.charCodeAt(0).toString(16).toUpperCase());
}
