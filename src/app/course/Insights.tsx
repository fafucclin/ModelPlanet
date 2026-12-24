import {useEffect,useRef,useState} from "react";
import {ChartColumn,Download,FolderOpen,Route,X} from "lucide-react";
import UnifiedPortfolio from "@/components/UnifiedPortfolio";
import {course} from "@/components/wheat/lesson";
import {api,message,type Board} from "./api";
import s from "./course.module.css";
import ui from "./evidence.module.css";

type Detail={case:string;experiment:string;source:string;poll:string;choices:string[];question:string;
  options:string[];key:number;feedback:string;first:number[];exit:number[]};
type Row={ch:number;title:string;goal:string;published:boolean;detail?:Detail;votes:number;notes:number;ran:number;paired:number;
  interactions:number;participants:number;quizItems:number;quizCorrect:number;
  submitted:number;correct:number;rules:number;online:number;marked:number;revise:number};
type Snapshot={size:number;generated:number;wheat:number;chapters:Row[];next?:{ch:number;hint:string;goal:string;comparison:string}};
const rate=(a:number,b:number)=>b?(100*a/b).toFixed(1)+"%":"—";
const time=(d:Snapshot)=>new Date(d.generated*1000).toLocaleString("zh-CN",{hour12:false});
function download(content:string,type:string,name:string){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob(["\uFEFF",content],{type:type+";charset=utf-8"}));
  a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}
const table=(d:Snapshot)=>[
  ["章节","状态","投票","记录","实验","对照","提交","答对","正确率","AI","规则","复核","需补证据"],
  ...d.chapters.map(r=>[r.ch+" "+r.title,r.published?"已发布":"未发布",r.votes,r.notes,r.ran,r.paired,r.submitted,
    r.correct,rate(r.correct,r.submitted),r.online,r.rules,r.marked,r.revise])
];
function exportCsv(d:Snapshot){
  const rows=table(d).map((cells,i)=>{
    const r=d.chapters[i-1];
    return [...cells,...(r?[r.participants,r.interactions,r.quizCorrect,r.quizItems,d.size,time(d)]:
      ["互动人数","实名互动人次","测验答对题次","测验总题次","在班人数","统计时间"])];
  });
  download(rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(",")).join("\r\n"),
    "text/csv",course+"-章节统计.csv");
}
function exportHTML(el:HTMLElement){
  const style=`@page{size:A4 landscape;margin:14mm}
    body{color:#153941;font:15px/1.6 "Microsoft YaHei",sans-serif;margin:4vw}
    h2,h3,b{color:#006857}small{display:block}h3{break-after:avoid}table{width:100%;border-collapse:collapse;font-size:13px}
    td,th{padding:6px;border-bottom:1px solid #ccdcd9;text-align:center}
    tr,section{break-inside:avoid}tr>:first-child{text-align:left}th{background:#e1f3ed}
    section>div{display:grid;grid-template-columns:1fr 1fr;gap:26px}progress{width:100%;accent-color:#006857}
    article>div:first-of-type{display:flex;gap:35px}article>div:first-of-type b{font-size:24px}
    @media print{body{margin:0;font-size:12px}td,th{padding:4px}}`;
  download('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>'+course+
    ' · 教学成效证据</title><style>'+style+'</style><body>'+el.outerHTML+'</body></html>',
    "text/html",course+"-教学证据.html");
}
function totals(d:Snapshot){
  const published=d.chapters.filter(r=>r.published);
  const sum=(key:"submitted"|"correct"|"paired"|"ran"|"online"|"marked"|"rules"|"interactions"|"quizCorrect"|"quizItems")=>published.reduce((a,r)=>a+r[key],0);
  return {published,sum};
}
function action(r:Row){
  if(r.revise)return r.revise+" 人经教师复核需补证据，建议安排第二次对照。";
  if(r.quizItems>r.quizCorrect)return "随堂测验共 "+r.quizItems+" 题次，其中 "+(r.quizItems-r.quizCorrect)+" 题次答错。可打开互动记录，查看误选和漏选较多的选项。";
  if(r.submitted>r.correct)return "有 "+(r.submitted-r.correct)+" 人离堂题答错。重讲目标为“"+r.goal+"”";
  if(r.ran>r.paired)return "有 "+(r.ran-r.paired)+" 人运行实验但未做单变量对照，建议示范如何固定一个参数。";
  if(!r.submitted)return "暂未收到离堂题，暂缓判断学习效果。";
  return "已交离堂题均答对。建议用新数据检验迁移能力。";
}

function ChapterEvidence({row:r}:{row:Row}){
  const a=r.detail!;
  function distribution(title:string,labels:string[],counts:number[],total:number,showKey=false){
    return <div><strong>{title}</strong>
      {labels.map((label,i)=><div key={i}>
        <small>{"ABC"[i]}　{label}{showKey&&i===a.key?"（参考答案）":""}　{counts[i]} / {total} 人</small>
        <progress aria-label={label} value={counts[i]} max={total||1}/>
      </div>)}
    </div>;
  }
  return <section className={s.stack}>
    <h3>第 {r.ch} 章 · {a.case}</h3>
    <p>{r.goal}　实验为“{a.experiment}”，数据来自{a.source}。</p>
    <div className={ui.distributions}>
      {distribution("首答投票 · "+a.poll,a.choices,a.first,r.votes)}
      {distribution("离堂题 · "+a.question,a.options,a.exit,r.submitted,true)}
    </div>
    <p>讲评要点　{a.feedback}</p>
    <small>两次提问的内容与参与者可能不同，分别呈现各选项人数，不作前后测增分计算。</small>
  </section>;
}

function Report({data:d}:{data:Snapshot}){
  const {published,sum}=totals(d);
  const focus=published.filter(r=>r.submitted||r.ran||r.interactions).sort((a,b)=>
    (b.submitted-b.correct)-(a.submitted-a.correct)||b.revise-a.revise||(b.ran-b.paired)-(a.ran-a.paired)).slice(0,3);
  return <>
    <h2>《{course}》教学成效证据</h2>
    <small>{time(d)}　·　在班 {d.size} 人　·　已发布 {published.length} / 13 章　·　匿名班级汇总</small>
    <div className={ui.metrics}>
      <div><small>已交 / 应交人次</small><b>{sum("submitted")} / {d.size*published.length}</b></div>
      <div><small>离堂题正确率</small><b>{rate(sum("correct"),sum("submitted"))}</b></div>
      <div><small>对照 / 实验人次</small><b>{sum("paired")} / {sum("ran")}</b></div>
      <div><small>教师复核人次</small><b>{sum("marked")}</b></div>
    </div>
    <div className={ui.tableWrap}><table>
      <thead><tr>{table(d)[0].map(v=><th key={v}>{v}</th>)}</tr></thead>
      <tbody>{table(d).slice(1).map((row,i)=><tr key={i}>{row.map((v,k)=><td key={k}>{v}</td>)}</tr>)}</tbody>
    </table></div>
    {d.chapters.length===1&&<ChapterEvidence row={d.chapters[0]}/>}
    {sum("interactions")>0&&<section>
      <h3>课堂互动</h3>
      <p>实名提交 {sum("interactions")} 人次。{sum("quizItems")>0&&<>随堂测验答对 {sum("quizCorrect")} / {sum("quizItems")} 题次，正确率 {rate(sum("quizCorrect"),sum("quizItems"))}。</>}</p>
      {published.filter(r=>r.interactions).map(r=><p key={r.ch}>第 {r.ch} 章　{r.participants} 人参与，共提交 {r.interactions} 人次
        {r.quizItems>0&&<>　随堂测验答对 {r.quizCorrect} / {r.quizItems} 题次</>}</p>)}
      <small>仅统计已结束的实名作答。每章互动人数按学生去重，互动人次按每轮提交累计。点名和匿名问卷不计入。随堂测验按题计分，和离堂题分别汇总。</small>
    </section>}
    <h3>课堂观察与改进建议</h3>
    {focus.length?focus.map(r=><p key={r.ch}><strong>第 {r.ch} 章　</strong>{action(r)}</p>):
      <p>尚无交互实验或离堂题记录，暂无可分析的学习结果。</p>}
    <h3>人机协同记录</h3>
    <p>按每人每章最近一次评价计，在线 AI 评价 {sum("online")} 人次，本地规则评价 {sum("rules")} 人次。教师复核独立记录。
      {d.chapters.some(r=>r.ch===6)&&<>第 6 章另有 {d.wheat} 人保存过小麦专项实验进度，单独统计。</>}</p>
    <small>每行按当前在班学生去重。记录含非空草稿。实验指运行章节交互实验，对照指至少两组参数只变一项。正确率为答对人数除以提交人数，无提交显示“—”。应交按当前人数乘已发布章数估算。数据包含课后活动，不能单独证明教学干预的因果效果。</small>
  </>;
}

function Profile({data:d,go}:{data:Snapshot;go:(ch:number)=>void}){
  const {published,sum}=totals(d);
  return <>
    <h2>本班章节进度</h2>
    <div className={ui.metrics}>
      <div><small>已交 / 已发布</small><b>{sum("submitted")} / {published.length}</b></div>
      <div><small>离堂题答对</small><b>{sum("correct")} 章</b></div>
      <div><small>单变量对照</small><b>{sum("paired")} 章</b></div>
    </div>
    {d.next?<div className={s.callout}><h3>下一步 · 第 {d.next.ch} 章</h3>
      <p>{d.next.hint}</p><p>{d.next.goal}</p><p>{d.next.comparison}</p><button onClick={()=>go(d.next!.ch)}>前往该章</button></div>:
      <p>{published.length?"已完成当前任务，试着用另一种作物解释实验结论。":"等待教师发布章节。"}</p>}
    <small>按教师反馈、错题、未完成任务与对照记录推荐。每章一次答题仅供自查。</small>
    {published.length>0&&<div className={ui.distributions}>
      {["学习基础与优化","分类与判别","树模型与集成","无监督学习","神经网络与决策"].map((title,i)=>{
        const group=published.filter(r=>r.ch>=[1,3,6,9,11][i]&&r.ch<=[2,5,8,10,13][i]);
        if(!group.length)return null;
        const done=group.filter(r=>r.submitted).length,hit=group.filter(r=>r.correct).length;
        return <div key={title}><strong>{title}</strong>　<small>{done?"离堂题答对 "+hit+" / "+done+" 题":"暂无离堂题"}</small>
          <progress aria-label={title} value={hit} max={done||1}/></div>;
      })}
    </div>}
    {published.map(r=><div className={s.line} key={r.ch}>
      <div><strong>{r.ch}　{r.title}</strong><p>{r.goal}</p>
        <small>{r.submitted?r.correct?"离堂题答对":"待复习":"未提交"}　·　{r.paired?"已对照":r.ran?"已运行":"未实验"}
          {r.marked?"　·　有教师反馈":""}{r.ch===6&&!!d.wheat?"　·　小麦进度已保存":""}</small>
        {!!r.interactions&&<p><small>实名互动 {r.interactions} 轮{r.quizItems>0&&"　随堂测验答对 "+r.quizCorrect+" / "+r.quizItems+" 题"}</small></p>}
      </div><button onClick={()=>go(r.ch)}>进入第 {r.ch} 章</button>
    </div>)}
  </>;
}
function Chapters({room,go}:{room:number;go:(ch:number)=>void}){
  const [data,set]=useState<Snapshot>(),[error,fail]=useState("");
  useEffect(()=>{
    let active=true;
    api<Snapshot>("profile?room="+room).then(d=>{if(active)set(d);}).catch(e=>{if(active)fail(message(e));});
    return ()=>{active=false;};
  },[room]);
  if(error)return <p role="alert">{error}</p>;
  if(!data)return <p role="status">正在读取本班进度…</p>;
  return <div className={s.app+" "+s.stack+" "+s.chapters}><Profile data={data} go={go}/></div>;
}

export function Insights({b,openChapter}:{b:Board;openChapter:(ch:number)=>void}){
  const [view,choose]=useState<"profile"|"events"|null>(null);
  if(b.user.role==="teacher")return <TeacherReport b={b}/>;
  return <>
    <button onClick={()=>choose("profile")}><Route/>知识画像</button>
    <button onClick={()=>choose("events")}><FolderOpen/>学习档案</button>
    {view&&<UnifiedPortfolio initialTab={view} onClose={()=>choose(null)}
      chapterView={b.room?<Chapters room={b.room} go={ch=>{choose(null);openChapter(ch);}}/>:undefined}/>}
  </>;
}

function TeacherReport({b}:{b:Board}){
  const [data,set]=useState<Snapshot>(),[error,fail]=useState("");
  const [chapter,choose]=useState(0);
  const scoped=chapter&&data?{...data,chapters:data.chapters.filter(r=>r.ch===chapter)}:data;
  const dialog=useRef<HTMLDialogElement>(null),article=useRef<HTMLElement>(null);
  async function show(){
    set(undefined);fail("");dialog.current?.showModal();
    try{set(await api<Snapshot>("report?room="+b.room));}
    catch(e){fail(message(e));}
  }
  return <>
    <button onClick={show}><ChartColumn/>成果分析</button>
    <dialog ref={dialog} className={ui.dialog} aria-label="班级成果分析">
      <div className={s.spread}>
        <strong>班级成果分析</strong>
        <div className={s.row}>
          {data&&scoped&&<>
            <select aria-label="报告范围" value={chapter} onChange={e=>choose(Number(e.target.value))}>
              <option value={0}>全部章节</option>
              {data.chapters.map(r=><option key={r.ch} value={r.ch}>第 {r.ch} 章　{r.title}</option>)}
            </select>
            <button onClick={()=>exportCsv(scoped)}>导出 CSV</button>
            <button className={s.primary} onClick={()=>exportHTML(article.current!)}><Download/>导出竞赛报告</button>
          </>}
          <button aria-label="关闭窗口" onClick={()=>dialog.current?.close()}><X/></button>
        </div>
      </div>
      <article ref={article} className={s.stack}>
        {error?<div role="alert">{error}</div>:!scoped?"读取记录中…":<Report data={scoped}/>}
      </article>
      <small>报告为可离线打印的 HTML，浏览器打印可另存 PDF。导出前请确认样本量适合公开展示。</small>
    </dialog>
  </>;
}
