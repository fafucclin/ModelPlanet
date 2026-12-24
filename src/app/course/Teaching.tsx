import {useState} from "react";
import {Users,Presentation,ClipboardList,Radio,ArrowRight,Wheat} from "lucide-react";
import {type Board,type Command,phases,sequence} from "./api";
import s from "./course.module.css";
import {Experiment} from "./Experiment";
import {Assessment} from "./Assessment";
import {TeacherInteractions} from "./TeacherInteractions";
import UnifiedPortfolio from "@/components/UnifiedPortfolio";

function StudentPortrait({room,uid,name}:{room:number;uid:number;name:string}){
  const [open,toggle]=useState(false);
  return <>
    <button onClick={()=>toggle(true)}>查看学习画像</button>
    {open&&<UnifiedPortfolio member={{room,uid,name}} onClose={()=>toggle(false)}/>}
  </>;
}

export function Roster({b,send}:{b:Board;send:Command}){
  const [rename,setRename]=useState(false);
  return <section className={s.stack}>
    <h2>班级管理</h2>
    <div className={s.row}>
      <strong>邀请码　{b.code}</strong>
      <button onClick={()=>confirm("更换后原邀请码立即失效，已加入的学生不受影响。")&&send("rotate")}>更换邀请码</button>
      <button onClick={()=>setRename(!rename)}>修改班名</button>
    </div>
    {rename&&<form className={s.row} onSubmit={async e=>{e.preventDefault();if(await send("rename",{text:String(new FormData(e.currentTarget).get("name"))}))setRename(false);}}>
      <input name="name" aria-label="新班名" required maxLength={50} defaultValue={b.rooms.find(r=>r.id===b.room)?.name}/><button>保存班名</button>
    </form>}
    <h3>班级成员 · {b.members.length} 人</h3>
    <p>学生用邀请码注册或加入。移出成员时保留学习记录，并自动更新邀请码。</p>
    {b.members.map(m=><div key={m.id} className={s.line}>
      <strong>{m.name}　<small>{m.login}</small></strong><span>已交 {m.completed} / 13 章</span>
      <StudentPortrait room={b.room} uid={m.id} name={m.name}/>
      <button onClick={()=>confirm("确定移出 "+m.name+" 并更换邀请码？")&&send("remove",{member:m.id})}>移出</button>
    </div>)}
  </section>;
}

function Bars({b,exit=false,review=false}:{b:Board;exit?:boolean;review?:boolean}){
  const lesson=b.lesson!;
  const values=b.members.map(m=>exit?m.answer:m.vote).filter(v=>v!==null);
  return <section className={s.stack}>
    <h3>{exit?"离堂提交":"首答投票"}　{values.length} / {b.members.length}</h3>
    {(exit?lesson.options:lesson.choices).map((text,i)=>{
      const count=values.filter(v=>v===i).length;
      return <div key={i}><div className={s.spread}><span>{sequence[i]}　{text}{review&&lesson.correct===i?" ✓":""}</span><b>{count} 人</b></div>
        <progress value={count} max={values.length||1}/></div>;
    })}
  </section>
}

export function Teaching({b,send,busy,project,setProject,refresh}:{b:Board;send:Command;busy:boolean;project:boolean;setProject:(value:boolean)=>void;refresh:()=>void}){
  const l=b.lesson!,plan=b.plans[b.ch-1],live=b.live===b.ch;
  const [preview,previewStage]=useState(0),[edit,setEdit]=useState(false);
  const [task,setTask]=useState(plan.task||l.activity),[notice,setNotice]=useState("");
  const [details,show]=useState(false);
  const stage=live?b.stage:preview;
  const votes=b.members.filter(m=>m.vote!==null).length;
  const notes=b.members.filter(m=>m.note?.trim()).length;
  const submitted=b.members.filter(m=>m.answer!==null);
  function jump(i:number){if(live)void send("stage",{stage:i});else previewStage(i);}
  return <>
    <div className={s.spread}>
      <div><small>第 {b.ch} 章　{l.title}</small><h1>{l.case}</h1></div>
      <div className={s.row}>
        {!project&&<button onClick={()=>setEdit(!edit)}><ClipboardList/>编辑任务</button>}
        <button onClick={()=>setProject(!project)}><Presentation/>{project?"退出投屏":"课堂投屏"}</button>
        {live?<button disabled={busy} onClick={()=>{if(confirm((b.interaction?"进行中的互动将同时结束。":"")+"结束同步？本章保留为课后学习，学生仍能继续提交。"))void send("end");}}>结束授课</button>:
        <button disabled={busy||!!b.live||edit} className={s.primary} onClick={()=>send("start")}><Radio/>开始授课</button>}
      </div>
    </div>
    {!project&&edit&&<section className={s.box}>
      <label>本班探究任务<textarea maxLength={1200} value={task} onChange={e=>setTask(e.target.value)}/></label>
      <div className={s.row}><button className={s.primary} disabled={!task.trim()} onClick={async()=>{if(await send("publish",{text:task}))setEdit(false);}}>保存并发布</button>
        <button onClick={()=>setTask(l.activity)}>载入章节建议</button></div>
    </section>}
    {!project&&<div className={s.spread}>
      <div className={s.row}><Users/><b>{b.members.length} 名学生</b>　{votes} 票　{notes} 份记录　{submitted.length} 份离堂题</div>
      {!plan.published?<button disabled={edit} onClick={()=>send("publish",{text:task})}>发布课前任务</button>:<strong>已发布</strong>}
    </div>}
    <TeacherInteractions b={b} project={project} refresh={refresh}/>
    {!(project&&live&&b.interaction)&&<>
    <div className={s.phases}>{phases.map((v,i)=><button key={i} disabled={busy} aria-pressed={i===stage} onClick={()=>jump(i)}>{i+1}　{v}</button>)}</div>
    {!project&&b.ai_notice&&(stage===2||stage===4||details)&&<div role="status" className={s.aiHint}>
      <div><strong>{b.ai_notice}</strong>。在线问答和 AI 评价暂不可用，实验与本地规则反馈仍可使用。</div>
      <a href="/#settings" target="_blank" rel="noopener noreferrer">配置 DeepSeek</a>
    </div>}
    <section className={s.stage}>
      <div className={s.stack}>
        <strong className={s.kicker}>{live?"正在同步到学生端":"备课预览 · 未同步"}　/　{phases[stage]}</strong>
        <h2>{[l.goal,l.poll,plan.task||l.activity,l.question,l.feedback][stage]}</h2>
        {stage===0&&<p>从这个问题开始讨论　{l.poll}</p>}
        {stage===2&&b.ch===6&&<a href="/teacher" target="_blank" rel="noreferrer"><Wheat/>打开小麦决策树演示</a>}
        {stage===4&&<p>离堂题参考答案　{sequence[l.correct!]}　{l.options[l.correct!]}</p>}
        {b.message&&live&&<p className={s.callout}>教师提示　{b.message}</p>}
        {stage<4&&<div><button disabled={busy} className={s.primary} onClick={()=>jump(stage+1)}>进入{phases[stage+1]}<ArrowRight/></button></div>}
      </div>
      {stage===2?<div className={s.stack}><h3>探究记录　{notes} / {b.members.length}</h3><progress value={notes} max={b.members.length||1}/>
        <p>已运行交互实验　{b.members.filter(m=>m.trials>0).length} 人</p>
        <p>请写清比较条件、观察结果和结论的适用范围。</p>
        {b.ch===6&&<p>已打开小麦实验　{b.members.filter(m=>m.lab!==null).length} 人</p>}
      </div>:<Bars b={b} exit={stage>=3} review={stage===4}/>}
    </section>
    {stage===2&&<div className={s.box}><Experiment b={b}/></div>}
    </>}
    {live&&<form className={s.row} onSubmit={async e=>{e.preventDefault();if(await send("announce",{text:notice}))setNotice("");}}>
      <input className={s.grow} aria-label="全班提示" maxLength={250} value={notice} onChange={e=>setNotice(e.target.value)} placeholder="根据投票结果，向全班推送追问或提示"/>
      <button disabled={!notice.trim()}>发送提示</button>
      {b.message&&<button type="button" onClick={()=>send("announce",{text:""})}>撤下提示</button>}
    </form>}
    {!project&&<section className={s.box}>
      <div className={s.spread}><h3>本章学情</h3><button onClick={()=>show(!details)}>{details?"收起明细":"查看学生明细"}</button></div>
      <p>离堂题答对 {submitted.filter(m=>m.answer===l.correct).length} / {submitted.length} 人　·　尚未提交 {b.members.length-submitted.length} 人</p>
      {details&&b.members.map(m=><div key={m.id} className={s.entry}>
        <div className={s.spread}><strong>{m.name} ({m.login})</strong><span>首答 {m.vote===null?"—":sequence[m.vote]}　离堂题 {m.answer===null?"未交":m.answer===l.correct?"正确":"待复习"}　已交 {m.completed}/13 章</span></div>
        <p>{m.note||"暂无探究记录"}</p>
        <small>交互实验　{m.trials} 组参数</small>
        <StudentPortrait room={b.room} uid={m.id} name={m.name}/>
        {(m.trials>0||m.answer!==null)&&<ReviewPanel b={b} uid={m.id} version={m.trials} submitted={m.answer!==null}/>}
        {b.ch===6&&m.lab!==null&&<small>小麦实验 · 最近停在第 {m.lab+1} 环节</small>}
        {m.updated&&<small>更新于 {new Date(m.updated*1000).toLocaleString()}</small>}
      </div>)}
    </section>}
  </>;
}

function ReviewPanel({b,uid,version,submitted}:{b:Board;uid:number;version:number;submitted:boolean}){
  const [open,toggle]=useState(false);
  return <div className={s.stack}>
    <button onClick={()=>toggle(!open)}>{open?"收起评价":"实验明细与评价"}</button>
    {open&&<Assessment b={b} uid={uid} version={version} submitted={submitted}/>}
  </div>;
}
