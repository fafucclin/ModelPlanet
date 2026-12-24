import {Plus,Trash2,X} from "lucide-react";
import {forms,labels,letter,type Draft,type Form,type Kind,type Question} from "./interaction";
import s from "./course.module.css";
import ui from "./teacherInteractions.module.css";

function question(type:Form):Question{
  return {type,prompt:"",options:type==="text"?[]:type==="boolean"?["正确","错误"]:["",""],correct:[],explanation:""};
}

export function blank(kind:Kind,ch:number):Draft{
  const title=kind==="draw"?"请分享你的判断依据":`第 ${ch} 章 · ${labels[kind]}`;
  const first=question(kind==="ask"?"text":"single");
  if(kind==="feedback"){
    first.prompt="刚才讲的内容，你理解得怎么样？";
    first.options=["听懂了","还没听懂","有疑问"];
  }
  return {kind,title,anonymous:false,questions:kind==="draw"?[]:[first]};
}

// A template or a past activity may also carry IDs, results and student entries.
// Copy only the editable fields into the next request.
export function clean({kind,title,anonymous,questions}:Draft):Draft{
  return {kind,title:title.trim(),anonymous,questions:questions.map(q=>({
    type:q.type,prompt:q.prompt.trim(),options:q.options.map(o=>o.trim()),
    correct:[...q.correct].sort((a,b)=>a-b),explanation:q.explanation.trim()
  }))};
}

export function validate(draft:Draft):string{
  if(!draft.title)return draft.kind==="draw"?"请填写口头问题。":"请填写活动标题。";
  for(const [index,q] of draft.questions.entries()){
    const prefix=`第 ${index+1} 题`;
    if(!q.prompt)return prefix+"还没有题干。";
    if(q.options.some(o=>!o))return prefix+"有空白选项，请补充或移除。";
    if(new Set(q.options).size!==q.options.length)return prefix+"有重复选项。";
    if(draft.kind==="quiz"){
      if(q.type==="multiple"&&q.correct.length<2)return prefix+"是多选题，请至少勾选两个正确答案。";
      if(!q.correct.length)return prefix+"还未标记正确答案。";
    }
  }
  return "";
}

function Item({q,index,kind,change,remove}:{
  q:Question;index:number;kind:Kind;change:(q:Question)=>void;remove?:()=>void;
}){
  const prefix=`第 ${index+1} 题`,quiz=kind==="quiz",multiple=q.type==="multiple";
  const fixed=q.type==="boolean",choices=q.type==="single"||multiple;
  function switchType(type:Form){
    const keep=choices&&(type==="multiple"||type==="single");
    change({...question(type),prompt:q.prompt,explanation:q.explanation,...(keep?{options:q.options}:{})});
  }
  function mark(i:number){
    const correct=multiple?(q.correct.includes(i)?q.correct.filter(v=>v!==i):[...q.correct,i]):[i];
    change({...q,correct});
  }
  function discard(i:number){
    change({...q,options:q.options.filter((_,k)=>k!==i),
      correct:q.correct.filter(v=>v!==i).map(v=>v>i?v-1:v)});
  }
  return <section className={ui.item} aria-label={prefix}>
    <div className={s.row}>
      <b>{prefix}</b>
      {kind==="ask"||kind==="feedback"?<span>{forms[q.type]}</span>:
        <select aria-label={prefix+"题型"} value={q.type} onChange={e=>switchType(e.target.value as Form)}>
          {Object.entries(forms).filter(([v])=>v!=="text"||kind==="survey")
            .map(([v,label])=><option key={v} value={v}>{label}</option>)}
        </select>}
      <span className={s.grow}/>
      {remove&&<button className={ui.compact} aria-label={"删除"+prefix} onClick={remove}><Trash2/>删除</button>}
    </div>
    <textarea aria-label={prefix+"题干"} rows={2} maxLength={500} placeholder={kind==="ask"?"输入问题，学生将用文字回答":"输入题干"}
      value={q.prompt} onChange={e=>change({...q,prompt:e.target.value})}/>
    {quiz&&<small>{multiple?"勾选所有正确答案，至少两项。全部选对才得分。":"勾选一个正确答案。"}</small>}
    {q.options.map((option,i)=><div className={ui.option} key={i}>
      {quiz?<label className={ui.tick}>
        <input type={multiple?"checkbox":"radio"} name={"key-"+index} aria-label={prefix+"正确答案 "+letter(i)}
          checked={q.correct.includes(i)} onChange={()=>mark(i)}/>{letter(i)}
      </label>:<b>{letter(i)}</b>}
      {fixed?<span>{option}</span>:<input aria-label={prefix+"选项 "+letter(i)} placeholder={"选项 "+letter(i)}
        value={option} maxLength={120} onChange={e=>change({...q,options:q.options.map((v,k)=>i===k?e.target.value:v)})}/>}
      {!fixed&&q.options.length>2&&<button className={ui.compact} aria-label={prefix+"删除选项 "+letter(i)} onClick={()=>discard(i)}><X/></button>}
    </div>)}
    {choices&&q.options.length<8&&<div><button className={ui.compact} onClick={()=>change({...q,options:[...q.options,""]})}><Plus/>添加选项</button></div>}
    {(quiz||kind==="ask")&&<label>{quiz?"答案解析":"评价要点"} <small>{quiz?"选填，结束互动后向学生展示":"选填，仅教师可见"}</small>
      <textarea rows={2} maxLength={500} aria-label={prefix+(quiz?"答案解析":"评价要点")} value={q.explanation} onChange={e=>change({...q,explanation:e.target.value})}/>
    </label>}
  </section>;
}

export function QuestionEditor({draft:d,change}:{draft:Draft;change:(draft:Draft)=>void}){
  const canAdd=d.kind==="survey"||d.kind==="quiz";
  return <div className={ui.stack}>
    <label>{d.kind==="draw"?"口头问题":"活动标题"}
      <input maxLength={80} value={d.title} onChange={e=>change({...d,title:e.target.value})}/>
    </label>
    {d.kind==="draw"&&<p>从本班被点次数最少的同学中随机抽取一人，向全班显示姓名和问题。请被点到的同学口头作答。</p>}
    {d.kind==="survey"&&<div>
      <label className={ui.tick}><input type="checkbox" checked={d.anonymous}
        onChange={e=>change({...d,anonymous:e.target.checked})}/>匿名问卷</label>
      {d.anonymous&&<small>不进入个人档案。结束后至少收到 3 份答卷才展示结果，文字题请避免询问身份信息。</small>}
    </div>}
    {d.questions.map((q,i)=><Item key={i} q={q} index={i} kind={d.kind}
      change={item=>change({...d,questions:d.questions.map((v,k)=>k===i?item:v)})}
      remove={d.questions.length>1?()=>change({...d,questions:d.questions.filter((_,k)=>k!==i)}):undefined}/>)}
    {canAdd&&<div className={s.row}>
      <button disabled={d.questions.length>=12} onClick={()=>change({...d,questions:[...d.questions,question("single")]})}>
        <Plus/>添加题目
      </button>
      <small>{d.questions.length} / 12 题</small>
    </div>}
  </div>;
}

/** Shared public reading view. Keep all answer keys, explanations and responses off the projector. */
export function QuestionPaper({draft:d}:{draft:Draft}){
  return <div className={ui.stack}>
    <h2>{d.title}</h2>
    {d.anonymous&&<p>匿名问卷，请勿填写个人身份信息。</p>}
    {d.questions.map((q,i)=><section key={i} className={ui.item}>
      <small>{i+1} / {d.questions.length}　{forms[q.type]}</small>
      <h3>{q.prompt}</h3>
      {q.options.map((option,k)=><div className={ui.option} key={k}><b>{letter(k)}</b><span>{option}</span></div>)}
    </section>)}
  </div>;
}
