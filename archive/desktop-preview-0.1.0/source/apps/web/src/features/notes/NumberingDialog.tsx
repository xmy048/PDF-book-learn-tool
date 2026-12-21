import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {formats,label,scheme,validScheme,type Rule,type Scheme} from '../../../../../packages/shared/src/numbering-plan';

export function NumberingDialog({initial,current,linked,save,cancel}:{initial:Scheme;current:number;linked:boolean;save:(rules:Scheme,linked:boolean)=>void;cancel:()=>void}){
 const ref=useRef<HTMLDialogElement>(null);
 const [rules,setRules]=useState(initial),[index,select]=useState(current-1),[sync,setSync]=useState(linked);
 useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close();},[]);
 const rule=rules.levels[index];
 function patch(change:Partial<Rule>){
  setRules({...rules,levels:rules.levels.map((r,i)=>i===index?{...r,...change}:change.heading&&change.heading===r.heading?{...r,heading:0}:r)});
 }
 const valid=validScheme(rules);
 return createPortal(<dialog className="number-dialog" ref={ref} aria-label="多级编号设置" onCancel={cancel} onMouseDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()}>
  <form onSubmit={e=>{e.preventDefault();if(valid)save(rules,sync);}}>
   <header><strong>多级编号设置</strong><button type="button" aria-label="关闭编号设置" onClick={cancel}>×</button></header>
   <div className="number-grid">
    <section><b>选择级别 · 实时预览</b>
     <div className="number-preview">{rules.levels.map((r,i)=><button key={i} type="button" aria-label={`第 ${i+1} 级`} aria-pressed={i===index} onClick={()=>select(i)}>
      <small>{i+1}</small><span style={{marginLeft:Math.min(r.indent*.48,100),minWidth:Math.min((r.textIndent-r.indent)*.65,66)}}>{label(Math.max(1,Math.floor(r.start)),r)}</span>{sync&&r.heading?`标题 ${r.heading}`:'普通编号'}
     </button>)}</div>
     <small>选择左侧级别，调整对应的编号格式。每个标题样式只能绑定一个级别。</small>
    </section>
    <section><b>第 {index+1} 级</b>
     <label>关联样式<select value={rule.heading} disabled={!sync} onChange={e=>patch({heading:+e.target.value})}><option value="0">不绑定标题</option>{Array.from({length:6},(_,i)=><option key={i} value={i+1}>标题 {i+1}</option>)}</select></label>
     <label>编号类型<select value={rule.format} onChange={e=>patch({format:e.target.value as Rule['format']})}>{Object.entries(formats).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
     <div className="number-affix">编号格式<input aria-label="编号前缀" value={rule.prefix} placeholder="前缀" maxLength={12} onChange={e=>patch({prefix:e.target.value})}/><b>{label(Math.max(1,Math.floor(rule.start)),{...rule,prefix:'',suffix:''})}</b><input aria-label="编号后缀" value={rule.suffix} placeholder="后缀" maxLength={12} onChange={e=>patch({suffix:e.target.value})}/></div>
     <label>本级起始值<input type="number" required min={1} max={999999999} value={rule.start||''} onChange={e=>patch({start:+e.target.value})}/></label>
     <label>重新开始<select value={rule.restart} onChange={e=>patch({restart:+e.target.value})}><option value="0">一直连续</option>{Array.from({length:index},(_,i)=><option key={i} value={i+1}>遇到第 {i+1} 级</option>)}</select></label>
     <label>编号缩进 (px)<input type="number" min={0} max={480} value={rule.indent} onChange={e=>patch({indent:+e.target.value})}/></label>
     <label>文字缩进 (px)<input type="number" min={1} max={540} value={rule.textIndent} onChange={e=>patch({textIndent:+e.target.value})}/></label>
     <label className="check"><input type="checkbox" checked={sync} onChange={e=>setSync(e.target.checked)}/>标题与编号联动</label>
     {([['bodyIndent','正文与编号文字对齐'],['doubleEnter','双回车进入正文'],['nextBody','编号标题后按一次回车进入正文']] as const).map(([key,text])=><label className="check" key={key}><input type="checkbox" checked={rules[key]} onChange={e=>setRules({...rules,[key]:e.target.checked})}/>{text}</label>)}
    </section>
   </div>
   {!valid&&<p role="alert">请检查各级起始值、前后缀（不能含 %）和缩进，文字缩进须大于编号缩进。</p>}
   <footer><button type="button" onClick={()=>{setRules(scheme());setSync(true);}}>恢复默认</button><button type="button" onClick={cancel}>取消</button><button type="submit" disabled={!valid}>应用到本组</button></footer>
  </form>
 </dialog>,document.body);
}
