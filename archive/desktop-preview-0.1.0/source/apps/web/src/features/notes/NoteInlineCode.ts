import Code from '@tiptap/extension-code';
// Code text can keep its own hyperlink and explicit size. Emphasis marks
// remain excluded, matching the editor's existing inline-code appearance.
export const NoteInlineCode=Code.extend({excludes:'code bold italic underline strike'});
