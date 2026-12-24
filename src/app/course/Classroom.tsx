"use client";
import {useEffect,useRef,useState} from "react";
import {BookOpen,LogOut,Plus,Radio,Users,LibraryBig,Orbit} from "lucide-react";
import CourseCompanion from "@/components/CourseCompanion";
import {course} from "@/components/wheat/lesson";
import {api,Failure,message,phases,type Board,type Command} from "./api";
import {Roster,Teaching} from "./Teaching";
import {Learning,Lab} from "./Learning";
import {StudentInteractions} from "./StudentInteractions";
import {Login} from "./Login";
import {Insights} from "./Insights";
import s from "./course.module.css";

type Status={setup:boolean;local:boolean};
function destination(){
  const q=new URLSearchParams(location.search);
  const id=Number(q.get("room")),chapter=Number(q.get("ch"));
  const room=Number.isSafeInteger(id)&&id>0?id:0;
  const ch=Number.isInteger(chapter)&&chapter>0&&chapter<=13?chapter:0;
  return {room,ch,lab:room>0&&ch===6&&q.get("lab")==="1"};
}
function afterLogin(){
  if(new URLSearchParams(location.search).get("returnTo")==="planet")location.replace("/");
  else location.replace(location.pathname+location.search);
}
export default function Classroom(){
  const [status,info]=useState<Status|null>(null),[b,set]=useState<Board|null>(null);
  const [error,fail]=useState(""),[offline,disconnected]=useState(false);
  const [roster,manage]=useState(false),[project,projecting]=useState(false),[lab,experiment]=useState(false);
  const [busy,wait]=useState(false),[adding,add]=useState(false),[blocked,block]=useState(false);
  const seq=useRef(0),selected=useRef({room:0,ch:0}),uid=useRef(0);
  async function load(room=selected.current.room,ch=selected.current.ch,openLab=false){
    const n=++seq.current;
    try{
      const board=await api<Board>("board?room="+room+"&ch="+ch);
      if(seq.current!==n)return;
      if(uid.current&&uid.current!==board.user.id){location.replace("/course");return;}
      uid.current=board.user.id;
      selected.current={room:board.room||0,ch:board.ch||0};
      if(openLab&&board.user.role==="student"&&board.room===room&&board.ch===6&&board.lesson)experiment(true);
      set(board);disconnected(false);info(null);
    }catch(e){
      if(seq.current!==n)return;
      if(e instanceof Failure&&e.status===401){
        set(null);selected.current={room:0,ch:0};uid.current=0;experiment(false);projecting(false);manage(false);add(false);
        try{const result=await api<Status>("status");if(seq.current===n)info(result);}catch(err){fail(message(err));}
      }else if(e instanceof Failure&&e.status===403&&room){
        experiment(false);projecting(false);manage(false);set(null);fail("班级访问权限已变更。");void load(0,0);
      }else{disconnected(true);if(!b)fail(message(e));}
    }
  }
  useEffect(()=>{
    const {room,ch,lab}=destination();
    void load(room,ch,lab);
  },[]);
  useEffect(()=>{
    if(!b?.user.id)return;
    const url=b.room?"/course?room="+b.room+"&ch="+b.ch+(lab?"&lab=1":""):"/course";
    if(location.pathname+location.search!==url)history.replaceState(null,"",url);
  },[b?.user.id,b?.room,b?.ch,lab]);
  useEffect(()=>{
    if(!b?.user.id)return;
    const sync=()=>{if(!document.hidden)void load();};
    const timer=setInterval(sync,3000);
    window.addEventListener("focus",sync);
    return ()=>{clearInterval(timer);window.removeEventListener("focus",sync);};
  },[b?.user.id]);
  function switchView(room:number,ch:number){
    if(blocked&&!confirm("记录尚未保存，确认离开？"))return;
    manage(false);add(false);projecting(false);fail("");void load(room,ch);
  }
  const send:Command=async(action,params={})=>{
    if(!b||busy)return false;
    wait(true);fail("");
    try{
      const result=await api<{room:number}>("control",{action,room:b.room,ch:b.ch,uid:b.user.id,...params});
      const newRoom=action==="create"||action==="join";
      if(newRoom){manage(false);add(false);}
      await load(result.room,newRoom?0:b.ch);
      if(action==="end")projecting(false);
      return true;
    }catch(e){fail(message(e));return false;}
    finally{wait(false);}
  };
  if(!b)return <div className={s.app}>{status?<Login {...status} done={afterLogin}/>:
    <div className={s.box}>{error||"正在连接课程中心…"}{error&&<button onClick={()=>location.reload()}>重试</button>}</div>}</div>;
  const teacher=b.user.role==="teacher",room=b.rooms.find(x=>x.id===b.room);
  if(lab&&room&&!teacher)return <><Lab b={b} close={()=>experiment(false)} refresh={()=>void load()}/><CourseCompanion b={b}/></>;
  return <><div className={s.app}>
    <header className={s.top}>
      <strong><BookOpen/>{course}</strong>
      <span>{teacher?"教师工作台":"学生课堂"}</span>
      <span className={s.grow}/>
      <span>{offline?"连接中断，自动重试中":room?"每 3 秒同步":""}</span>
      {!project&&<><b>{b.user.name}</b><button onClick={async()=>{
        if(blocked&&!confirm("有未保存的记录，确认退出？"))return;
        try{await api("logout",{});location.replace("/course");}catch(e){fail(message(e));}
      }}><LogOut/>退出</button></>}
    </header>
    {error&&<div role="alert">{error}<button onClick={()=>fail("")}>关闭</button></div>}
    {!project&&<div className={s.bar}>
      {room&&<select aria-label="当前班级" value={room.id} onChange={e=>switchView(Number(e.target.value),0)}>
        {b.rooms.map(r=><option key={r.id} value={r.id}>{r.name}{r.live?" · 上课中":""}</option>)}</select>}
      {teacher&&room&&<button aria-pressed={roster} onClick={()=>{manage(!roster);add(false);}}><Users/>{roster?"返回授课":"班级管理"}</button>}
      {room&&<button onClick={()=>{if(!blocked)add(!adding);}} disabled={blocked}><Plus/>{teacher?"新建班级":"加入班级"}</button>}
      <span className={s.grow}/>
      {!teacher&&b.recent&&<button disabled={blocked} onClick={()=>{
        const last=b.recent!;
        if(last.room===b.room&&last.ch===b.ch){
          if(last.lab)experiment(true);
          else document.querySelector("main textarea")?.scrollIntoView({block:"center"});
        }else switchView(last.room,last.ch);
      }}>继续上次学习 · 第 {b.recent.ch} 章{b.recent.lab?"实验":""}</button>}
      {(room||!teacher)&&<Insights key={b.room} b={b} openChapter={ch=>switchView(b.room,ch)}/>}
      {teacher&&<a href="/teacher">小麦录课</a>}
      <a href="/"><Orbit/>模力星球自主学习</a>
    </div>}
    {(!room||adding)&&<form className={s.form} onSubmit={e=>{
      e.preventDefault();void send(teacher?"create":"join",{text:String(new FormData(e.currentTarget).get("text"))});
    }}>
      <h2>{teacher?"创建教学班":"加入教学班"}</h2>
      <p>{teacher?"每个班级独立保存 13 章的任务、投票与记录。创建后到班级管理获取邀请码。":"向任课教师获取邀请码。"}</p>
      <label>{teacher?"班级名称":"邀请码"}<input required name="text" maxLength={teacher?50:16} placeholder={teacher?"例如　智慧农业 2026 级一班":"10 位班级邀请码"}/></label>
      <button className={s.primary} disabled={busy}>{teacher?"创建班级":"确认加入"}</button>
    </form>}
    {room&&!adding&&<div className={project?s.project:s.layout}>
      {!project&&<nav className={s.rail} aria-label="章节目录">
        <h3><LibraryBig/>课程目录</h3>
        <small>{teacher?b.plans.filter(p=>p.published).length+" / 13 章已发布":b.plans.filter(p=>p.progress==="已提交").length+" / 13 章已提交"}</small>
        {b.plans.map(p=><button key={p.ch} aria-current={p.ch===b.ch&&!roster?"page":undefined} onClick={()=>switchView(room.id,p.ch)}>
          <span>{String(p.ch).padStart(2,"0")}</span><span>{p.title}</span>
          <small>{p.ch===b.live?"上课中":!p.published?"未发布":teacher?"已发布":p.progress}</small>
        </button>)}
      </nav>}
      <main className={s.stack} key={b.room+"-"+b.ch}>
        {!project&&(!!b.live||!teacher)&&<div className={b.live?s.live:s.row}>
          {!!b.live&&<><Radio/><b>第 {b.live} 章 · {phases[b.stage]}</b>
            <span>{b.message}</span>{(b.ch!==b.live||roster)&&<button onClick={()=>switchView(b.room,b.live!)}>进入课堂</button>}</>}
          {teacher&&b.live===b.ch&&!roster&&<button onClick={()=>document.getElementById("class-interactions")?.scrollIntoView({block:"center"})}>课堂互动</button>}
          {!teacher&&<StudentInteractions b={b} refresh={()=>void load()}/>}
        </div>}
        {roster&&teacher?<Roster b={b} send={send}/>:teacher?<Teaching b={b} send={send} busy={busy} project={project} setProject={projecting} refresh={()=>void load()}/>:
        b.lesson?<Learning b={b} refresh={()=>void load()} openLab={()=>experiment(true)} block={block}/>:
        <section className={s.box}><h2>第 {b.ch} 章　{b.plans[b.ch-1].title}</h2><p>教师尚未发布这一章。发布后，任务会自动出现在这里。</p></section>}
      </main>
    </div>}
  </div>{!teacher&&<CourseCompanion b={b}/>}</>;
}
