import {useEffect, useRef, useState} from "react";
import {Check, ChevronDown, Copy, Radio, UsersRound} from "lucide-react";
import {choices, saveFile} from "./lesson";
import s from "./lesson.module.css";

type ClassInfo = {code:string; active:boolean; expires:number};
type Report = ClassInfo & {
  counts:number[]; total:number; submitted:number; correct:number[]; all_correct:number; chose_validation:number;
};
type Host = Report & {owner:string};
type Student = ClassInfo & {vote:number|null; exit:number[]|null};
const hostKey = "wheat-live-host-v1";
const codePattern = /^\d{6}$/;

class ClassroomError extends Error {
  constructor(message:string, readonly status:number) { super(message); }
}

async function request<T>(action:string, body:object):Promise<T> {
  const response = await fetch("/api/course/wheat-live/"+action, {
    method:"POST", cache:"no-store", headers:{"Content-Type":"application/json","X-Course-Action":"1"},
    body:JSON.stringify(body), signal:AbortSignal.timeout(12000)
  });
  const data = await response.json().catch(()=>null);
  if (!response.ok || !data) {
    throw new ClassroomError(typeof data?.detail==="string" ? data.detail : "暂时无法连接课堂服务。",response.status);
  }
  return data;
}

function studentURL(code:string) {
  const url = new URL(location.href);
  if (code) url.searchParams.set("code",code);
  else url.searchParams.delete("code");
  history.replaceState(history.state,"",url);
}

export function useLiveClass(teacher:boolean, embedded:boolean) {
  const [host,setHost] = useState<Host|null>(null);
  const [student,setStudent] = useState<Student|null>(null);
  const [ready,setReady] = useState(embedded);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [offline,setOffline] = useState(false);
  const [storageWarning,setStorageWarning] = useState(false);
  const attempted = useRef(false);
  const session = host || student;

  async function run<T>(task:()=>Promise<T>) {
    setBusy(true); setError("");
    try {return await task();}
    catch (e) {
      setError(e instanceof ClassroomError ? e.message : "连接中断，请检查网络后重试。");
      if(e instanceof ClassroomError && [401,404,410].includes(e.status)) {
        setStudent(prev=>prev && {...prev,active:false});
      }
    } finally {setBusy(false);}
  }

  async function join(code:string) {
    const result = await run(()=>request<Student>("join",{code}));
    if (result) {
      setStudent(result);
      setOffline(false);
      studentURL(code);
    }
    return !!result;
  }

  useEffect(()=>{
    if (embedded || attempted.current) return;
    attempted.current=true;
    if (teacher) {
      try {
        const saved = JSON.parse(localStorage.getItem(hostKey) || "null");
        if (saved?.owner && codePattern.test(saved.code) && saved.active) {
          setHost(saved);
          setOffline(true);
        }
      } catch { setStorageWarning(true); }
    } else {
      const code = new URLSearchParams(location.search).get("code");
      if (code && codePattern.test(code)) {
        void join(code).finally(()=>setReady(true));
        return;
      }
      if (code) setError("课堂码应为 6 位数字，请重新加入。");
    }
    setReady(true);
  },[teacher,embedded]);

  useEffect(()=>{
    if(!host) return;
    try {
      if (host.active) localStorage.setItem(hostKey,JSON.stringify(host));
      else if (JSON.parse(localStorage.getItem(hostKey)||"null")?.owner === host.owner) localStorage.removeItem(hostKey);
    } catch {setStorageWarning(true);}
  },[host]);

  const code=host?.code, owner=host?.owner, active=host?.active;
  useEffect(()=>{
    if (!code || !owner || !active) return;
    let disposed=false;
    let timer:ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const data=await request<Report>("status",{code,owner});
        if(disposed) return;
        setHost(prev=>prev?.active && prev.owner===owner &&
          (prev.total!==data.total || prev.submitted!==data.submitted || !data.active)
          ? {...prev,...data} : prev);
        setOffline(false);
      } catch(e) {
        if(disposed) return;
        if(e instanceof ClassroomError && [401,403,404,410].includes(e.status)) {
          setHost(prev=>prev && {...prev,active:false});
          setOffline(false);
          setError("课堂已失效，保留上次同步的统计。");
          return;
        }
        setOffline(true);
      }
      if(!disposed) timer=setTimeout(refresh,1400);
    }
    void refresh();
    return ()=>{disposed=true;clearTimeout(timer);};
  },[code, owner, active]);

  const studentCode=student?.active ? student.code : null;
  useEffect(()=>{
    if(!studentCode) return;
    let disposed=false, checking=false;
    async function check() {
      if (checking || document.hidden) return;
      checking=true;
      try {
        const data=await request<Student>("check",{code:studentCode});
        if (disposed) return;
        // A second tab may already have submitted. Never roll back a newer receipt.
        setStudent(prev=>prev?.active && prev.code===studentCode &&
          ((prev.vote===null && data.vote!==null) || (!prev.exit && data.exit))
          ? {...prev,vote:prev.vote??data.vote,exit:prev.exit??data.exit} : prev);
        setOffline(false);
      } catch(e) {
        if(disposed) return;
        if(e instanceof ClassroomError && [401,404,410].includes(e.status)) {
          setOffline(false);
          setStudent(prev=>prev&&{...prev,active:false});
          setError(e.message);
        } else setOffline(true);
      } finally {checking=false;}
    }
    const timer=setInterval(check,6500);
    document.addEventListener("visibilitychange",check);
    return ()=>{disposed=true;clearInterval(timer);document.removeEventListener("visibilitychange",check);};
  },[studentCode]);

  async function create() {
    const data=await run(()=>request<Host>("create",{}));
    if(data){setHost(data);setOffline(false);}
  }
  async function end() {
    if(!host || !confirm("结束后不再接收新的答卷。当前页面仍可查看汇总，确定结束课堂吗？")) return;
    const {owner,code}=host;
    const data=await run(()=>request<Report>("end",{code,owner}));
    if(data) {setHost({...data,owner});setOffline(false);}
  }
  function leave() {
    setStudent(null);
    studentURL("");
    setError("");
    setOffline(false);
  }
  async function submit(values:{vote:number}|{exit:number[]}) {
    if (!student?.active || busy) return;
    const result=await run(()=>request<Student>("vote" in values?"vote":"exit",{code:student.code,...values}));
    if(result) {
      setStudent(current=>current?.active && current.code===result.code?result:current);
      setOffline(false);
    }
  }
  return {host,student,ready,busy,error,offline,storageWarning,session,create,join,end,leave,submit};
}

export type Live = ReturnType<typeof useLiveClass>;

export function LiveControls({live,teacher}:{live:Live;teacher:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [code,setCode]=useState("");
  const [copied,setCopied]=useState("");
  const {host,student,session,busy}=live;
  const display=()=>{
    setCopied("");setCode("");
    dialog.current?.showModal();
  };
  async function copy() {
    if(!session) return;
    try {
      await navigator.clipboard.writeText(session.code);
      setCopied("课堂码已复制");
    } catch {setCopied("请选中上方课堂码手动复制。");}
  }
  return <>
    {session?.active ? <>
      <button className={s.classButton} onClick={display} disabled={busy}><Radio/>课堂码 <b>{session.code}</b><ChevronDown/></button>
      {(host||live.offline)&&<span className={s.badge} role="status">{live.offline?"正在重新连接":"已收 "+host?.total+" 份"}</span>}
    </> : teacher ? <>
      {host&&<span className={s.badge}>课堂已结束</span>}
      <button className={s.classButton} onClick={live.create} disabled={busy}><Radio/>{busy?"正在开启…":"开启课堂"}</button>
    </> : <>
      {student&&<button className={s.classButton} onClick={live.leave}>返回个人练习</button>}
      <button className={s.classButton} onClick={display} disabled={busy}><UsersRound/>加入课堂</button>
    </>}
    <dialog ref={dialog} aria-label={session?.active?"课堂信息":"加入课堂"} className={s.joinDialog}>
      {session?.active ? <>
        <h2>课堂码</h2>
        <div className={s.digits}>{session.code}</div>
        {host?<p>学生在同一局域网打开学生入口，输入课堂码即可加入。首答和离堂题自动汇总，老师的选择不计入统计。</p>:
          <p>课堂只收集首答和离堂题选项。文字记录保存在当前浏览器。退出后，已提交的答案仍然保留。</p>}
        <div role="status">{copied}</div>
        <div className={s.row}>
          {host&&<button onClick={copy}><Copy/>复制课堂码</button>}
          <button disabled={busy} onClick={async()=>{
            if(host) await live.end();
            if(student) live.leave();
            dialog.current?.close();
          }}>{teacher?"结束课堂":"退出课堂"}</button>
          <button className={s.primary} onClick={()=>dialog.current?.close()}>返回</button>
        </div>
      </> : <form onSubmit={async e=>{
        e.preventDefault();
        if (codePattern.test(code) && await live.join(code)) dialog.current?.close();
      }}>
        <h2>加入课堂</h2>
        <p>输入老师展示的六位课堂码。提交后，老师可以看到全班的选项统计。</p>
        <label>课堂码<input autoFocus inputMode="numeric" autoComplete="off" value={code} placeholder="6 位数字"
          maxLength={6} required pattern="[0-9]{6}" onChange={e=>setCode(e.target.value.replace(/\D/g,""))}/></label>
        {live.error&&<p role="alert">{live.error}</p>}
        <div className={s.row}>
          <button type="button" onClick={()=>dialog.current?.close()}>取消</button>
          <button className={s.primary} disabled={busy||!codePattern.test(code)}>{busy?"正在加入…":"确认加入"}</button>
        </div>
      </form>}
    </dialog>
  </>;
}

export function LiveSummary({host,final=false,offline}:{host:Host;final?:boolean;offline:boolean}) {
  const n=final ? host.submitted : host.total;
  const labels=final ? ["泛化判断","识别过拟合","验证 AI 建议"] : choices;
  const counts=final ? host.correct : host.counts;
  const status=!host.active?"课堂已结束":offline?"等待同步":"实时更新";
  return <div className={s.summary}>
    <div className={s.row}>
      <h3 aria-live="polite">已收 {n} 份{final?"离堂答卷":"首答"}</h3>
      <small className={s.liveBadge}><Radio/>{status}</small>
    </div>
    {labels.map((label,i)=><div key={label}>
      <div className={s.row}><span>{label}</span><b>{counts[i]}/{n}</b></div>
      <progress aria-label={label} value={counts[i]} max={n||1}/>
    </div>)}
    {final&&n>0&&<p>其中，首答选择先验证 {host.chose_validation} 份，离堂三题全对 {host.all_correct} 份。</p>}
    {final&&<button disabled={!n} onClick={()=>{
      const {owner,...report}=host;
      saveFile("课堂汇总-"+host.code,report);
    }}>导出课堂汇总</button>}
  </div>;
}

export function SubmitVote({live,vote}:{live:Live;vote:number}) {
  const {student}=live;
  if(!student) return null;
  if(!student.active) return <small>{student.vote===null?"未提交首答。":"已提交的首答仍然保留。"}</small>;
  return <div className={s.row}>
    {student.vote!==null ? <strong className={s.receipt} role="status"><Check/>首答已提交</strong>:
      <button className={s.primary} disabled={vote<0||live.busy} onClick={()=>live.submit({vote})}>
        {live.busy?"提交中…":"提交首答"}</button>}
    <small>{student.vote===null?"提交后将保留第一次选择。":"老师已收到你的选择。"}</small>
  </div>;
}
