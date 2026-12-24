import {useEffect,useRef,useState,type RefObject} from "react";
import {CheckCircle2,History,MessagesSquare,NotebookPen,Send,X} from "lucide-react";
import {message,type Board} from "./api";
import {forms,interactions,labels,letter,type Activity,type Answer,type Summary} from "./interaction";
import s from "./course.module.css";
import ui from "./studentInteraction.module.css";

type Props={b:Board;refresh:()=>void};
const when=(time:number)=>new Date(time*1000).toLocaleString("zh-CN",{hour12:false});

type DraftCache=RefObject<{id:number;answers:Answer[]}|null>;
function Sheet({a,b,refresh,leave,cache}:{a:Activity;leave:()=>void;cache:DraftCache}&Props){
  const [input,set]=useState<Answer[]>(()=>cache.current?.id===a.id?cache.current.answers:
    a.questions.map(q=>q.type==="text"?"":[]));
  const [saved,save]=useState<Activity|null>(null);
  const [busy,wait]=useState(false),[error,fail]=useState("");
  const result=a.closed?a:saved||a;
  const locked=result.responded||!!result.closed;
  const answers=result.mine||input;
  const completed=input.filter(v=>typeof v==="string"?v.trim():v.length).length;
  function change(i:number,value:Answer){
    const next=input.map((v,j)=>i===j?value:v);
    cache.current={id:a.id,answers:next};
    set(next);
  }
  async function send(){
    if(locked||busy)return;
    wait(true);fail("");
    try{
      const response=await interactions.submit({...b,ch:b.live||b.ch},a.id,input);
      save(response);
      if(cache.current?.id===a.id)cache.current=null;
      if(a.anonymous)set([]);
      refresh();
    }catch(e){fail(message(e));refresh();}
    finally{wait(false);}
  }
  return <>
    <div className={ui.heading}>
      <small>{labels[a.kind]}　{when(a.created)}</small>
      <h2>{a.title}</h2>
      {a.picked?<p className={ui.draw}>请 <strong>{a.picked.name}</strong> 回答</p>:
        a.anonymous?<p>匿名问卷不进入个人档案。请勿在回答里填写姓名、学号等身份信息。</p>:
        locked?<p role="status">{result.total!==null&&result.correct!==result.total?<NotebookPen/>:<CheckCircle2/>}{result.total!==null?"答对 "+result.correct+" / "+result.total+" 题":
          a.closed?"已结束":"已提交"+(a.kind==="quiz"?"，老师结束本轮后可查看解析":"")}</p>:
        <p>本轮只提交一次，结束后可在互动记录中回看。</p>}
    </div>
    {locked&&a.anonymous?<p className={ui.notice} role="status">匿名问卷已提交。系统不保留与你账号关联的答案。</p>:
      <form onSubmit={e=>{e.preventDefault();void send();}}>
        {a.questions.map((q,i)=>{
          const value=answers[i],selected=Array.isArray(value)?value:[];
          const graded=!!a.closed&&a.kind==="quiz";
          return <fieldset key={i} disabled={locked||busy} className={ui.item}>
            <legend><small>{i+1} / {a.questions.length}　{forms[q.type]}</small>{q.prompt}</legend>
            {q.type==="text"?locked?<p className={ui.text}>{value}</p>:
              <textarea aria-label={"第 "+(i+1)+" 题回答"} maxLength={1000} placeholder="写下你的想法…" value={String(value)}
                onChange={e=>change(i,e.target.value)}/>:
              q.options.map((option,j)=>{
                const checked=selected.includes(j);
                return <label key={j} className={ui.choice} data-selected={checked} data-missed={graded&&checked&&!q.correct.includes(j)}>
                  <input type={q.type==="multiple"?"checkbox":"radio"} checked={checked} name={"response-"+i}
                    onChange={()=>change(i,q.type!=="multiple"?[j]:checked?selected.filter(k=>k!==j):[...selected,j])}/>
                  <b>{letter(j)}</b>{option}
                </label>;
              })}
            {graded&&<div className={ui.explain}>
              <strong>{selected.length===q.correct.length&&q.correct.every(k=>selected.includes(k))?"回答正确":"再想一想"}　
                参考答案 {q.correct.map(letter).join("、")}</strong>
              {q.explanation&&<p>{q.explanation}</p>}
            </div>}
          </fieldset>;
        })}
        {error&&<div role="alert">{error}</div>}
        <div className={ui.foot}>
          {a.picked||locked?<button type="button" onClick={leave}>返回课堂</button>:
            <><small>已作答 {completed} / {a.questions.length}</small>
            <button className={s.primary} disabled={busy||completed!==a.questions.length}>
              <Send/>{busy?"正在提交…":a.anonymous?"提交匿名问卷":"提交作答"}
            </button></>}
        </div>
      </form>}
  </>;
}

type Screen="live"|"history"|"finished"|number;
export function StudentInteractions({b,refresh}:Props){
  const cache:DraftCache=useRef(null);
  const dialog=useRef<HTMLDialogElement>(null),last=useRef<{id:number;ch:number}|null>(null);
  const [screen,show]=useState<Screen|"">("");
  const [list,update]=useState<Summary[]|null>(null),[review,read]=useState<Activity|null>(null);
  const [error,fail]=useState("");
  const a=b.interaction;
  const leave=()=>dialog.current?.close();
  function open(next:Screen){
    fail("");show(next);
    if(next==="history")update(null);
    if(typeof next==="number")read(null);
    dialog.current?.showModal();
    dialog.current?.scrollTo(0,0);
  }
  useEffect(()=>{
    const id=Number(new URLSearchParams(location.search).get("activity"));
    if(Number.isSafeInteger(id)&&id>0)open(id);
  },[]);
  useEffect(()=>{
    if(!a||a.responded||cache.current?.id!==a.id)cache.current=null;
    if(a&&last.current?.id!==a.id){
      last.current={id:a.id,ch:b.live!};
      // Leave drafts and other dialogs undisturbed. The live button stays in the classroom bar.
      const editing=document.activeElement?.matches("input,textarea,select,[contenteditable=true]");
      if(!a.responded&&!editing&&(!document.querySelector("dialog[open],[role=dialog]")||
          (dialog.current?.open&&(screen==="live"||screen==="finished"))))open("live");
    }else if(!a&&last.current&&screen==="live"&&dialog.current?.open){
      open("finished");
    }
  },[a?.id,a?.responded,screen]);
  useEffect(()=>{
    let active=true;
    if(screen==="history")interactions.history(b).then(v=>{if(active)update(v);}).catch(e=>{if(active)fail(message(e));});
    if(typeof screen==="number")interactions.detail(b,screen).then(v=>{if(active)read(v);}).catch(e=>{if(active)fail(message(e));});
    if(screen==="finished"&&last.current){
      const prev=last.current;
      interactions.detail({...b,ch:prev.ch},prev.id).then(v=>{if(active)read(v);}).catch(()=>{});
    }
    return ()=>{active=false;};
  },[screen,b.room,b.ch]);
  const reviewId=screen==="finished"?last.current?.id:typeof screen==="number"?screen:null;
  const item=screen==="live"?a:reviewId===review?.id?review:null;
  return <>
    {a&&<button className={ui.join} onClick={()=>open("live")}><MessagesSquare/>{labels[a.kind]}{a.responded?" · 已提交":" · 进行中"}</button>}
    <button onClick={()=>open("history")}><History/>我的互动记录</button>
    <dialog ref={dialog} className={s.app+" "+ui.panel} aria-labelledby="interaction-heading" onClose={()=>show("")}>
      <header className={ui.head}>
        <strong id="interaction-heading">{screen==="history"||typeof screen==="number"?"第 "+b.ch+" 章 · 我的互动记录":"第 "+(b.live||last.current?.ch||b.ch)+" 章 · 课堂互动"}</strong>
        <button aria-label="关闭课堂互动" onClick={leave}><X/></button>
      </header>
      {error?<div role="alert">{error}</div>:item?<Sheet key={item.id} a={item} b={b} refresh={refresh} leave={leave} cache={cache}/>:
        screen==="history"&&list?<div className={ui.list}>
          <p>这里保留你参与过的实名互动和点名记录。匿名问卷不在此列。</p>
          {list.map(row=><button key={row.id} onClick={()=>open(row.id)}>
            <small>{labels[row.kind]}　{when(row.created)}</small>{row.title}</button>)}
          {!list.length&&<p>本章还没有可回看的互动。</p>}
        </div>:screen==="finished"?<p className={ui.notice}>本轮互动已结束。</p>:<p className={ui.notice}>正在读取互动…</p>}
      {typeof screen==="number"&&<button className={ui.back} onClick={()=>open("history")}><History/>全部互动记录</button>}
    </dialog>
  </>;
}
