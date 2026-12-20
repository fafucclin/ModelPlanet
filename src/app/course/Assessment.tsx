import {useState,useEffect} from "react";
import {api,type Board,message} from "./api";
import {type Trial,summary} from "./Experiment";
import s from "./course.module.css";
import ui from "./evidence.module.css";

type Review={
  rating:string|null;comment:string|null;mode:"online"|"rules"|null;
  content:string;model:string;seen:number;notice:string;evaluated:number;marked:number;
};
type Response={
  review:Review|null;history:Trial[];paired:boolean;configured:boolean;controls:Parameters<typeof summary>[1];
};
export function Assessment({b,uid,version,submitted=true}:{b:Board;uid:number;version:number;submitted?:boolean}){
  const teacher=b.user.role==="teacher";
  const [data,set]=useState<Response>(),[error,fail]=useState(""),[busy,wait]=useState(false);
  const [retry,reload]=useState(0);
  useEffect(()=>{
    let active=true;
    api<Response>("review?room="+b.room+"&ch="+b.ch+"&uid="+uid).then(d=>{
      if(active){set(d);fail("");}
    }).catch(e=>{if(active)fail(message(e));});
    return ()=>{active=false;};
  },[b.room,b.ch,uid,retry,version]);
  async function save(fields:object){
    if(busy)return;
    wait(true);fail("");
    try{set(await api<Response>(teacher?"mark":"evaluate",{room:b.room,ch:b.ch,uid,...fields}));}
    catch(e){fail(message(e));}
    finally{wait(false);}
  }
  const r=data?.review;
  const stale=r?.mode&&r.seen!==data?.history.length;
  return <div className={s.stack}>
    <div className={s.spread}><h3>学习评价</h3><button disabled={busy} onClick={()=>reload(retry+1)}>刷新评价</button></div>
    {error&&<div role="alert">{error}</div>}
    {data&&<>
      <small>{data.history.length} 组参数　·　{data.paired?"已有单变量对照":"暂无单变量对照"}　·　依据本章交互实验与离堂题</small>
      {teacher&&data.history.length>0&&<details className={ui.history}><summary>查看实验参数与结果</summary>
        {data.history.map(t=><p key={t.i+"-"+t.j}>{summary(t,data.controls)}</p>)}</details>}
      {r?.mode&&<div className={s.callout}>
        <strong>{r.mode==="online"?"AI 评价 · "+r.model:"本地规则评价"}</strong>　<small>{new Date(r.evaluated*1000).toLocaleString()}</small>
        <p>{r.content}</p>{r.notice&&<small>{r.notice}</small>}
        {stale&&<p>评价后新增了实验参数，建议重新评价。</p>}
      </div>}
      {!teacher&&<>
        <div className={s.row}>
          {(!r?.mode||stale)&&<button className={s.primary} disabled={busy} onClick={()=>save({online:false})}>生成规则评价</button>}
          {(!r?.mode||r.mode==="rules"||stale)&&<button disabled={busy||!!b.ai_notice} onClick={()=>save({online:true})}>请求 AI 评价</button>}
        </div>
        {b.ai_notice?<div role="status" className={s.aiHint}>
          <strong>{b.ai_notice}</strong>。可先使用本地规则评价。如需在线评价，请联系任课教师。
        </div>:<small>点击请求后仅向 DeepSeek 发送本章题目、选项作答和实验摘要，不发送姓名、账号或笔记。评价供复习参考，由教师复核。</small>}
      </>}
      {r?.rating&&<div><strong>教师反馈 · {r.rating}</strong>　<small>{new Date(r.marked*1000).toLocaleString()}</small><p>{r.comment}</p></div>}
      {teacher&&submitted&&<form key={r?.marked} className={s.stack} onSubmit={e=>{
        e.preventDefault();const form=new FormData(e.currentTarget);
        void save({rating:form.get("rating"),comment:form.get("comment")});
      }}>
        <label>教师复核　<select name="rating" defaultValue={r?.rating||"基本达成"}>
          {["需补证据","基本达成","充分达成"].map(v=><option key={v}>{v}</option>)}
        </select></label>
        <label>评语<textarea name="comment" required maxLength={500} defaultValue={r?.comment||""} placeholder="对照条件、结果解释、适用范围，哪一项还可改进？"/></label>
        <button disabled={busy} className={s.primary}>保存教师反馈</button>
      </form>}
    </>}
    {busy&&<small role="status">处理中，请稍候…</small>}
  </div>;
}
