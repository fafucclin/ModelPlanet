import {pct,type Run} from "./lesson";
import s from "./lesson.module.css";

export function GrainPlate(){
  return <svg className={s.plate} viewBox="0 0 560 395" role="img" aria-label="小麦籽粒几何特征示意图，标有籽粒长度、宽度与沟槽">
    <defs>
      <radialGradient id="bran" cx=".36" cy=".34" r=".68">
        <stop stopColor="#fff2b1"/><stop offset=".52" stopColor="#ebb359"/><stop offset=".86" stopColor="#c38230"/><stop offset="1" stopColor="#734521"/>
      </radialGradient>
      <pattern id="grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0V28" fill="none" stroke="#79cebd" strokeOpacity=".15"/></pattern>
      <g id="grain">
        <path d="M0 -121 C-32 -125 -61 -78 -63 -8 S-42 115 -6 121 Q1 124 6 120 C46 110 65 38 60 -22 S38 -122 0 -121" fill="url(#bran)"/>
        {[-1,1].map(sign=><g key={sign} transform={`scale(${sign} 1)`}>
          {[0,1,2,3,4,5,6,7,8].map(n=><path key={n} d={`M${n*2} -109 Q${9+n*10} -22 ${n*4+8} 64 L${n*2} 109`} stroke="#874f20" opacity=".23" strokeWidth="1.4" fill="none"/>)}
        </g>)}
        <path d="M-4 -112 C-20 -61 7 24 -2 109 Q13 78 5 9 Q-5 -52 -4 -112" fill="#7b461f"/>
        <path d="M-2 -109 Q-6 -49 6 16 Q12 74 -1 110" fill="none" stroke="#ffedb4" strokeWidth="3"/>
        <path d="M-35 89 Q-9 73 -6 118 Q-21 117 -35 89" fill="#fce4a7" opacity=".7"/>
      </g>
    </defs>
    <rect width="560" height="395" rx="22" fill="#0d3840"/><rect width="560" height="395" rx="22" fill="url(#grid)"/>
    <g fill="#daf6ee" fontSize="17"><text x="26" y="37">小麦籽粒测量示意</text><text x="530" y="37" textAnchor="end">UCI Seeds</text></g>
    <use href="#grain" transform="translate(230 190)"/>
    <path d="M150 69H112V311H150 M110 69H102 M110 311H102 M168 326V338H292V326 M236 156L340 98H405" fill="none" stroke="#97e1c6" strokeWidth="2"/>
    <circle cx="236" cy="156" r="5" fill="#fff"/>
    <g fill="#fff" fontSize="20"><text x="31" y="196">籽粒长</text><text x="201" y="369">籽粒宽</text><text x="413" y="105">沟槽</text></g>
    <g transform="translate(405 233) rotate(19) scale(.52 .65)"><use href="#grain"/></g>
    <g transform="translate(481 259) rotate(19) scale(.41 .5)"><use href="#grain"/></g>
    <text x="530" y="368" fill="#bde9da" fontSize="16" textAnchor="end">示意图，非原始影像</text>
  </svg>
}

export function Curve({runs,depth}:{runs:Run[];depth:number}){
  const x=(d:number)=>64+(d-1)*75,y=(n:number)=>30+(1-n)*610;
  return <div>
    <div className={s.legend}><span>━ 训练准确率</span><span>┄ 验证准确率</span></div>
    <svg viewBox="0 0 630 332" className={s.chart} role="img" aria-label={runs.map(v=>`深度上限${v.limit}，训练${pct(v.train)}，验证${pct(v.val)}`).join("。")}>
      {[.6,.7,.8,.9,1].map(n=><g key={n}>
        <text x="52" y={y(n)+6} textAnchor="end">{Math.round(n*100)}%</text>
        <path stroke="#cedbd8" d={`M64 ${y(n)} H590`}/>
      </g>)}
      <rect x={x(depth)-18} y={10} width="36" height="276" rx="8" fill="#d4eae4"/>
      {runs.map(r=><text key={r.limit} x={x(r.limit)} y="308" textAnchor="middle" fontWeight={r.limit===depth?800:400}>{r.limit}</text>)}
      {(["train","val"] as const).map(k=><g key={k} stroke={k==="train"?"#265bb4":"#ac4714"} strokeWidth="4">
        <polyline points={runs.map(r=>x(r.limit)+","+y(r[k])).join(" ")} fill="none" strokeDasharray={k==="val"?"9 5":undefined}/>
        {runs.map(r=><circle key={r.limit} cx={x(r.limit)} cy={y(r[k])} r={r.limit===depth?8:5} fill="white"/>)}
      </g>)}
    </svg>
  </div>
}

export function PathView({run,index}:{run:Run;index:number}){
  const sample=run.samples[index];
  return <div className={s.path}>
    <div className={s.pathHeading}><strong>样本 #{sample.row}</strong><span>实测标签 {sample.actual}</span></div>
    {sample.nodes.map((n,i)=><div key={i} className={s.node}>
      <span>{i===sample.nodes.length-1?"叶":i+1}</span>
      {n.label?<b>{n.label}　{n.value} {n.direction} {n.threshold}</b>:<b>预测 {sample.predicted} · {sample.actual===sample.predicted?"判对":"误判"}</b>}
      <small>{n.n} 粒训练样本</small>
    </div>)}
  </div>
}

export function Results({a,b}:{a:Run;b:Run}){
  return <table className={s.results}>
    <thead><tr><th>模型</th><th>训练</th><th>验证</th><th>判对</th></tr></thead>
    <tbody>{[a,b].map((r,i)=><tr key={i}><th>{i?"B":"A"} · 上限 {r.limit}</th><td>{pct(r.train)}</td><td>{pct(r.val)}</td><td>{r.hits}/42</td></tr>)}</tbody>
  </table>
}
