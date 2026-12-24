import {useEffect,useRef,useState} from "react";
import {
  ChartNoAxesCombined,ClipboardList,Dices,History as HistoryIcon,LibraryBig,ListChecks,
  MessageCircleQuestionMark,MessageSquareHeart,Sparkles,Vote,X
} from "lucide-react";
import {message,type Board} from "./api";
import {
  forms,interactions,labels,type Kind,type Draft,type Activity,type Template,type Summary,type AIResult,type Form
} from "./interaction";
import {blank,clean,validate,QuestionEditor,QuestionPaper} from "./TeacherQuestionEditor";
import {AIOutput,Bank,History,Results,identity} from "./TeacherInteractionResults";
import s from "./course.module.css";
import ui from "./teacherInteractions.module.css";

const launchers={ask:MessageCircleQuestionMark,poll:Vote,survey:ClipboardList,quiz:ListChecks,draw:Dices,feedback:MessageSquareHeart};
const headings={
  compose:"编辑互动",preview:"学生视角预览",bank:"互动题库",history:"互动记录",
  report:"互动统计",generate:"小模智能出题",analyze:"小模智能分析"
};
type View=keyof typeof headings;
const measurable=(a:Summary)=>a.kind!=="draw"&&(!a.anonymous||(a.closed!==null&&a.submitted>=3));

export function TeacherInteractions({b,project,refresh}:{b:Board;project:boolean;refresh:()=>void}){
  const live=b.ch===b.live,active=live?b.interaction:null;
  const dialog=useRef<HTMLDialogElement>(null),sequence=useRef(0);
  const [view,setView]=useState<View|null>(null);
  const [pending,wait]=useState(""),[error,fail]=useState(""),[notice,tell]=useState("");
  const [draft,edit]=useState<Draft>(()=>blank("ask",b.ch));
  const [unsaved,mark]=useState(false),[template,setTemplate]=useState<number>();
  const [bank,store]=useState<Template[]>([]),[history,list]=useState<Summary[]>([]);
  const [result,inspect]=useState<Activity>();
  const [prompt,ask]=useState(""),[form,selectForm]=useState<Form>("single");
  const [fromRound,setFromRound]=useState<number>();
  const [offline,setOffline]=useState(false),[generated,source]=useState<AIResult>();
  const [target,pick]=useState(0),[analysis,showAnalysis]=useState<AIResult>();
  const [analyzedCount,setAnalyzedCount]=useState(0);
  const busy=!!pending,local=offline||!!b.ai_notice;
  const writing=busy&&(view==="compose"||view==="preview"||view==="report"||view==="bank");
  const report=result&&!result.closed&&active?.id===result.id?active:result;
  const records=active?[active,...history.filter(a=>a.id!==active.id)]:history;
  const scoped=view==="generate"?fromRound:target;
  const editing=view==="compose"||view==="preview";
  const title=view==="compose"?labels[draft.kind]:view&&headings[view];
  const disabled=!live?"开始本章授课后才能发布。":active?"请先结束进行中的互动。":
    draft.kind==="draw"&&!b.members.length?"学生加入本班后即可点名。":"";

  useEffect(()=>{
    const d=dialog.current;
    if(!d||project||!view)return;
    if(!d.open)d.showModal();
    d.scrollTop=0;
  },[view,project]);
  function open(next:View|null){
    if(!next)dialog.current?.close();
    setView(next);fail("");tell("");
  }
  function dismiss(){
    if(writing)return;
    // A teacher may return to class while the model is working. Ignore its late result.
    sequence.current++;wait("");open(null);
  }
  async function run<T>(status:string,request:Promise<T>,done:(data:T)=>void){
    const seq=++sequence.current;
    wait(status);fail("");tell("");
    try{
      const data=await request;
      if(seq===sequence.current)done(data);
    }catch(e){
      if(seq===sequence.current){fail(message(e));refresh();}
    }finally{if(seq===sequence.current)wait("");}
  }
  function compose(item:Draft,id?:number,ai?:AIResult){
    if(unsaved&&!confirm("有一份尚未保存的互动草稿。确定替换吗？"))return;
    edit(clean(item));mark(!!ai);setTemplate(id);source(ai);open("compose");
  }
  function checked(action:(d:Draft)=>void){
    const ready=clean(draft),warning=validate(ready);
    if(warning){tell("");fail(warning);return;}
    edit(ready);action(ready);
  }
  function save(asCopy=false){
    checked(d=>void run("正在保存…",interactions.save(b,d,asCopy?undefined:template),item=>{
      mark(false);setTemplate(item.id);tell("已存入互动题库，可在不同班级和章节调用。");
    }));
  }
  function publish(){
    checked(d=>void run("正在发布…",interactions.publish(b,d),()=>{
      mark(false);open(null);refresh();
    }));
  }
  function finish(a:Activity){
    if(!confirm(a.kind==="draw"?"结束本次点名？":"结束后学生不能再提交本轮作答。确定结束互动？"))return;
    void run("正在结束互动…",interactions.close(b,a.id),closed=>{
      inspect(closed);refresh();
      if(!project)open("report");
    });
  }
  function showBank(){
    open("bank");store([]);
    void run("正在读取题库…",interactions.bank(b),store);
  }
  function remove(item:Template){
    if(!confirm("从题库删除“"+item.title+"”？已发布的互动记录会保留。"))return;
    void run("正在删除…",interactions.remove(b,item.id),()=>{
      store(bank.filter(a=>a.id!==item.id));
      if(template===item.id)setTemplate(undefined);
    });
  }
  function details(item:Summary){
    if(active&&item.id===active.id){inspect(active);open("report");return;}
    void run("正在读取统计…",interactions.detail(b,item.id),data=>{inspect(data);open("report");});
  }
  function loadHistory(analyze=false,chosen?:Summary){
    open(analyze?"analyze":"history");list([]);showAnalysis(undefined);
    const selected=chosen??(active&&measurable(active)?active:null);
    pick(selected?.id||0);
    void run("正在读取互动记录…",interactions.history(b),items=>{
      list(items);
      if(!selected)pick(items.find(measurable)?.id||0);
    });
  }
  function prepareQuestion(followup?:string){
    setFromRound(followup?target||undefined:undefined);
    selectForm(followup?"text":"single");
    ask(followup?"围绕这个问题设计一道简短追问："+followup:"");
    open("generate");
  }
  function useQuestion(prompt:string){
    const next=blank("ask",b.ch);
    next.title="课堂追问";
    next.questions[0].prompt=prompt;
    compose(next);
  }
  function generate(){
    void run("小模正在准备题目…",interactions.generate(b,prompt,form,local,fromRound),r=>compose(r.draft,undefined,r));
  }
  function analyze(){
    setAnalyzedCount(active?.id===target?active.submitted:0);
    showAnalysis(undefined);
    void run("小模正在分析学情…",interactions.analyze(b,target||undefined,local),showAnalysis);
  }

  if(project)return active?<section className={s.box}>
    <div className={s.spread}>
      <strong className={s.kicker}>{labels[active.kind]}　进行中</strong>
      {active.picked?<h2>请 {active.picked.name} 回答</h2>:<strong>已提交 {active.submitted} 份</strong>}
      <button disabled={busy} onClick={()=>finish(active)}>结束互动</button>
    </div>
    <QuestionPaper draft={active}/>
    {error&&<p role="alert">{error}</p>}
  </section>:null;

  return <section id="class-interactions" className={ui.tools} aria-label="课堂互动工具栏">
    <div className={ui.header}>
      <h3>课堂互动</h3>
      <small>{active?.picked?"请点到的同学口头回答":active?"正在收集本轮作答":live?"在任意环节发起，不改变教学进度":"备课时可出题并存入题库"}</small>
      <span className={s.grow}/>
      {unsaved&&<button className={ui.compact} onClick={()=>open("compose")}>继续编辑草稿</button>}
      <button className={ui.compact} onClick={()=>loadHistory()}><HistoryIcon/>互动记录</button>
    </div>
    <div className={ui.shortcuts}>
      {(Object.keys(launchers) as Kind[]).map(kind=>{
        const Icon=launchers[kind];
        return <button key={kind} onClick={()=>compose(blank(kind,b.ch))}><Icon/>{labels[kind]}</button>;
      })}
      <button onClick={showBank}><LibraryBig/>互动题库</button>
      <button className={ui.agent} onClick={()=>prepareQuestion()}><Sparkles/>小模智能出题</button>
      <button className={ui.agent} onClick={()=>loadHistory(true)}><ChartNoAxesCombined/>小模智能分析</button>
    </div>
    {active&&<div className={ui.current}>
      <div>
        <b>{active.title}</b>
        {active.questions.length>0&&<p className={ui.excerpt}>{active.questions[0].prompt}</p>}
        <p aria-live="polite">{active.picked?"请 "+active.picked.name+" 回答":"已提交 "+active.submitted+" 份"}</p>
      </div>
      <div className={s.row}>
        <button disabled={busy} onClick={()=>details(active)}>查看统计</button>
        <button disabled={busy} onClick={()=>finish(active)}>结束互动</button>
      </div>
    </div>}
    {!view&&error&&<div role="alert">{error}</div>}
    {view&&<dialog className={ui.dialog} ref={dialog} aria-labelledby="interaction-title"
      onCancel={e=>{e.preventDefault();dismiss();}}>
      <div className={ui.top}>
        <div>
          <small>第 {b.ch} 章　{b.lesson?.title}</small>
          <h2 id="interaction-title">{title}</h2>
        </div>
        <button aria-label="关闭互动窗口" disabled={writing} onClick={dismiss}><X/></button>
      </div>
      <fieldset disabled={busy} className={ui.body}>
        {view==="compose"&&<>
          {generated&&<AIOutput result={generated}/>}
          <QuestionEditor draft={draft} change={d=>{edit(d);mark(true);fail("");tell("");}}/>
        </>}
        {view==="preview"&&<QuestionPaper draft={draft}/>}
        {view==="bank"&&!busy&&<Bank items={bank} choose={a=>compose(a,a.id)} remove={remove}/>}
        {view==="history"&&!busy&&<History items={records} open={details}/>}
        {view==="report"&&report&&<Results activity={report}/>}
        {view==="generate"&&<>
          <label>出题类型　<select value={form} onChange={e=>selectForm(e.target.value as Form)}>
            {Object.entries(forms).map(([v,label])=><option key={v} value={v}>{label}</option>)}
          </select></label>
          <label>出题要求
            <textarea rows={4} maxLength={500} value={prompt} onChange={e=>ask(e.target.value)}
              placeholder={fromRound?"例如，围绕本轮最容易混淆的选项追问一句。":"例如，结合刚才的实验，出一道判断题，检查学生能否区分训练表现与泛化能力。"}/>
          </label>
          <p>{fromRound?"仅参考所选轮次的题目与作答汇总。":"小模结合本章目标、探究任务、实验与近期互动统计准备一道题。"}
            {form==="text"&&"追问只问一个问题，最多 36 字。"}你可以修改草稿，确认后再发布。</p>
        </>}
        {view==="analyze"&&<>
          <label>分析范围
            <select className={ui.range} value={target} onChange={e=>{pick(Number(e.target.value));showAnalysis(undefined);}}>
              <option value={0}>本章整体学情</option>
              {records.filter(measurable).map(a=><option value={a.id} key={a.id}>{identity(a)}</option>)}
            </select>
          </label>
          <small>{target?"仅分析本轮题目与作答，不合并章节首答、实验、离堂题或其他互动。":
            "本章分析结合首答、实验、离堂题与最近三轮可分析的互动。点名和尚未公开结果的匿名问卷不参与分析。"}</small>
          {analysis&&<AIOutput result={analysis}/>}
          {analysis&&active?.id===target&&active.submitted!==analyzedCount&&<p className={s.aiHint}>本轮提交数已变化，请重新分析。</p>}
        </>}
        {(view==="generate"||view==="analyze")&&<div className={ui.privacy}>
          {b.ai_notice?<p>{(view==="generate"||!analysis)&&<><b>{b.ai_notice}</b>。本次使用本地规则。</>}<a href="/#settings" target="_blank" rel="noopener noreferrer">配置 DeepSeek</a></p>:
            <label className={ui.tick}><input type="checkbox" checked={offline} onChange={e=>setOffline(e.target.checked)}/>仅使用本地规则</label>}
          <small>{local?"本地处理，不调用在线模型。":scoped?
            "DeepSeek 仅接收本轮题目、作答汇总"+(view==="generate"?"和出题要求":"")+"，不发送学生身份和作答原文。":
            "在线处理将向 DeepSeek 发送教师题目、任务、出题要求及班级汇总，不发送学生身份和作答原文。请勿在要求中填写个人信息。"}</small>
        </div>}
      </fieldset>
      <div className={ui.footer}>
        {busy&&<p role="status">{pending}</p>}
        {error&&<p role="alert">{error}</p>}
        {notice&&<p role="status" className={s.kicker}>{notice}</p>}
        {editing&&disabled&&<small>{disabled}</small>}
        <div className={s.row}>
          {editing&&<>
            {view==="preview"?<button disabled={busy} onClick={()=>open("compose")}>返回编辑</button>:
              <button disabled={busy} onClick={()=>checked(()=>open("preview"))}>预览</button>}
            <button disabled={busy} onClick={()=>save()}>{template?"更新题库":"存入题库"}</button>
            {template&&<button disabled={busy} onClick={()=>save(true)}>另存一份</button>}
            <span className={s.grow}/>
            <button className={s.primary} disabled={busy||!!disabled} onClick={publish}>{draft.kind==="draw"?"开始点名":"发布互动"}</button>
          </>}
          {view==="generate"&&<button className={s.primary} disabled={busy} onClick={generate}><Sparkles/>生成草稿</button>}
          {view==="analyze"&&<>
            <button className={s.primary} disabled={busy} onClick={analyze}><ChartNoAxesCombined/>{analysis?"重新分析":"开始分析"}</button>
            {analysis?.followup&&<>
              <button onClick={()=>useQuestion(analysis.followup!)}>用这句提问</button>
              <button onClick={()=>prepareQuestion(analysis.followup)}>据此出题</button>
            </>}
          </>}
          {view==="report"&&report&&<>
            <button disabled={busy} onClick={()=>loadHistory()}>本章记录</button>
            <button disabled={busy} onClick={()=>compose(report)}>复用本轮</button>
            {measurable(report)&&<button disabled={busy} onClick={()=>loadHistory(true,report)}>分析本轮</button>}
            {!report.closed&&active?.id===report.id&&<button disabled={busy} className={s.primary} onClick={()=>finish(report)}>结束互动</button>}
          </>}
        </div>
      </div>
    </dialog>}
  </section>;
}
