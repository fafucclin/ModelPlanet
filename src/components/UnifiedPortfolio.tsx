"use client";

import {useEffect,useRef,useState,type ReactNode} from "react";
import {createPortal} from "react-dom";
import {ArrowRight,BookOpen,ChevronLeft,ChevronRight,FolderOpen,GraduationCap,MessagesSquare,RefreshCw,X} from "lucide-react";
import {api,message} from "@/app/course/api";
import s from "./UnifiedPortfolio.module.css";

const sources=["教材","实训","工坊","课堂","互动","专项","评价"] as const;
type Source=typeof sources[number];
type View="profile"|"events"|"chapters";
type Domain={
  title:string;lessons:number;lessonTotal:number;experiments:number;mechanisms:number;
  submitted:number;published:number;correct:number;paired:number;hint:string;href:string;
  interactions:number;draws:number;quizItems:number;quizCorrect:number;
};
type Portfolio={
  scope:"self"|"teacher";
  totals:Omit<Domain,"title"|"hint"|"href">&{
    mechanismTotal:number;feedback:number;wheat:number;trials:number;
  };
  domains:Domain[];
  next:{title:string;hint:string;href:string;roomLabel?:string;ch:number|null;lesson:string|null};
  timeline:{at:number;source:Source;title:string;detail:string;href:string;roomLabel?:string;activity?:string}[];
  timelineTotal:number;
  timelineCounts:Record<Source,number>;
};
type Props={
  onClose:()=>void;
  initialTab?:"profile"|"events";
  member?:{uid:number;room:number;name:string};
  chapterView?:ReactNode;
};
const pageSize=20;
const time=new Intl.DateTimeFormat("zh-CN",{dateStyle:"medium",timeStyle:"short",hour12:false});

function Destination({href,close,children}:{href:string;close:()=>void;children:ReactNode}){
  if(!href.startsWith("/#")&&!href.startsWith("/course?"))return null;
  return <a className={s.link} href={href} onClick={e=>{
    if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey)close();
  }}>{children}<ArrowRight size={17} aria-hidden/></a>;
}

function Portrait({data,close,rounds}:{data:Portfolio;close:()=>void;rounds:()=>void}){
  const {totals:t,next:n,domains}=data;
  return <>
    <section className={s.next}>
      <div>
        <small>建议下一步{n.roomLabel&&" · "+n.roomLabel}</small>
        <h3>{n.title}</h3>
        <p>{n.hint}</p>
      </div>
      {data.scope==="self"&&<div className={s.destinations}>
        <Destination href={n.href} close={close}>{n.ch?"进入课堂":"继续学习"}</Destination>
        {n.ch&&n.lesson&&<Destination href={"/#classroom/learning/"+n.lesson} close={close}>复习相关课题</Destination>}
      </div>}
    </section>
    <div className={s.overview}>
      <section>
        <h3><BookOpen size={19} aria-hidden/>自主学习</h3>
        <dl>
          <div><dt>小检查通过</dt><dd>{t.lessons} / {t.lessonTotal} 课</dd></div>
          <div><dt>工坊完成</dt><dd>{t.mechanisms} / {t.mechanismTotal} 站</dd></div>
          <div><dt>模型实训</dt><dd>{t.experiments} 次</dd></div>
        </dl>
      </section>
      <section>
        <h3><GraduationCap size={21} aria-hidden/>班级学习</h3>
        <dl>
          <div><dt>任务提交</dt><dd>{t.submitted} / {t.published}</dd></div>
          <div><dt>实验参数</dt><dd>{t.trials} 组</dd></div>
          <div><dt>教师反馈</dt><dd>{t.feedback} 次</dd></div>
        </dl>
      </section>
    </div>
    {(t.interactions>0||t.draws>0)&&<section className={s.rounds}>
      <h3><MessagesSquare size={20} aria-hidden/>课堂互动</h3>
      <p>实名提交 <strong>{t.interactions}</strong> 轮
        {t.quizItems>0&&<>　随堂测验答对 <strong>{t.quizCorrect} / {t.quizItems}</strong> 题</>}
        {t.draws>0&&<>　被点名 <strong>{t.draws}</strong> 次</>}
      </p>
      <button onClick={rounds}>查看互动记录<ArrowRight size={17} aria-hidden/></button>
      <small>只计已结束的实名互动。点名单独统计，只有随堂测验计对错。</small>
    </section>}
    <h3>按知识领域查看</h3>
    <p className={s.caption}>同一课小检查通过多次只计一课。课堂任务按班级和章节分别统计，离堂题只供自查。</p>
    <div className={s.domainHeader} aria-hidden="true">
      <span>知识领域</span><span>自主学习</span><span>课堂任务与互动</span><span>练习建议</span>
    </div>
    {domains.map(d=><section className={s.domain} key={d.title}>
      <h4>{d.title}</h4>
      <div>
        <span>{d.lessonTotal?"小检查 "+d.lessons+" / "+d.lessonTotal+" 课":"无对应小检查"}</span>
        <small>实训 {d.experiments} 次 · 工坊 {d.mechanisms} 站</small>
      </div>
      <div>
        <span>{d.published?"提交 "+d.submitted+" / "+d.published:"暂无课堂任务"}</span>
        {d.published>0&&<small>离堂题答对 {d.correct} 题 · 对照 {d.paired} 次</small>}
        {d.interactions>0&&<small>提交互动 {d.interactions} 轮</small>}
        {d.quizItems>0&&<small>随堂测验答对 {d.quizCorrect} / {d.quizItems} 题</small>}
      </div>
      <div>
        <p>{d.hint}</p>
        {data.scope==="self"&&<Destination href={d.href} close={close}>前往{d.title}</Destination>}
      </div>
    </section>)}
    {t.wheat>0&&<p className={s.caption}>已在 {t.wheat} 个班级保存小麦专项实验进度，可在学习记录中查看。</p>}
  </>;
}

function Events({data,source,change,offset,page,close}:{
  data:Portfolio;source:Source|"";change:(s:Source|"")=>void;offset:number;page:(n:number)=>void;close:()=>void;
}){
  const {timeline:rows,timelineCounts:counts,timelineTotal:total}=data;
  return <>
    <div className={s.filters} role="group" aria-label="按学习场景筛选">
      <button aria-pressed={!source} onClick={()=>change("")}>全部</button>
      {sources.filter(v=>data.scope==="self"||["课堂","互动","专项","评价"].includes(v)).map(v=>
        <button key={v} aria-pressed={source===v} onClick={()=>change(v)}>{v} {counts[v]}</button>)}
    </div>
    {source==="互动"&&<p className={s.caption}>实名互动结束后出现在这里。匿名问卷不会写入个人档案。</p>}
    {!rows.length?<p role="status" className={s.empty}>暂无{source}记录。</p>:<>
      <p className={s.caption} role="status">最近更新在前，显示第 {offset+1}–{offset+rows.length} 条，共 {total} 条</p>
      <ol className={s.events}>
        {rows.map((r,i)=><li key={offset+i}>
          <div>
            <b>{r.source}</b>
            {r.at?<time dateTime={new Date(r.at*1000).toISOString()}>{time.format(r.at*1000)}</time>:<small>无日期</small>}
          </div>
          <div><h4>{r.title}{r.activity&&" · "+r.activity}</h4><p>{r.detail}</p>{r.roomLabel&&<small>{r.roomLabel}</small>}</div>
          {data.scope==="self"&&<Destination href={r.href} close={close}>查看</Destination>}
        </li>)}
      </ol>
    </>}
    {(total>pageSize||offset>0)&&<div className={s.pages}>
      <button disabled={!offset} onClick={()=>page(Math.max(0,offset-pageSize))}><ChevronLeft size={17} aria-hidden/>上一页</button>
      <button disabled={offset+pageSize>=total} onClick={()=>page(offset+pageSize)}>下一页<ChevronRight size={17} aria-hidden/></button>
    </div>}
  </>;
}

/** One modal for the personal and course spaces. A teacher's view is scoped on the server. */
export default function UnifiedPortfolio({onClose,member,initialTab="profile",chapterView}:Props){
  const dialog=useRef<HTMLDialogElement>(null),body=useRef<HTMLDivElement>(null);
  const [view,choose]=useState<View>(initialTab);
  const [source,filter]=useState<Source|"">(""),[offset,page]=useState(0);
  const [data,set]=useState<Portfolio>(),[error,fail]=useState(""),[revision,reload]=useState(0);
  const query=new URLSearchParams({offset:String(offset),limit:String(pageSize)});
  if(member){query.set("room",String(member.room));query.set("uid",String(member.uid));}
  if(source)query.set("source",source);
  const path="portfolio?"+query.toString();

  useEffect(()=>{
    const el=dialog.current!;
    const old=document.body.style.overflow;
    document.body.style.overflow="hidden";
    el.showModal();
    return ()=>{el.close();document.body.style.overflow=old;};
  },[]);
  useEffect(()=>{
    body.current?.scrollTo(0,0);
  },[view,path,revision]);
  useEffect(()=>{
    let active=true;
    set(undefined);fail("");
    api<Portfolio>(path).then(p=>{if(active)set(p);}).catch(e=>{if(active)fail(message(e));});
    return ()=>{active=false;};
  },[path,revision]);

  if(typeof document==="undefined")return null;
  return createPortal(<dialog aria-labelledby="portfolio-title" ref={dialog} className={s.dialog}
    onCancel={e=>{e.preventDefault();onClose();}}>
    <header className={s.header}>
      <h2 id="portfolio-title"><FolderOpen size={23} aria-hidden/>{member?member.name+"的学习档案":"统一学习档案"}</h2>
      <button aria-label="刷新档案" onClick={()=>reload(v=>v+1)}><RefreshCw size={18}/></button>
      <button aria-label="关闭窗口" onClick={onClose}><X size={22}/></button>
    </header>
    <div className={s.tabs} role="group" aria-label="档案内容">
      <button aria-pressed={view==="profile"} onClick={()=>choose("profile")}>{member?"知识画像":"我的知识画像"}</button>
      <button aria-pressed={view==="events"} onClick={()=>choose("events")}>{member?"本班记录":"学习记录"}</button>
      {chapterView&&<button aria-pressed={view==="chapters"} onClick={()=>choose("chapters")}>本班章节</button>}
    </div>
    <div className={s.body} ref={body} tabIndex={0} aria-label="档案详情">
      {member&&<p className={s.privacy}>只展示本班记录和自主学习统计。其他班级记录、个人学习详情与对话内容不在此展示。</p>}
      {view==="chapters"?<div key={revision}>{chapterView}</div>:error?
        <p role="alert">{error}<button onClick={()=>reload(v=>v+1)}>重试</button></p>:
        !data?<p role="status">正在读取学习档案…</p>:
        view==="profile"?<Portrait data={data} close={onClose} rounds={()=>{page(0);filter("互动");choose("events");}}/>:
        <Events data={data} source={source} offset={offset} page={page} close={onClose}
          change={v=>{page(0);filter(v);}}/>}
    </div>
  </dialog>,document.body);
}
