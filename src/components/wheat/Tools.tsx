import {useEffect,useRef,useState} from "react";
import {BookOpen,Expand,Shrink,Play,Pause,RotateCcw,Sparkles,Download} from "lucide-react";
import {type Answer,type Slip,type Reply,parseSlip,saveFile,steps,course,quiz,choices} from "./lesson";
import s from "./lesson.module.css";

export function Options({items,value,onSelect,locked=false}:{items:readonly string[];value:number;onSelect:(x:number)=>void;locked?:boolean}){
  return <div className={s.options}>{items.map((c,i)=><button key={c} aria-pressed={value===i} disabled={locked} onClick={()=>onSelect(i)}>
    <b>{String.fromCharCode(65+i)}</b>{c}
  </button>)}</div>
}

export function Controls({step,reset,teacher}:{step:number;reset:()=>void;teacher:boolean}){
  const [full,setFull]=useState(false),[running,setRunning]=useState(false),[seconds,tick]=useState(0);
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{
    const sync=()=>setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange",sync);
    return ()=>document.removeEventListener("fullscreenchange",sync);
  },[]);
  useEffect(()=>{
    if(!running)return;
    const start=Date.now()-seconds*1000;
    const timer=setInterval(()=>tick(Math.floor((Date.now()-start)/1000)),500);
    return ()=>clearInterval(timer);
  },[running]);
  const time=[Math.floor(seconds/60),seconds%60].map(v=>String(v).padStart(2,"0")).join(":");
  return <div className={s.tools}>
    {teacher&&<>
      <button onClick={()=>setRunning(!running)} title={running?"暂停计时":"开始计时"}>{running?<Pause/>:<Play/>}{time}</button>
      <button onClick={()=>dialog.current?.showModal()}><BookOpen/>讲课提示</button>
      <dialog ref={dialog} aria-label="讲课提示">
        <h2>{steps[step][0]} · {steps[step][1]} 分钟</h2><p>{steps[step][3]}</p>
        <p>左右方向键翻页。开启课堂后，请学生用六位课堂码加入。首答在学情诊断页自动汇总，离堂题结果在答卷统计中查看。</p>
        <p>AI 配置请前往<a href="/#settings" target="_blank" rel="noreferrer">原平台设置</a>。返回后刷新本页，点击小模按钮才会请求在线回答。</p>
        <button className={s.primary} onClick={()=>dialog.current?.close()}>回到课堂</button>
      </dialog>
    </>}
    <button title="重新开始" aria-label="重新开始" onClick={()=>{
      if(confirm("重新开始会清空本页作答、计时与提示。已提交到课堂的答卷会保留。继续吗？")){
        reset();setRunning(false);tick(0);
      }
    }}><RotateCcw/></button>
    <button title="切换全屏" aria-label="切换全屏" onClick={async()=>{
      try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
      catch{alert("浏览器未允许全屏，请使用浏览器的全屏功能。");}
    }}>{full?<Shrink/>:<Expand/>}</button>
  </div>
}

export function Coach({topic,answer,leaf,counts,aiNotice,teacher,store,room,code,closed}:{topic:"diagnosis"|"verify"|"review";answer:Answer;leaf:number;counts:number[];aiNotice:string;teacher:boolean;store:(key:string,r:Reply)=>void;room?:number;code?:string;closed?:boolean}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const key=topic==="diagnosis"?topic+":"+answer.vote+":"+counts.join("-"):topic==="review"?topic+":"+leaf:topic;
  // Live totals can change during model generation. Retain the previous diagnosis
  // alongside its actual sample size until the teacher requests an update.
  const total=counts.reduce((sum,n)=>sum+n,0);
  const previous=teacher&&topic==="diagnosis"&&total>0&&!answer.replies[key]
    ? Object.keys(answer.replies).reverse().find(k=>k.startsWith("diagnosis:")&&!k.endsWith(":0-0-0"))
    : undefined;
  const basedOn=previous?.split(":")[2]?.split("-").reduce((sum,n)=>sum+Number(n),0);
  const reply=answer.replies[previous||key];
  const ref=useRef<AbortController|null>(null);
  useEffect(()=>()=>ref.current?.abort(),[]);
  async function ask(){
    setBusy(true);setError("");
    const ctrl=new AbortController();ref.current=ctrl;
    try{
      const res=await fetch(code?"/api/course/wheat-live/coach":room?"/api/course/coach?room="+room:"/api/wheat/coach",{method:"POST",headers:{"Content-Type":"application/json","X-Course-Action":"1"},
        body:JSON.stringify(code?{code,topic,leaf}:{topic,leaf,counts,vote:Math.max(0,answer.vote)}),signal:ctrl.signal});
      if(code&&!res.ok){
        const detail=(await res.json()).detail;
        if(typeof detail==="string"){setError(detail);return;}
      }
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!ctrl.signal.aborted)store(key,data);
    }catch{setError(ctrl.signal.aborted?"请求已取消。":"暂时无法获取提示，请重试。");}
    finally{setBusy(false);}
  }
  return <div className={s.coach}>
    <div className={s.row}><button className={s.primary} disabled={busy||closed} onClick={ask}><Sparkles/>{busy?"正在生成…":topic==="diagnosis"?"小模 · 诊断与追问":topic==="verify"?"小模 · 提出假设":"小模 · 复核结论"}</button>
      {busy?<button onClick={()=>ref.current?.abort()}>取消</button>:<>
        {aiNotice&&<small className={s.aiHint} role="status">{aiNotice}　{teacher?
          <a href="/#settings" target="_blank" rel="noopener noreferrer">去设置</a>:"请联系教师"}</small>}
        <small>{closed?"课堂已结束":reply?(reply.mode==="online"?reply.model:"本地规则提示"):aiNotice?"将使用本地规则":"点击发送选项统计或实验指标给 DeepSeek"}</small>
      </>}</div>
    {basedOn&&basedOn<total&&!busy?<small>上次追问基于 {basedOn} 份首答。已有新提交，可再次请小模诊断。</small>:null}
    <div role="status">{error||reply&&<><p tabIndex={0}>{reply.content}</p>{reply.notice&&(!aiNotice||!reply.notice.startsWith(aiNotice))&&<small>{reply.notice}</small>}</>}</div>
  </div>
}

export function Summary({slips:allSlips,setSlips,final=false}:{slips:Slip[]; setSlips:(items:Slip[])=>void;final?:boolean}){
  const slips=final?allSlips.filter(v=>v.exit.every(x=>x>=0)):allSlips;
  const [error,setError]=useState("");
  const field=useRef<HTMLInputElement>(null);
  async function load(files:File[]){
    if(!files.length)return;
    try{
      if(files.length>300||files.some(f=>f.size>3000))throw Error("每次最多导入 300 份本课匿名答卷。");
      const incoming=await Promise.all(files.map(async f=>parseSlip(await f.text())));
      const all=new Map(allSlips.map(v=>[v.id,v]));
      for(const item of incoming){
        if(!all.has(item.id)||item.exit[0]>=0)all.set(item.id,item);
      }
      setSlips([...all.values()]);setError("");
    }catch(e){setError(e instanceof SyntaxError?"文件格式不正确，本次未导入。":(e as Error).message);}
  }
  const n=slips.length;
  return <div className={s.summary}>
    <h3>已导入 {n} 份匿名答卷{final?" · 仅计完整卷":" · 含首答"}</h3>
    {n>0?<>{(final?["泛化判断","识别过拟合","验证 AI 建议"]:choices).map((v,i)=>{
      const count=slips.filter(p=>final?p.exit[i]===quiz[i][3]:p.vote===i).length;
      return <div key={v}><div className={s.row}><span>{v}</span><b>{count}/{n}</b></div><progress value={count} max={n}/></div>;
    })}
    {final&&<p>首答选择先验证 {slips.filter(v=>v.vote===1).length} 份，离堂三题全对 {slips.filter(v=>v.exit.every((x,i)=>x===quiz[i][3])).length} 份。</p>}</>:<p>{final?"请导入学生的离堂答卷。":"可导入首答和完整卷，按答卷编号去重。"}</p>}
    <input ref={field} type="file" hidden multiple accept=".json" onChange={e=>{void load(Array.from(e.target.files||[]));e.target.value="";}}/>
    <div className={s.row}>
      <button onClick={()=>field.current?.click()}>导入答卷</button>
      {n>0&&<><button onClick={()=>saveFile("课堂汇总",{course,slips,correct:quiz.map((q,i)=>slips.filter(p=>p.exit[i]===q[3]).length)})}><Download/>导出汇总</button>
      <button onClick={()=>{if(confirm("清空本机汇总？原始答卷文件不受影响。"))setSlips([]);}}>清空</button></>}
    </div>
    {error&&<p role="alert">{error}</p>}
  </div>
}
