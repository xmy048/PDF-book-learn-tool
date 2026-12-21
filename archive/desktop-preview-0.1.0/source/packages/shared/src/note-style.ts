import {validFontSize} from './font-size';
export const DEFAULT_NOTE_FONT_SIZE=12,DEFAULT_NOTE_COLOR='#222222';
export const HEADING_SCALES=[1,1.75,1.5,1.25,1.125,1.0625,1];
export function validTextColor(value:unknown):value is string{return typeof value==='string'&&/^#[\da-f]{6}$/i.test(value);}
export function parseTextColor(value:string):string|null{
 const color=value.trim().toLowerCase();if(/^#[\da-f]{6}$/.test(color))return color;
 if(/^#[\da-f]{3}$/.test(color))return '#'+color.slice(1).split('').map(c=>c+c).join('');
 const rgb=/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/.exec(color);
 if(rgb&&rgb.slice(1).every(c=>Number(c)<=255))return '#'+rgb.slice(1).map(c=>Number(c).toString(16).padStart(2,'0')).join('');
 return null;
}
export function noteStyle(attrs?:Record<string,unknown>){return {fontSize:validFontSize(attrs?.defaultFontSize)?attrs.defaultFontSize:DEFAULT_NOTE_FONT_SIZE,color:validTextColor(attrs?.defaultColor)?attrs.defaultColor:DEFAULT_NOTE_COLOR};}
