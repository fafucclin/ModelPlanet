"use client";
import {useEffect,useState} from "react";
import {ArrowLeft,ArrowRight,Wheat,Download,LockKeyhole} from "lucide-react";
import {type Answer,type Run,type Slip,type Reply,empty,saveFile,steps,quiz,choices,transfer,hypotheses,pct,course} from "./lesson";
import {Options,Summary,Controls,Coach} from "./Tools";
import {useLiveClass,LiveControls,LiveSummary,SubmitVote,type Live} from "./LiveClass";
import {GrainPlate,PathView,Curve,Results} from "./Figures";
import s from "./lesson.module.css";

export type PageState={answer:Answer;step:number;depth:number;sample:number;leaf:number;reveal:boolean;graded:boolean};
const fresh=():PageState=>({answer:empty(),step:0,depth:4,sample:0,leaf:2,reveal:false,graded:false});
const slipKey="wheat-lesson-slips-v1";
type Props={teacher:boolean;account?:{room:number;aiNotice:string;initial:PageState|null;save:(state:PageState)=>void;close:()=>void}};
export default function Lesson(props:Props) {
  const live=useLiveClass(props.teacher,!!props.account);
  if(!live.ready)return <div className={s.room}><div className={s.loading} role="status">正在连接课堂…</div></div>;
  return <Board key={live.session?.code||"local"} {...props} live={live}/>;
}

function Board({teacher,account,live}:Props&{live:Live}){
  const {host,student,session}=live;
  const storageKey=(teacher?"wheat-lesson-teacher-v1":"wheat-lesson-student-v1")+(session?"-"+session.code:"");
  function restore(previous:PageState=fresh()):PageState {
    if (!student) return previous;
    if (student.vote===null) return fresh();
    return {...previous,graded:!!student.exit,answer:{...previous.answer,vote:student.vote,exit:student.exit||previous.answer.exit}};
  }
  const [state,setState]=useState<PageState|null>(null);
  const [slips,setSlips]=useState<Slip[]>([]);
  const [data,setData]=useState<{runs:Run[];ai_notice:string}|null>(null);
  const [error,setError]=useState(""),[warning,warn]=useState("");
  const [showGroup,group]=useState(false);
  useEffect(()=>{
    try{
      const saved=account?null:localStorage.getItem(storageKey);
      setState(account?(account.initial||fresh()):restore(saved?JSON.parse(saved):fresh()));
      if(teacher&&!host)setSlips(JSON.parse(localStorage.getItem(slipKey)||"[]"));
    }catch{setState(restore());warn("未能读取上次进度。");}
    let active=true;
    const load=()=>fetch("/api/wheat/data",{cache:"no-store"}).then(async res=>{
      if(!res.ok)throw Error();
      const result=await res.json();
      if(active){setData(result);setError("");}
    }).catch(()=>{if(active)setError("计算服务未连接。请确认本机课堂服务已启动。");});
    void load();
    if(!account)window.addEventListener("focus",load);
    return ()=>{active=false;window.removeEventListener("focus",load);};
  },[storageKey,teacher]);
  useEffect(()=>{
    if(!state)return;
    if(account){account.save(state);return;}
    try{
      localStorage.setItem(storageKey,JSON.stringify(state));
      if(teacher&&!host)localStorage.setItem(slipKey,JSON.stringify(slips));
    }catch{warn("浏览器无法保存进度，请及时下载本课记录。");}
  },[state,storageKey,teacher,slips]);
  useEffect(()=>{
    if(student?.vote==null) return;
    setState(previous=>previous&&restore(previous));
  },[student?.vote,student?.exit]);
  const step=state?.step||0;
  const a=state?.answer;
  const gates=a?[student?student.vote!==null:a.vote>=0,true,true,a.hypothesis>=0&&!!a.why.trim(),!!state?.reveal,
    a.trials.length>0&&a.judgement>=0,a.transfer>=0,true]:[];
  const limit=teacher?7:gates.indexOf(false)<0?7:gates.indexOf(false);
  function go(next:number){
    if(next<0||next>limit)return;
    setState(v=>v&&({...v,step:next}));group(false);window.scrollTo({top:0,behavior:"instant"});
  }
  useEffect(()=>{
    function handle(e:KeyboardEvent){
      if(e.ctrlKey||e.altKey||e.metaKey||document.querySelector("dialog[open]")||
        (e.target as Element).closest("input,textarea,select,[contenteditable]"))return;
      if(e.key==="ArrowRight"||e.key==="ArrowLeft"){
        e.preventDefault();go(step+(e.key==="ArrowRight"?1:-1));
      }
    }
    window.addEventListener("keydown",handle);
    return ()=>window.removeEventListener("keydown",handle);
  });
  if(!data||!state||!a)return <div className={s.room}><div className={s.loading} role="status">{error||"正在训练决策树，准备固定划分的对照实验…"}{error&&<button onClick={()=>location.reload()}>重新连接</button>}</div></div>;
  const {depth,sample,leaf,graded,reveal}=state;
  const {runs}=data;
  const base=runs[3],deep=runs[7],trial=runs.find(r=>r.limit===8&&r.leaf===leaf)!;
  const model=runs[depth-1];
  const counts=host?.counts||[0,0,0];
  function change(fields:Partial<PageState>){setState(v=>v&&({...v,...fields}));}
  function answer(fields:Partial<Answer>){setState(v=>v&&({...v,answer:{...v.answer,...fields}}));}
  function store(key:string,r:Reply){
    setState(v=>v&&({...v,answer:{...v.answer,replies:{...v.answer.replies,[key]:r}}}));
  }
  const coach={answer:a,leaf,counts,teacher,code:student?.code,closed:student?.active===false,aiNotice:account?.aiNotice??data.ai_notice,store,room:account?.room};
  function grade(){
    if(student)void live.submit({exit:a!.exit});
    else change({graded:true});
  }
  const tally=a.exit.filter((x,i)=>x===quiz[i][3]).length;
  function depthButtons(path=false){
    return <><div className={s.row}><strong>最大树深</strong><span>实际深度 {model.depth} · {model.leaves} 个叶节点</span></div>
      <div className={s.buttons}>{runs.slice(0,8).map(r=><button key={r.limit} aria-pressed={depth===r.limit} onClick={()=>{
        change({depth:r.limit});
        if(!path)answer({depthLog:[...a!.depthLog,r.limit]});
      }}>{r.limit}</button>)}</div></>;
  }
  function exportRecord(){
    saveFile(teacher?"教师课堂记录":"个人实验记录",{course,mode:teacher?"教师记录，不计入学情":student?"课堂练习":"个人练习",created:new Date().toISOString(),
      answer:a,graded,source:"UCI Seeds 10.24432/C5H30K",split:"60/20/20 stratified seed=42",test:"封存",
      runs:runs.filter(r=>r.leaf===1?reveal:a!.trials.includes(r.leaf)).map(({samples,...rest})=>rest)});
  }
  return <div className={s.room}>
    <header className={s.top}>
      {account?<button onClick={account.close}>返回课程</button>:<a href="/" title="回到模力星球"><Wheat/>{course}</a>}
      {!account&&<LiveControls live={live} teacher={teacher}/>}
      <Controls teacher={teacher} step={step} reset={()=>{setState(restore());group(false);}}/>
    </header>
    <nav aria-label="教学环节" className={s.steps}>{steps.map(([name],i)=>
      <button key={name} aria-current={i===step?"step":undefined} disabled={i>limit} onClick={()=>go(i)}><span>{i+1}</span>{name}</button>)}</nav>
    {warning&&<div role="alert">{warning}</div>}
    {live.storageWarning&&<div role="alert" className={s.liveWarning}>当前浏览器无法保存课堂信息，请保持本页开启。</div>}
    {live.error&&<div role="alert" className={s.liveWarning}>{live.error}</div>}
    <main className={s.board} key={step}>
      {step!==0&&<h1>{steps[step][2]}</h1>}
      {step===0&&<div className={s.pair}>
        <div className={s.stack}>
          <strong className={s.label}>决策树过拟合与模型泛化</strong>
          <h1 className={s.title}>训练全对，就能认准<br/>每一粒小麦吗？</h1>
          <p>用 7 项几何特征识别 3 个品种。一棵决策树在训练集上判对了 {Math.round(deep.train*126)}/126 粒。能直接用于下一批吗？</p>
          <Options items={choices} value={a.vote} locked={student?!student.active||student.vote!==null||live.busy:!teacher&&a.vote>=0} onSelect={vote=>answer({vote})}/>
          {student?<SubmitVote live={live} vote={a.vote}/>:
            <small>{teacher?(host?"教师选项不计入班级统计。":"开启课堂后，学生可凭课堂码提交首答。"):account?"首次选择将被保留。":"当前为个人练习。参加课堂请先加入。"} UCI Seeds · CC BY 4.0</small>}
        </div><GrainPlate/>
      </div>}
      {step===1&&<div className={s.pair}>
        <div className={s.stack}>
          {host?<LiveSummary host={host} offline={live.offline}/>:teacher?<><h3>选择一个观点展开讨论</h3>
            <Options items={choices} value={a.vote} onSelect={vote=>answer({vote})}/>
            <small>开启课堂后，这里将实时显示全班首答。</small></>:<><strong>我的首答</strong><h2>{choices[a.vote]}</h2></>}
        </div>
        <div className={s.stack}>
          <h2>210 粒，分成三份</h2>
          <div className={s.split}>{["训练 126","验证 42","测试 42"].map(x=><b key={x}>{x}</b>)}</div>
          <p>训练集用于拟合规则，验证集用于比较方案。锁定方案后，再用独立测试集核验。</p>
          {(host?host.total>0:a.vote>=0)?<Coach {...coach} topic="diagnosis"/>:<p>{host?(host.active?"收到首答后，可请小模根据全班选项分布追问。":"本次课堂没有收到首答。"):"先选择一个观点，再请小模追问。"}</p>}
        </div>
      </div>}
      {step===2&&<div className={s.pair}>
        <div className={s.stack}>
          <h2>新分支改变了哪一步判断？</h2>
          <div className={s.row}>{base.samples.map((v,i)=><button key={i} aria-pressed={sample===i} onClick={()=>change({sample:i})}>样本 #{v.row}</button>)}</div>
          {depthButtons(true)}
          <p>试着在上限 4 和 8 之间切换。最终判断由多少粒训练样本支持？</p>
        </div><PathView run={model} index={sample}/>
      </div>}
      {step===3&&<div className={s.pair}>
        <div className={s.stack}>
          <h2>把最大树深从 4 调到 8</h2>
          <p>同一批 42 粒验证样本，判对的数量会怎样变化？</p>
          <div className={s.row}>{hypotheses.map((v,i)=><button key={i} aria-pressed={a.hypothesis===i} disabled={reveal} onClick={()=>answer({hypothesis:i})}>{v}</button>)}</div>
          <label>预测理由<textarea value={a.why} disabled={reveal} maxLength={280} placeholder="我认为……因为……" onChange={e=>answer({why:e.target.value})}/></label>
          {teacher&&!reveal&&<button onClick={()=>answer({hypothesis:0,why:"示例假设：规则更细，或许能分清外形相近的籽粒。"})}>载入示例假设</button>}
        </div>
        <div className={s.panel}><h2>只改变一个条件</h2>
          {["数据　UCI Seeds · 全部 7 项特征","划分　分层抽样 · 随机种子 42","算法　CART 分类树 · Gini","限制　每个叶节点至少 1 粒"].map(v=><p key={v}>{v}</p>)}
          <strong><LockKeyhole size={19}/>　独立测试集保持封存</strong>
        </div>
      </div>}
      {step===4&&(!reveal?<div className={s.center}>
        <p>{a.hypothesis>=0?"预测 · "+hypotheses[a.hypothesis]:"演示模式 · 未记录预测"}</p>
        <h2>{a.why||"同一批验证样本，比较两棵树。"}</h2>
        <button className={s.primary} onClick={()=>{change({reveal:true,depth:8});answer({depthLog:[4,8]});}}>揭晓 A / B 实验结果</button>
        <small>展示后将锁定假设。数据由本机在进入课堂时计算。</small>
      </div>:<div className={s.pair}>
        <div className={s.stack}><Curve runs={runs.slice(0,8)} depth={depth}/>{depthButtons()}</div>
        <div className={s.stack}>
          <h2>固定 A，改变 B 的最大树深</h2><Results a={base} b={model}/>
          <p>与 A 相比，B 在验证集{model.hits===base.hits?"判对数量相同":(model.hits>base.hits?"多":"少")+"判对 "+Math.abs(model.hits-base.hits)+" 粒"}。</p>
          <p className={s.callout}>{depth===1?"训练和验证都不理想，是否出现了欠拟合？":depth===8?"树更深，训练全对，验证却变差。这是过拟合的信号。换成深度 1 呢？":"用同一划分比较。一次结果能代表所有新批次吗？"}</p>
          {a.hypothesis>=0&&<small>首次预测 · 加深到 8 会{hypotheses[a.hypothesis]}。对照上限 4 和 8 检查假设。</small>}
        </div>
      </div>)}
      {step===5&&<div className={s.pair+" "+s.verify}>
        <div className={s.stack}>
          <h2>叶节点样本越多，误判越少？</h2>
          <Coach {...coach} topic="verify"/>
          <p>固定最大树深为 8，只改最小叶样本数。</p>
          <div className={s.row}>{[2,3,5,8].map(n=><button key={n} aria-pressed={n===leaf} onClick={()=>{if(n!==leaf){change({leaf:n});answer({judgement:-1});}}}>{n} 粒</button>)}
          <button className={s.primary} onClick={()=>answer({trials:[...new Set([...a.trials,leaf])],judgement:-1})}>验证建议</button></div>
        </div>
        <div className={s.stack}>
          <table className={s.results}><thead><tr><th>最少样本</th><th>训练</th><th>验证</th><th>判对</th></tr></thead>
          <tbody>{[deep,...a.trials.map(n=>runs.find(r=>r.leaf===n)!)].map(r=><tr key={r.leaf} data-active={r.leaf===leaf}><th>{r.leaf} 粒</th><td>{pct(r.train)}</td><td>{pct(r.val)}</td><td>{r.hits}/42</td></tr>)}</tbody></table>
          {a.trials.includes(leaf)?<>
            <div className={s.row}>{["支持","不变","相反"].map((v,i)=><button key={v} aria-pressed={a.judgement===i} onClick={()=>answer({judgement:i})}>{v}</button>)}</div>
            {a.judgement>=0&&<><strong>{a.judgement===(trial.hits>deep.hits?0:trial.hits===deep.hits?1:2)?"判断与这次结果一致。":"再核对一下，与 1 粒相比，判对数量如何变化？"}</strong>
            <Coach key={leaf} {...coach} topic="review"/></>}
          </>:<p>用 1 粒作基准。验证后，判断结果是否支持假设。尝试 2 和 8，寻找反例。</p>}
        </div>
      </div>}
      {step===6&&<div className={s.pair}>
        <div className={s.stack}><strong className={s.label}>迁移任务 · 教学模拟</strong>
          <h2>分级线将迎来一批新果实</h2>
          <p>用质量、直径、糖度和缺陷评分预测等级。现有 5 个依次采收的批次，怎样判断模型能否适应下一批？</p>
          <div className={s.batches}>{[1,2,3,4,5].map(n=><b key={n}>G{n}<small>{a.transfer===1?(n<4?"训练":n===4?"验证":"测试"):"批次"}</small></b>)}</div>
        </div>
        <div className={s.stack}><Options items={transfer} value={a.transfer} onSelect={i=>answer({transfer:i})}/>
          <p className={s.callout}>{["同批次样本可能很相似。随机打散能反映跨批次变化吗？","按批次留出，保留最终核验。遇到新产地或明显异常时，怎样安排人工复核？","用第五批反复调参后，还能把它当成独立测试吗？"][a.transfer]||"考虑成熟度和采收时间变化。哪些样本应当交给人来复核？"}</p>
        </div>
      </div>}
      {step===7&&<div className={s.pair}>
        <div className={s.stack}>
          {quiz.map(([q,x,y,k,why],i)=><div key={q} className={s.question}>
            <b>{i+1}. {q}</b><div className={s.row}>{[x,y].map((v,j)=><button key={j} disabled={graded||live.busy||student?.active===false} aria-pressed={a.exit[i]===j} onClick={()=>answer({exit:a.exit.map((n,m)=>i===m?j:n)})}>{v}</button>)}</div>
            {graded&&<small>{a.exit[i]===k?"正确":"再想想"} · {why}</small>}
          </div>)}
        </div>
        <div className={s.stack}>
          {teacher&&<div className={s.row}><button aria-pressed={!showGroup} onClick={()=>group(false)}>课堂讨论</button><button aria-pressed={showGroup} onClick={()=>group(true)}>答卷统计</button></div>}
          {teacher&&showGroup?(host?<LiveSummary host={host} offline={live.offline} final/>:
            slips.length?<Summary slips={slips} setSlips={setSlips} final/>:<p>请先开启课堂。学生提交离堂题后，这里将显示全班统计。</p>):<>
            <strong>首答 · {choices[a.vote]||"尚未选择"}</strong>
            <label>用一个数字和一个局限说明你的决定<textarea value={a.conclusion} disabled={graded||live.busy} maxLength={350} placeholder="我会选择……依据是……还需要……" onChange={e=>answer({conclusion:e.target.value})}/></label>
            {!graded?<button className={s.primary} disabled={live.busy||student?.active===false||a.exit.includes(-1)||(!teacher&&!a.conclusion.trim())} onClick={grade}>{student?.active===false?"课堂已停止收答":live.busy?"提交中…":"提交并查看反馈"}</button>:<>
              <h2>{teacher?"课堂讨论":"本次"}答对 {tally} / 3 题</h2>
              <p>{tally===3?"拓展任务：设计一次跨批次核验，说明人工复核条件。":a.exit[0]!==1?"回看学情诊断，区分三份数据的用途。":a.exit[1]!==0?"回到对照实验，再比较深度 4 和 8。":"回到协同验证，找一组与假设相反的证据。"}</p>
              {student&&<strong className={s.receipt} role="status">离堂答卷已提交</strong>}
            </>}
            <button onClick={exportRecord}><Download/>{teacher?"导出教师记录":"下载个人实验记录"}</button>
            <small>{teacher?"教师作答不参与班级统计。":student?"仅提交首答和离堂题选项，文字记录保存在本机。":account?"个人进度已关联课程账号。":"个人记录包含文字与提示，请自行保管。"}</small>
          </>}
        </div>
      </div>}
    </main>
    <footer className={s.footer}>
      <button onClick={()=>go(step-1)} disabled={!step}><ArrowLeft/>上一步</button>
      <span>{teacher?steps[step][1]+" 分钟 / 45 分钟":(step+1)+" / 8"}　{step===limit&&step<7?"请完成本环节":teacher?"方向键翻页":""}</span>
      {step<7?<button className={s.primary} disabled={step>=limit} onClick={()=>go(step+1)}>{steps[step+1][0]}<ArrowRight/></button>:<button className={s.primary} onClick={()=>go(0)}>回看首答</button>}
    </footer>
  </div>;
}
