"use client";
import {useEffect,useRef,useState} from 'react';
import {CircleUserRound,FolderOpen,LogOut,UserRoundCheck} from 'lucide-react';
import {api,message} from '@/app/course/api';
import {useAccount} from './AccountBoundary';
import css from './AccountMenu.module.css';

export default function AccountMenu({prepare,show}:{prepare:()=>Promise<void>;show:(tab:'profile'|'events')=>void}){
  const {user}=useAccount();
  const menu=useRef<HTMLDetailsElement>(null);
  const [busy,setBusy]=useState(false), [error,fail]=useState('');
  useEffect(()=>{
    const dismiss=(e:PointerEvent)=>{if(menu.current&&!menu.current.contains(e.target as Node))menu.current.open=false};
    document.addEventListener('pointerdown',dismiss);
    return ()=>document.removeEventListener('pointerdown',dismiss);
  },[]);
  async function logout(){
    setBusy(true);fail('');
    try{
      try{await prepare()}catch{
        if(!confirm('还有活动等待同步。现在退出会保留本账号在这台设备上的待同步记录。继续退出吗？'))return;
      }
      await api('logout',{});location.replace('/course');
    }catch(e){fail(message(e))}
    finally{setBusy(false)}
  }
  function close(){if(menu.current){menu.current.open=false;menu.current.querySelector('summary')?.focus()}}
  if(!user)return <a href="/course?returnTo=planet" className={css.login} title="登录后，可同步学生课堂与自主学习记录"><CircleUserRound size={19}/>登录</a>;
  return <details className={css.menu} ref={menu} onKeyDown={e=>{if(e.key==='Escape')close()}}>
    <summary aria-label="学习账号" title={user.name}><CircleUserRound size={20}/><span>{user.name}</span></summary>
    <section>
      <strong>{user.name}</strong>
      <small>{user.role==='student'?'学生':'教师'}账号已连接课程中心</small>
      <button onClick={()=>{close();show('profile')}}><UserRoundCheck size={17}/>我的知识画像</button>
      <button onClick={()=>{close();show('events')}}><FolderOpen size={17}/>统一学习档案</button>
      <button onClick={()=>void logout()} disabled={busy}><LogOut size={17}/>{busy?'正在退出…':'退出账号'}</button>
      {error&&<p role="alert">{error}</p>}
    </section>
  </details>;
}
