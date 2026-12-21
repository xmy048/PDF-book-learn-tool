import {useEditorState,type Editor} from '@tiptap/react';
import {CellSelection,cellAround,findTable,TableMap} from '@tiptap/pm/tables';
import {closeHistory} from '@tiptap/pm/history';

type TableAction='addRowBefore'|'addRowAfter'|'deleteRow'|'addColumnBefore'|'addColumnAfter'|'deleteColumn'|'mergeCells'|'splitCell'|'toggleHeaderRow'|'deleteTable';
export function TableTools({editor}:{editor:Editor|null}){
 const state=useEditorState({editor,selector:({editor})=>{
  if(!editor)return null;const table=findTable(editor.state.selection.$from);if(!table)return null;
  const map=TableMap.get(table.node);let selected=0;if(editor.state.selection instanceof CellSelection)editor.state.selection.forEachCell(()=>selected++);
  return {rows:map.height,cols:map.width,selected,canMerge:editor.can().mergeCells(),canSplit:editor.can().splitCell(),canUndo:editor.can().undo(),canRedo:editor.can().redo()};
 }});
 if(!editor||!state)return null;
 function run(action:TableAction){
  editor!.chain().focus().command(({tr})=>{closeHistory(tr);return true;})[action]().run();
  // Keep each structural operation separate from the next action or typing.
  editor!.commands.command(({tr})=>{closeHistory(tr).setMeta('addToHistory',false);return true;});
 }
 function select(area:'cell'|'row'|'column'|'table'){
  editor!.chain().focus().command(({state,tr})=>{
   const cell=state.selection instanceof CellSelection?state.selection.$anchorCell:cellAround(state.selection.$from);if(!cell)return false;
   const table=findTable(cell);if(!table)return false;
   const map=TableMap.get(table.node);
   const selection=area==='row'?CellSelection.rowSelection(cell):area==='column'?CellSelection.colSelection(cell):area==='table'?new CellSelection(tr.doc.resolve(table.start+map.map[0]),tr.doc.resolve(table.start+map.map[map.map.length-1])):new CellSelection(cell);
   tr.setSelection(selection);return true;
  }).run();
 }
 return <div className="note-table-tools" role="group" aria-label="表格编辑工具栏">
  <div className="note-table-selection"><strong>表格 · {state.rows} 行 × {state.cols} 列</strong><span>选择</span>{([['cell','单元格','选择当前单元格'],['row','整行','选择当前行'],['column','整列','选择当前列'],['table','全表','选择整张表格']] as const).map(([area,label,name])=><button key={area} aria-label={name} onClick={()=>select(area)}>{label}</button>)}{state.selected>0&&<small>已选 {state.selected} 格，可设置字号和文字色</small>}</div>
  <div className="note-table-actions">{([['addRowBefore','上方插入行'],['addRowAfter','下方插入行'],['addColumnBefore','左侧插入列'],['addColumnAfter','右侧插入列'],['deleteRow','删除当前行'],['deleteColumn','删除当前列']] as const).map(([action,label])=><button key={action} onClick={()=>run(action)}>{label}</button>)}<button disabled={!state.canMerge} onClick={()=>run('mergeCells')}>合并单元格</button><button disabled={!state.canSplit} onClick={()=>run('splitCell')}>拆分单元格</button><button onClick={()=>run('toggleHeaderRow')}>切换表头行</button><button className="table-delete" onClick={()=>run('deleteTable')}>删除整张表格</button><button aria-label="撤销表格操作" disabled={!state.canUndo} onClick={()=>editor.chain().focus().undo().run()}>撤销</button><button aria-label="重做表格操作" disabled={!state.canRedo} onClick={()=>editor.chain().focus().redo().run()}>重做</button></div>
  <small className="table-resize-tip">拖行底边调行高 · 拖右下角调整表宽高</small>
 </div>;
}
