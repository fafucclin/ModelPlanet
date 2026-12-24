import {useState} from "react";
import {Trash2} from "lucide-react";
import {forms,labels,letter,type Template,type Summary,type Activity,type AIResult} from "./interaction";
import s from "./course.module.css";
import ui from "./teacherInteractions.module.css";

const date=(n:number)=>new Date(n*1000).toLocaleString("zh-CN",{hour12:false});
const rate=(count:number,n:number)=>n?(100*count/n).toFixed(1)+"%":"—";
export const identity=(a:Summary)=>`#${a.id}　${a.title}　${a.closed?"已结束":"进行中"}`;

export function Bank({items,choose,remove}:{items:Template[];choose:(item:Template)=>void;remove:(item:Template)=>void}){
  const [term,search]=useState("");
  const [kind,filter]=useState("");
  const shown=items.filter(a=>(!kind||a.kind===kind)&&[a.title,...a.questions.map(q=>q.prompt)]
    .some(v=>v.toLowerCase().includes(term.trim().toLowerCase())));
  if(!items.length)return <p>还没有收藏的互动。编好题目后点击“存入题库”，可在其他班级和章节调用。</p>;
  return <div className={ui.stack}>
    <div className={s.row}>
      <input type="search" aria-label="搜索题库" className={s.grow} placeholder="按标题或题干搜索" value={term} onChange={e=>search(e.target.value)}/>
      <select aria-label="筛选活动类型" value={kind} onChange={e=>filter(e.target.value)}>
        <option value="">全部类型</option>
        {Object.entries(labels).map(([k,name])=><option key={k} value={k}>{name}</option>)}
      </select>
    </div>
    <small>跨章节和班级共用。调用后可修改并预览，发布时单独记录本轮作答。</small>
    {!shown.length&&<p>未找到匹配的互动。</p>}
    {shown.map(a=><div key={a.id} className={ui.listRow}>
      <div>
        <small>第 {a.ch} 章　{a.anonymous?"匿名问卷":labels[a.kind]}　{a.questions.length>0&&a.questions.length+" 题"}</small>
        <h3>{a.title}</h3>
        {a.questions.length>0&&<p className={ui.excerpt}>{a.questions[0].prompt}</p>}
      </div>
      <div className={s.row}>
        <button onClick={()=>choose(a)}>调用</button>
        <button aria-label={"从题库删除 "+a.title} onClick={()=>remove(a)}><Trash2/></button>
      </div>
    </div>)}
  </div>;
}

export function History({items,open}:{items:Summary[];open:(item:Summary)=>void}){
  if(!items.length)return <p>本章还没有互动记录。开始授课后，可在任何环节发起互动。</p>;
  return <div className={ui.stack}>
    {items.map(a=><div key={a.id} className={ui.listRow}>
      <div>
        <small>{a.anonymous?"匿名问卷":labels[a.kind]}　{date(a.created)}</small>
        <h3>{identity(a)}</h3>
        {a.kind!=="draw"&&<p>收到 {a.submitted} 份作答</p>}
      </div>
      <button onClick={()=>open(a)}>查看统计</button>
    </div>)}
  </div>;
}

export function Results({activity:a}:{activity:Activity}){
  return <div className={ui.stack}>
    <div>
      <small>{a.anonymous?"匿名问卷":labels[a.kind]}　发起于 {date(a.created)}{a.closed&&"　结束于 "+date(a.closed)}</small>
      <h2>{identity(a)}</h2>
    </div>
    {a.kind==="draw"?<p>请 <b>{a.picked?.name}</b> 口头回答</p>:<b>已收到 {a.submitted} 份作答</b>}
    {a.sealed?<p className={s.callout}>{a.closed?"回收不足 3 份，匿名结果不公开。":"为保护匿名，结束互动且回收至少 3 份后才会显示结果。"}</p>:
      a.questions.map((q,i)=>{
        const stat=a.stats[i];
        if(!stat)return null;
        const terms=Object.entries(stat.signals||{});
        return <section key={i} className={ui.item}>
          <div className={s.spread}>
            <small>第 {i+1} 题　{forms[q.type]}</small>
            {stat.right!==null&&<strong className={s.kicker}>答对 {stat.right} / {a.submitted}　正确率 {rate(stat.right,a.submitted)}</strong>}
          </div>
          <h3>{q.prompt}</h3>
          {q.type==="text"&&<>
            <p>{stat.textCount} 份文字回答</p>
            {terms.length>0&&<small>提及人数　{terms.map(([word,n])=>word+" "+n+" 人").join("　")}</small>}
          </>}
          {q.options.map((option,k)=><div key={k}>
            <div className={s.spread}>
              <span>{letter(k)}　{option}{q.correct.includes(k)&&<b className={s.kicker}>　✓ 正确选项</b>}</span>
              <b>{stat.counts[k]} 人　{rate(stat.counts[k],a.submitted)}</b>
            </div>
            <progress aria-label={"第 "+(i+1)+" 题选项 "+letter(k)} value={stat.counts[k]} max={a.submitted||1}/>
          </div>)}
          {q.type==="multiple"&&<small>每项按选择该项的人数占提交人数的比例计算，合计可能超过 100%。</small>}
          {q.explanation&&<p><b>{a.kind==="ask"?"评价要点":"答案解析"}　</b>{q.explanation}</p>}
        </section>;
      })}
    {!a.sealed&&a.entries.length>0&&<details className={ui.answers} open={a.kind==="ask"}>
      <summary>{a.anonymous?"匿名答卷 · 随机排列":"学生作答明细"}（{a.entries.length}）</summary>
      {a.entries.map((r,i)=><div key={i} className={ui.item}>
        <div className={s.spread}><b>{a.anonymous?"答卷 "+(i+1):r.name}</b>{r.total!==null&&<span>答对 {r.correct} / {r.total}</span>}</div>
        {r.answers.map((answer,k)=><p key={k}>{k+1}. {typeof answer==="string"?answer:answer.map(letter).join("、")}</p>)}
      </div>)}
    </details>}
  </div>;
}

export function AIOutput({result:r}:{result:AIResult}){
  const tail="\n追问　"+r.followup;
  const hasQuestion=r.followup&&r.content.endsWith(tail);
  const usage=r.usage as {total_tokens?:number;prompt_tokens?:number;completion_tokens?:number}|undefined;
  const total=usage?.total_tokens??((usage?.prompt_tokens||0)+(usage?.completion_tokens||0));
  return <div role="status" className={ui.output}>
    <strong>{r.mode==="deepseek"?"小模 · "+r.model:"本地规则"}</strong>
    {total>0&&<small>　用量 {total} tokens</small>}
    {r.notice&&<p><small>{r.notice}</small></p>}
    <p>{hasQuestion?r.content.slice(0,-tail.length):r.content}</p>
    {hasQuestion&&<p className={ui.followup}><strong>课堂追问　</strong>{r.followup}</p>}
  </div>;
}
