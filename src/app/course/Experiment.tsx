import {useEffect,useRef,useState} from "react";
import {ChartNoAxesCombined,FlaskConical,Play} from "lucide-react";
import {api,message,type Board} from "./api";
import s from "./course.module.css";
import ui from "./evidence.module.css";

type Plot={title:string}&(
  {kind:"scatter";points:number[][];diagonal:boolean}|
  {kind:"line";start:number;selected?:number;series:Record<string,number[]>}|
  {kind:"bar";labels:string[];values:number[]}|
  {kind:"grid";original:number[][];values:number[][]}
);
type Control={label:string;options:(number|string)[]};
export type Trial={i:number;j:number;metrics:Record<string,string|number>};
type Result={latest:(Trial&{plots:Plot[]})|null;history:Trial[]};
type Practice=Result&{title:string;source:string;prompt:string;controls:Control[]};
const colors=["#1664a4","#c25013","#09816c","#6746ad","#926c0c","#b03666"];
const tick=(x:number)=>Number(x.toPrecision(3));
function PlotView({plot:p,previous}:{plot:Plot;previous?:number}){
  if(p.kind==="grid")return <div className={ui.maps}>{[p.original,p.values].map((g,i)=>
    <div key={i}>{g.flat().map((v,k)=><span key={k} title={String(v)}
      style={{backgroundColor:v>0?"rgba(22,100,164,"+v+")":"rgba(194,80,19,"+(-v)+")"}}/>)}</div>)}</div>;
  if(p.kind==="bar"){
    const max=Math.max(...p.values,1e-8);
    return <div className={ui.bars}>{p.labels.map((label,k)=><div key={k}>
      <span>{label}</span><i style={{width:100*p.values[k]/max+"%"}}/><b>{p.values[k]}</b>
    </div>)}</div>;
  }
  const series=p.kind==="line"?Object.entries(p.series):[];
  const dots=p.kind==="scatter"?p.points:series.flatMap(([,ys])=>ys.map((y,x)=>[x,y]));
  const same=p.kind==="scatter"&&p.diagonal;
  const xx=dots.map(d=>d[0]), yy=dots.map(d=>d[1]);
  const x0=Math.min(...xx,...(same?yy:[])),x1=Math.max(...xx,...(same?yy:[]));
  const y0=same?x0:Math.min(...yy),y1=same?x1:Math.max(...yy);
  const X=(v:number)=>59+330*(v-x0)/(x1-x0||1);
  const Y=(v:number)=>175-145*(v-y0)/(y1-y0||1);
  const depths=p.kind==="line"&&p.selected!==undefined;
  return <svg viewBox="0 0 416 208" role="img" aria-label={p.title} className={ui.chart}>
    {series.map(([name],k)=><text key={name} x={59+k*100} y="15" fill={colors[k]} fontWeight="bold">{name}</text>)}
    {(y0===y1?[0]:[0,.5,1]).map(t=><g key={t}>
      <path d={"M59 "+(175-145*t)+"h330"} stroke="#c8dcd7"/>
      <text textAnchor="end" x="52" y={179-145*t}>{tick(y0+t*(y1-y0))}</text>
    </g>)}
    {(depths?[0,1,2,3,4,5,6,7]:[x0,x1]).map((x,k)=><text key={k} x={X(x)} y={198} textAnchor="middle">{tick(x+(p.kind==="line"?p.start:0))}</text>)}
    {same&&<path d="M59 175 L389 30" stroke="#49636c" strokeDasharray="5 5"/>}
    {p.kind==="scatter"&&p.points.map(([x,y,k],i)=>
      <circle cx={X(x)} cy={Y(y)} key={i} r="3.5" opacity=".8" fill={colors[k]}><title>{x}，{y}</title></circle>)}
    {series.map(([name,ys],k)=><polyline key={name} strokeWidth="2.5" stroke={colors[k]} fill="none"
      points={ys.map((v,i)=>X(i)+","+Y(v)).join(" ")}/>)}
    {depths&&[p.selected,previous].map((idx,k)=>idx===undefined||(k===1&&idx===p.selected)?null:
      <g key={idx}>
        <line stroke="#54716c" strokeDasharray="4 3" x1={X(idx)} x2={X(idx)} y1="25" y2="176"/>
        {series.map(([name,ys],n)=><circle key={name} cx={X(idx)} cy={Y(ys[idx])} r="4.5"
          fill={k?"white":colors[n]} stroke={colors[n]} strokeWidth="2"><title>{name} {tick(ys[idx])}%</title></circle>)}
      </g>)}
  </svg>;
}
export const summary=(t:Trial,controls:Control[])=>[controls[0].label+" "+controls[0].options[t.i],
  controls[1].label+" "+controls[1].options[t.j],...Object.entries(t.metrics).map(([k,v])=>k+" "+v)].join(" · ");

export function Experiment({b,cite,onChange}:{b:Board;cite?:(v:string)=>void;onChange?:()=>void}){
  const [data,set]=useState<Practice>(),[error,fail]=useState(""),[busy,wait]=useState(false);
  const [i,x]=useState(0),[j,y]=useState(0),[retry,again]=useState(0);
  const teacher=b.user.role==="teacher";
  const panel=useRef<HTMLDivElement>(null);
  const [full,maximize]=useState(false);
  useEffect(()=>{
    const change=()=>maximize(!!panel.current&&document.fullscreenElement===panel.current);
    document.addEventListener("fullscreenchange",change);
    return ()=>document.removeEventListener("fullscreenchange",change);
  },[]);
  useEffect(()=>{
    let active=true;
    api<Practice>("practice?room="+b.room+"&ch="+b.ch).then(v=>{
      if(active){set(v);x(v.latest?.i??0);y(v.latest?.j??0);fail("");}
    }).catch(e=>{if(active)fail(message(e));});
    return ()=>{active=false;};
  },[b.room,b.ch,retry]);
  async function run(){
    if(!data||busy)return;
    wait(true);fail("");
    try{
      const res=await api<Result>("practice",{uid:b.user.id,room:b.room,ch:b.ch,i,j});
      if(teacher&&res.latest){
        res.history=[res.latest,...data.history.filter(t=>t.i!==i||t.j!==j)];
      }
      set({...data,...res});onChange?.();
    }catch(e){fail(message(e));}
    finally{wait(false);}
  }
  if(!data)return error?<div role="alert">{error}<button onClick={()=>again(retry+1)}>重试</button></div>:<small>加载交互实验…</small>;
  const {latest,controls,history}=data;
  const compare=latest&&history.find(t=>(t.i===latest.i)!==(t.j===latest.j));
  return <div ref={panel} className={ui.lab}>
    <div className={s.spread}><h3 className={s.row}><FlaskConical size={20}/>{data.title}</h3><small>{data.source}</small>
      {teacher&&document.fullscreenEnabled&&<button onClick={async()=>{
        try{if(full)await document.exitFullscreen();else await panel.current?.requestFullscreen();}
        catch{fail("当前浏览器不允许全屏，可在页面中继续演示。");}
      }}>{full?"退出全屏":"全屏演示"}</button>}
    </div>
    <p>{data.prompt}</p>
    <div className={ui.controls}>
      {controls.map((c,k)=><label key={k}>{c.label}
        <select disabled={busy} value={k?j:i} onChange={e=>(k?y:x)(Number(e.target.value))}>
          {c.options.map((v,idx)=><option key={idx} value={idx}>{v}</option>)}
        </select></label>)}
      <button disabled={busy} className={s.primary} onClick={run}><Play/>{busy?"计算中…":"运行实验"}</button>
    </div>
    {error&&<div role="alert">{error}</div>}
    <small role="status">{teacher?"教师演示 · 仅保留在当前页面":"自动保存到账号 · 相同参数合并"}　已运行 {history.length} 组参数</small>
    {latest&&<>
      <strong className={s.kicker}>{i!==latest.i||j!==latest.j?"参数已改，运行后更新下方结果":"本次结果"}　{controls[0].options[latest.i]} / {controls[1].options[latest.j]}</strong>
      <div className={ui.metrics}>{Object.entries(latest.metrics).map(([label,value])=>
        <div key={label}><small>{label}</small><b>{value}</b>{compare&&<small>对照　{compare.metrics[label]}</small>}</div>)}</div>
      {compare?<small>对照组　{controls[0].options[compare.i]} / {controls[1].options[compare.j]}　·　只改变了{controls[compare.i===latest.i?1:0].label}</small>:
        <small>保留一个参数，只改另一个参数再运行，即可对照。</small>}
      <div className={ui.plots}>{latest.plots.map(p=><figure key={p.title}><PlotView plot={p} previous={compare?.j}/><figcaption>{p.title}</figcaption></figure>)}</div>
      <div className={s.row}>
        {cite&&<button onClick={()=>cite([...(compare?[compare]:[]),latest].map(t=>summary(t,controls)).join("\n"))}><ChartNoAxesCombined/>引用{compare?"两组":"本次"}结果</button>}
        <details className={ui.history}><summary>实验记录（{history.length} 组）</summary>
          {history.map(t=><div key={t.i+"-"+t.j} className={s.line}><small>{summary(t,controls)}</small>
            <button disabled={busy} onClick={()=>{x(t.i);y(t.j);}}>载入参数</button></div>)}</details>
      </div>
    </>}
  </div>;
}
