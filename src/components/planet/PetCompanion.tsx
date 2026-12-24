"use client";
import {useEffect,useRef,useState} from 'react';
import {ArrowRight,ArrowLeftRight,GripHorizontal,BookOpen,Check,ChevronDown,Copy,HandHeart,Orbit,History,LoaderCircle,MessageCircle,Plus,Send,Settings2,Sparkles,Star,X} from 'lucide-react';
import {api} from '@/lib/experiment';
import {floatingPosition} from '@/lib/companion';
import {scopedKey,randomId} from '@/lib/account-scope';
import styles from './PetCompanion.module.css';
import type {CompanionPreferences,PetAction,PetContext,PetMessage} from '@/lib/companion';
import PetAvatar,{type PetMood} from './PetAvatar';

function AnswerText({text}:{text:string}){return <div className="pp-pet-answer-text">{text.split(/(```[\s\S]*?```)/g).filter(Boolean).map((part,i)=>part.startsWith('```')?<pre key={i}><code>{part.replace(/^```[^\n]*\n?|```$/g,'')}</code></pre>:<p key={i}>{part.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((s,j)=>s.startsWith('**')?<strong key={j}>{s.slice(2,-2)}</strong>:s.startsWith('`')?<code key={j}>{s.slice(1,-1)}</code>:s)}</p>)}</div>;}
export default function PetCompanion({signedIn=false,open,onOpen,preferences,context,aiNotice,training,onAction,onSettings,onShare}:{signedIn?:boolean;onShare:(v:boolean)=>void;open:boolean;onOpen:(v:boolean)=>void;preferences:CompanionPreferences;context:PetContext;aiNotice?:string;training:boolean;onAction:(a:PetAction)=>void;onSettings:()=>void}){
 const [expanded,setExpanded]=useState(false);
 const [sharePortfolio,setSharePortfolio]=useState(false);
 const [side,setSide]=useState<'left'|'right'>('right'),[position,setPosition]=useState<{x:number;y:number}|null>(null);const drag=useRef<{id:number;x:number;y:number;px:number;py:number}|null>(null);
 const [mood,setMood]=useState<PetMood>('idle'),[notice,setNotice]=useState(''),[question,setQuestion]=useState(''),[session,setSession]=useState(''),[messages,setMessages]=useState<PetMessage[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[sessions,setSessions]=useState<{id:string;title:string;count:number}[]>([]),[showHistory,setShowHistory]=useState(false),[reduced,setReduced]=useState(false),[visible,setVisible]=useState(true),[copyId,setCopyId]=useState(''),[compact,setCompact]=useState(false);
 const panelRef=useRef<HTMLElement|null>(null);
 const control=useRef<AbortController|null>(null),ticket=useRef(0),input=useRef<HTMLTextAreaElement|null>(null),launcher=useRef<HTMLButtonElement|null>(null),thread=useRef<HTMLDivElement|null>(null),poseTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>{const resize=()=>setPosition(null);window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize);},[]);
 function move(x:number,y:number){const r=panelRef.current?.getBoundingClientRect();if(r)setPosition(floatingPosition(x,y,r.width,r.height,document.documentElement.clientWidth,document.documentElement.clientHeight));}
 const dragHandle=!compact?{role:'button',tabIndex:0,'aria-label':'移动小模浮窗，方向键可调整位置','aria-description':'双击或按回车切换阅读高度',title:'拖动移动，双击或回车展开阅读',onDoubleClick:()=>{setPosition(null);setExpanded(v=>!v);},onPointerDown:(e:React.PointerEvent<HTMLDivElement>)=>{if(e.button!==0)return;const r=panelRef.current!.getBoundingClientRect();drag.current={id:e.pointerId,x:r.x,y:r.y,px:e.clientX,py:e.clientY};e.currentTarget.setPointerCapture(e.pointerId);},onPointerMove:(e:React.PointerEvent<HTMLDivElement>)=>{const d=drag.current;if(d?.id===e.pointerId)move(d.x+e.clientX-d.px,d.y+e.clientY-d.py);},onPointerUp:(e:React.PointerEvent<HTMLDivElement>)=>{drag.current=null;if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);},onPointerCancel:()=>{drag.current=null;},onKeyDown:(e:React.KeyboardEvent<HTMLDivElement>)=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setPosition(null);setExpanded(v=>!v);return;}if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();const r=panelRef.current!.getBoundingClientRect();move(r.x+(e.key==='ArrowLeft'?-24:e.key==='ArrowRight'?24:0),r.y+(e.key==='ArrowUp'?-24:e.key==='ArrowDown'?24:0));}}:{};
 const motion=preferences.motion&&!preferences.quiet&&!reduced&&visible;
 useEffect(()=>{const query=matchMedia('(max-width:760px)');const update=()=>setCompact(query.matches);update();query.addEventListener('change',update);return()=>query.removeEventListener('change',update);},[]);
 useEffect(()=>{if(!open||!compact)return;const topbar=launcher.current?.closest('.pp-topbar');const course=launcher.current?.closest('[data-course-assistant]');
 const others=course?.parentElement?Array.from(course.parentElement.children).filter(e=>e!==course&&e.matches('div,main,section,header,aside,nav,button')):[];
 const blocked=[...others,document.getElementById('planet-content'),document.querySelector('.pp-sidebar'),...Array.from(topbar?.children||[]).filter(e=>!e.classList.contains('pp-pet-anchor'))].filter((e):e is HTMLElement=>e instanceof HTMLElement);const prior=blocked.map(e=>[e,e.inert] as const);for(const e of blocked)e.inert=true;const overflow=document.body.style.overflow;document.body.style.overflow='hidden';return()=>{for(const [e,value]of prior)e.inert=value;document.body.style.overflow=overflow;};},[open,compact]);
 useEffect(()=>{const media=matchMedia('(prefers-reduced-motion: reduce)');const update=()=>setReduced(media.matches);update();media.addEventListener('change',update);const view=()=>setVisible(!document.hidden);document.addEventListener('visibilitychange',view);return()=>{media.removeEventListener('change',update);document.removeEventListener('visibilitychange',view);};},[]);
 // Restore only this account's current thread. New devices can pick up the
 // most recent saved session without sharing any chat with the model.
 useEffect(()=>{
  return ()=>{control.current?.abort();if(poseTimer.current)clearTimeout(poseTimer.current);};
 },[]);
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController(),n=ticket.current;
  if(!preferences.save_history)return;
  async function restore(){
   let key=session;
   if(!key)try{key=localStorage.getItem(scopedKey('modelplanet-pet-session-v1'))||'';}catch{}
   const pending=()=>!controller.signal.aborted&&ticket.current===n;
   if(!/^[0-9a-f]{32}$/.test(key)&&signedIn){
    const saved=await api<typeof sessions>('/pet/sessions',undefined,controller.signal);
    if(!pending())return;
    key=saved[0]?.id||'';
   }
   if(!/^[0-9a-f]{32}$/.test(key))key=randomId();
   if(session!==key){setSession(key);return;}
   try{localStorage.setItem(scopedKey('modelplanet-pet-session-v1'),key);}catch{}
   if(!busy){
    const values=await api<PetMessage[]>('/pet/sessions/'+key,undefined,controller.signal);
    if(pending())setMessages(values);
   }
  }
  void restore().catch(e=>{
   if(!controller.signal.aborted&&ticket.current===n){setError(e.message);if(!session)setSession(randomId());}
  });
  return ()=>controller.abort();
 },[open,session,preferences.save_history,signedIn]);
 useEffect(()=>{
  ticket.current++;control.current?.abort();setBusy(false);setMessages([]);setShowHistory(false);setSessions([]);
  setSession(preferences.save_history?'':randomId());
 },[preferences.save_history,signedIn]);
 useEffect(()=>{setSharePortfolio(false);},[open,context.room,context.chapter,context.view]);
 useEffect(()=>{if(open){if(poseTimer.current)clearTimeout(poseTimer.current);setMood('wave');poseTimer.current=setTimeout(()=>setMood('idle'),1600);const t=setTimeout(()=>input.current?.focus({preventScroll:true}),80);const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){onOpen(false);launcher.current?.focus();}};document.addEventListener('keydown',escape);return()=>{clearTimeout(t);document.removeEventListener('keydown',escape);};}setMood('idle');},[open]);
 useEffect(()=>{if(!open&&motion){const timer=setTimeout(()=>setMood('sleep'),45000);return()=>clearTimeout(timer);}},[open,motion,notice]);
 useEffect(()=>{const area=thread.current;if(!area)return;const turn=messages.at(-1)?.answer?area.querySelector('.pp-pet-turn:last-child'):null;area.scrollTo({top:turn?area.scrollTop+turn.getBoundingClientRect().top-area.getBoundingClientRect().top-8:area.scrollHeight,behavior:'instant'});},[messages,busy]);
 async function send(text=question,guidanceOnly=false){if(!text.trim()||busy||!session)return;if(!guidanceOnly)setQuestion('');setError('');setShowHistory(false);setBusy(true);setMood('thinking');const id=randomId(),n=++ticket.current;control.current?.abort();control.current=new AbortController();const pending:PetMessage={id,session_id:session,question:text.trim(),answer:null,state:'running',created_at:new Date().toISOString(),context_label:preferences.share_context?'正在核对当前页面':'不共享页面'};setMessages(v=>[...v,pending]);
  try{const response=await api<PetMessage>('/pet/ask',{id,session_id:session,question:text.trim(),context,share_context:preferences.share_context,share_portfolio:signedIn&&!guidanceOnly&&sharePortfolio,guidance_only:guidanceOnly,save_history:preferences.save_history,answer_style:preferences.answer_style,recent:preferences.save_history||signedIn?[]:messages.filter(m=>m.answer).slice(-5).map(m=>({question:m.question,answer:m.answer!}))},control.current.signal);if(n===ticket.current){setMessages(v=>v.map(m=>m.id===id?response:m));setMood('happy');if(poseTimer.current)clearTimeout(poseTimer.current);poseTimer.current=setTimeout(()=>setMood('idle'),1800);}}
  catch(e){if(n===ticket.current){setMessages(v=>v.map(m=>m.id===id?{...m,state:'failed'}:m));if(!guidanceOnly)setQuestion(text);if((e as Error).name!=='AbortError')setError((e as Error).message);else setNotice('已停止等待，可以调整问题后再问。');setMood('idle');}}
  finally{if(n===ticket.current){setBusy(false);if(!guidanceOnly)setSharePortfolio(false);}}
 }
 function newSession(){setSharePortfolio(false);ticket.current++;control.current?.abort();setBusy(false);setMessages([]);setError('');setQuestion('');setSession(randomId());setShowHistory(false);setMood('wave');}
 function interact(action:PetMood,text:string){if(poseTimer.current)clearTimeout(poseTimer.current);setMood(action);setNotice(text);poseTimer.current=setTimeout(()=>{setMood('idle');setNotice('');},2600);}
 const activeMood=busy?'thinking':training&&!open?'thinking':mood;
 const prompts=context.view==='course'?['如何设计一组公平的对照实验？','什么是过拟合？']:['workbench','model-mechanism'].includes(context.view)&&context.run_id?['怎样理解这次验证表现？','下一步如何做受控实验？']:context.view==='learning'&&context.lesson_id?['这节课的关键概念是什么？','给我一个生活中的例子']:['什么是机器学习？','过拟合是什么？'];
 return <div className="pp-pet-anchor"><button ref={launcher} className="pp-pet-launcher" aria-label="和小模聊聊" aria-expanded={open} onClick={()=>{onOpen(!open);if(!open)setMood('wave');}}><PetAvatar mood={activeMood} motion={motion}/><span>小模 · 随时问我</span></button>
 {open&&<section ref={panelRef} className={"pp-pet-panel "+(signedIn?styles.signedPanel:"")} data-side={compact?'right':side} data-expanded={!compact&&expanded} style={!compact&&position?{left:position.x,top:position.y,right:'auto',bottom:'auto'}:undefined} role="dialog" aria-label="小模学习助手" aria-modal={compact} onKeyDown={e=>{if(e.key!=='Tab'||!compact)return;const controls=Array.from(panelRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled),textarea:not(:disabled),input:not(:disabled),summary,select:not(:disabled)')||[]).filter(x=>x.getBoundingClientRect().height>0);const first=controls[0],last=controls.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}}><header><div className="pp-pet-panel-avatar"><PetAvatar mood={activeMood} motion={motion}/></div><div className="pp-pet-drag-handle" {...dragHandle}><h2>小模{!compact&&<GripHorizontal size={15} aria-hidden="true"/>}</h2><p>{aiNotice===undefined?'检查连接中':aiNotice||'DeepSeek学习伙伴'}</p></div>{!compact&&<button className="pp-pet-icon-button" aria-label={side==='right'?'移到左侧':'移到右侧'} title="移动问答浮窗" onClick={()=>{setPosition(null);setSide(s=>s==='right'?'left':'right');}}><ArrowLeftRight size={18}/></button>}<button className="pp-pet-icon-button" aria-label="新开问答" onClick={newSession}><Plus size={20}/></button><button className="pp-pet-icon-button" aria-label="关闭小模问答" onClick={()=>{onOpen(false);launcher.current?.focus();}}><X size={20}/></button></header>
 <div className="pp-pet-tools">
 {signedIn?<button type="button" disabled={busy||!session} title="在本地查看两个空间的学习进度和下一步建议" onClick={()=>void send('结合自主学习和课堂进度，接下来该做什么？',true)}><Sparkles size={17}/>接续学习</button>:<>
 <button aria-label="轻触星球" onClick={()=>interact('happy','被你轻轻点亮啦，一起探索下一站。')}><Sparkles size={17}/>轻触</button><button aria-label="投喂星光" onClick={()=>interact('feed','收到了星光，轨道也亮起来了。')}><Star size={17}/>喂星光</button><button aria-label="卫星绕行" onClick={()=>interact('orbit','让卫星转一转，再回到你的问题。')}><Orbit size={17}/>绕轨道</button></>}
 <button aria-label="小模问答历史" disabled={busy||!preferences.save_history} onClick={()=>{setShowHistory(v=>!v);if(!showHistory){const n=ticket.current;void api<typeof sessions>('/pet/sessions').then(v=>{if(n===ticket.current)setSessions(v);}).catch(e=>{if(n===ticket.current)setError(e.message);});}}}><History size={18}/></button><button aria-label="小模设置" onClick={()=>{onOpen(false);onSettings();}}><Settings2 size={18}/></button></div>
 {notice&&<p className="pp-pet-interaction" role="status">{notice}</p>}
 {showHistory&&<div className="pp-pet-history"><strong>{signedIn?'本账号问答':'本机问答'}</strong>{sessions.length?sessions.map(s=><button key={s.id} onClick={()=>{ticket.current++;control.current?.abort();setBusy(false);if(s.id!==session)setMessages([]);setSharePortfolio(false);setSession(s.id);setShowHistory(false);}}><span>{s.title}</span><small>{s.count}次提问</small></button>):<p>保存问答开启后，会在这里找到对话。</p>}</div>}
 <div className="pp-pet-thread" ref={thread} role="log" aria-live="polite" aria-relevant="additions">{!messages.length&&<div className="pp-pet-welcome"><BookOpen size={26}/><h3>卡在哪里，我们一起看。</h3><p>{signedIn?'点“接续学习”，从本账号的课堂记录和自主实验中找出下一步。这个操作只在平台内完成。':'可以问概念，也可以打开课题或实验后，结合当前摘要一起分析。'}</p><div>{prompts.map(p=><button key={p} disabled={busy||!session} onClick={()=>void send(p)}>{p}<ArrowRight size={16}/></button>)}</div></div>}{messages.map(m=><article className="pp-pet-turn" key={m.id}><div className="pp-pet-question"><span>你</span><p>{m.question}</p></div>{m.answer?<div className="pp-pet-answer"><span>小模 <small>{m.mode==='online'?'DeepSeek回答':m.mode==='guided'?'思路引导':'本地提示'}</small></span>{m.notice&&<p className="pp-pet-notice">{m.notice}</p>}<AnswerText text={m.answer}/>{!!m.actions?.length&&<div className="pp-pet-actions">{m.actions.map(a=><button key={a.type+a.id} onClick={()=>{onOpen(false);if(a.type==='classification')location.assign('/#classroom/classification');else if(a.type==='course'){location.assign('/course?room='+encodeURIComponent(a.room)+'&ch='+encodeURIComponent(a.id)+(a.activity?'&activity='+encodeURIComponent(a.activity):''));}else onAction(a);}}>{a.label}<ArrowRight size={16}/></button>)}</div>}<div className="pp-pet-answer-footer"><button aria-label="复制小模回答" onClick={()=>void navigator.clipboard.writeText(m.answer!).then(()=>{setCopyId(m.id);setTimeout(()=>setCopyId(''),1500);}).catch(()=>setError('复制未完成，可以选中文字复制。'))}>{copyId===m.id?<Check size={16}/>:<Copy size={16}/>}</button><details><summary>回答信息</summary><p>{m.context_label} · 思考{m.reasoning_effort}{m.provider_effort&&m.provider_effort!==m.reasoning_effort?`（实际${m.provider_effort}）`:''}{m.usage?.total_tokens?` · ${m.usage.total_tokens} tokens`:''}</p></details></div></div>:m.state==='running'&&busy?<p className="pp-pet-thinking" role="status"><LoaderCircle size={18} className="spin"/>正在等待回答…</p>:<p className="pp-pet-notice">这次没有收到完整回答，可以重试。</p>}</article>)}</div>
 {error&&<p className="pp-pet-error" role="alert">{error}</p>}
 <form className="pp-pet-compose" onSubmit={e=>{e.preventDefault();void send();}}><section className={signedIn?styles.choices:undefined}>
 <label className="pp-pet-context-choice"><input type="checkbox" checked={preferences.share_context} disabled={busy} onChange={e=>onShare(e.target.checked)}/>{signedIn?'使用当前摘要':'使用当前课题或已完成实验摘要'}</label>
 {signedIn&&<><label className="pp-pet-context-choice"><input type="checkbox" checked={sharePortfolio} disabled={busy} onChange={e=>setSharePortfolio(e.target.checked)}/>本次结合跨空间进度</label>
 <small>在线时发送问题与勾选的摘要。跨空间进度含实名互动轮次和测验答对题数，不含作答原文和过往问答。</small></>}
 </section><div><textarea ref={input} aria-label="向小模提问" value={question} maxLength={1600} rows={2} onChange={e=>setQuestion(e.target.value)} placeholder="写下你想弄懂的问题…" onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/>{busy?<button type="button" aria-label="停止等待小模" onClick={()=>control.current?.abort()}><X size={20}/></button>:<button type="submit" aria-label="发送给小模" disabled={!question.trim()||!session}><Send size={20}/></button>}</div></form>
 </section>}
 </div>;
}
