import {useEffect,useRef,useState} from "react";
import {Wheat,CheckCircle2} from "lucide-react";
import WheatClass,{type PageState} from "@/components/wheat/WheatClass";
import {type Board,type Work,api,message,phases,sequence} from "./api";
import s from "./course.module.css";
import {Experiment} from "./Experiment";
import {Assessment} from "./Assessment";
import {StudentInteractions} from "./StudentInteractions";

export function Lab({b,close,refresh}:{b:Board;close:()=>void;refresh:()=>void}){
  const [initial,load]=useState<PageState|null|undefined>(undefined);
  const rev=useRef(0),pending=useRef<PageState|null>(null),writing=useRef(false);
  const [label,status]=useState("连接账号…"),[error,fail]=useState("");
  useEffect(()=>{
    let active=true;
    api<{state:PageState|null;revision:number}>("lab?room="+b.room).then(data=>{
      if(active){rev.current=data.revision;load(data.state);status("已同步");}
    }).catch(e=>fail(message(e)));
    const warn=(e:BeforeUnloadEvent)=>{if(writing.current||pending.current)e.preventDefault();};
    window.addEventListener("beforeunload",warn);
    return ()=>{active=false;window.removeEventListener("beforeunload",warn);};
  },[b.room]);
  async function flush(){
    if(writing.current)return;
    writing.current=true;fail("");status("正在保存…");
    try{
      while(pending.current){
        const state:PageState=pending.current;
        const data=await api<{revision:number}>("lab",{room:b.room,uid:b.user.id,state,revision:rev.current});
        rev.current=data.revision;
        if(state===pending.current)pending.current=null;
      }
      status("已同步到账号");
    }catch(e){fail(message(e));}
    finally{writing.current=false;}
  }
  function leave(){
    if(writing.current)return;
    if(!pending.current||confirm("仍有未同步的进度，确认离开吗？"))close();
  }
  return <>
    <div className={s.sync}>{error||label}　{b.live===6&&"课堂 · "+phases[b.stage]+"　"+b.message}
      {error&&<button onClick={()=>initial===undefined?location.reload():flush()}>重试</button>}
      <StudentInteractions b={b} refresh={refresh}/>
      <button onClick={leave}>返回第 6 章</button></div>
    {initial!==undefined&&<WheatClass teacher={false} account={{room:b.room,aiNotice:b.ai_notice,initial,save:state=>{
      if(state===initial)return;
      pending.current=state;void flush();
    },close:leave}}/>}
  </>;
}

function Choices({values,selected,pick,locked}:{values:string[];selected:number|null;pick:(i:number)=>void;locked:boolean}){
  return <div className={s.answers}>{values.map((text,i)=>
    <button key={i} disabled={locked} onClick={()=>pick(i)} aria-pressed={selected===i}>
      <b>{sequence[i]}</b>{text}
    </button>)}</div>;
}

export function Learning({b,refresh,openLab,block}:{b:Board;refresh:()=>void;openLab:()=>void;block:(v:boolean)=>void}){
  const w=b.work,l=b.lesson!,plan=b.plans[b.ch-1],live=b.live===b.ch;
  const [note,edit]=useState(w.note),[saved,save]=useState(w),[choice,pick]=useState<number|null>(w.answer);
  const [busy,setBusy]=useState(false),[error,fail]=useState("");
  const dirty=note!==saved.note,done=saved.answer!==null;
  const [version,update]=useState(0);
  const conflict=w.revision>saved.revision&&!busy;
  const row=useRef<(HTMLElement|null)[]>([]);
  useEffect(()=>{
    block(dirty||busy);
    const warn=(e:BeforeUnloadEvent)=>{if(dirty||busy)e.preventDefault();};
    window.addEventListener("beforeunload",warn);
    return ()=>{block(false);window.removeEventListener("beforeunload",warn);};
  },[dirty,busy,block]);
  useEffect(()=>{
    if(live)row.current[b.stage]?.scrollIntoView({block:"center"});
  },[live,b.stage]);
  useEffect(()=>{
    if(conflict&&!dirty){save(w);edit(w.note);pick(w.answer);}
  },[conflict,dirty,w]);
  async function submit(fields:Partial<Work>){
    if(busy||conflict)return;
    setBusy(true);fail("");
    const next={...saved,note,...fields};
    try{
      const res=await api<{revision:number}>("work",{uid:b.user.id,room:b.room,ch:b.ch,
        revision:saved.revision,vote:next.vote,answer:next.answer,note});
      save({...next,revision:res.revision});refresh();
    }catch(e){fail(message(e));}
    finally{setBusy(false);}
  }
  useEffect(()=>{
    if(!dirty||done||busy||error||conflict)return;
    const timer=setTimeout(()=>void submit({}),1050);
    return ()=>clearTimeout(timer);
  },[note,busy,saved,dirty,done,error,conflict]);
  const mark=(i:number)=>({ref:(el:HTMLElement|null)=>{row.current[i]=el;},className:s.box+" "+(live&&b.stage===i?s.focus:"")});
  return <>
    <section {...mark(0)}><small>第 {b.ch} 章　{l.title}</small>
      <h1>{l.case}</h1><p>{l.goal}</p>
    </section>
    {(error||conflict)&&<div role="alert">{error||"另一台设备已更新记录，请复制本页草稿后刷新。"}
      <button onClick={()=>location.reload()}>刷新</button></div>}
    <section {...mark(1)}><h2>首答投票</h2><strong>{l.poll}</strong>
      <Choices values={l.choices} selected={saved.vote} pick={vote=>submit({vote})} locked={busy||saved.vote!==null||conflict}/>
      <small>{saved.vote===null?"投票后保留首次判断。":"投票已保存，教师可查看统计。"}</small>
    </section>
    <section {...mark(2)}><h2>探究任务</h2><p>{plan.task||l.activity}</p>
      {b.ch===6&&<button disabled={dirty||busy} onClick={openLab}><Wheat/>进入小麦决策树实验</button>}
      <Experiment b={b} onChange={()=>update(v=>v+1)} cite={done||conflict||busy?undefined:v=>{
        const next=[note,v].filter(Boolean).join("\n");
        if(next.length>1600){fail("引用后超出 1600 字，请先精简记录。");return;}
        edit(next);fail("");
      }}/>
      <label>探究记录<textarea value={note} maxLength={1600} disabled={done||busy&&choice!==null} placeholder="写下观察、推理和结论，老师可以看到这份记录。" onChange={e=>{edit(e.target.value);fail("");}}/></label>
      <div className={s.row}><button onClick={()=>submit({})} disabled={busy||done||conflict||!dirty}>保存记录</button>
        <small role="status">{busy?"正在保存…":dirty?"尚未同步":saved.revision?"已同步到账号":"输入后自动保存"}</small></div>
    </section>
    <section {...mark(3)}><h2>离堂题</h2><strong>{l.question}</strong>
      <Choices values={l.options} selected={choice} pick={pick} locked={done||busy||conflict}/>
      {!done&&<div className={s.row}><button className={s.primary} disabled={busy||conflict||choice===null||saved.vote===null||!note.trim()} onClick={()=>submit({answer:choice})}>提交本章</button>
        <small>完成投票和记录后提交，提交后锁定本章作答。</small></div>}
    </section>
    <section {...mark(4)}>{done&&l.correct!==undefined?<><h2><CheckCircle2/> {saved.answer===l.correct?"回答正确":"再看一遍"} · 参考答案 {sequence[l.correct]}</h2><p>{l.feedback}</p></>:<p>提交后查看本章讲评。</p>}</section>
    {done&&l.correct!==undefined&&<div className={s.box}><Assessment b={b} uid={b.user.id} version={version}/></div>}
  </>;
}
