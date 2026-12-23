"use client";
import {createContext,useContext,useEffect,useState,type ReactNode} from 'react';
import {usePathname} from 'next/navigation';
import {changeKey,setSession,type Session} from '@/lib/account-scope';

const Account=createContext<Session>({user:null,local:false});
export const useAccount=()=>useContext(Account);

export default function AccountBoundary({children}:{children:ReactNode}){
  const path=usePathname();
  // Don't attach account state to anonymous live polls or expose an identity on a projection.
  const separate=path==='/student'||path==='/teacher';
  const [session,ready]=useState<Session|null>(null);
  const [failed,fail]=useState(false);
  useEffect(()=>{
    if(separate)return;
    let live=true,pending=false,initial:Session|undefined,timer:number|undefined;
    const reset=()=>{if(live)location.reload()};
    const onStorage=(e:StorageEvent)=>{if(e.key===changeKey)void verify()};
    async function verify(){
      if(!live||pending)return;
      pending=true;
      try{
        const response=await fetch('/api/course/session',{cache:'no-store',signal:AbortSignal.timeout(12000)});
        if(!response.ok)throw Error();
        const next:Session=await response.json();
        if(!live)return;
        if((initial?.user||!next.local)&&!next.user&&path!=='/course'){location.replace('/course');return}
        if(initial&&initial.user?.scope!==next.user?.scope){reset();return}
        if(!initial){initial=next;setSession(next);ready(next);fail(false)}
        if(next.user){
          window.clearTimeout(timer);
          timer=window.setTimeout(verify,Math.max(2000,next.user.expires*1000-Date.now()+300));
        }
      }catch{if(live&&!initial)fail(true)}
      finally{pending=false}
    }
    const back=(e:PageTransitionEvent)=>{if(e.persisted)reset()};
    void verify();
    window.addEventListener('storage',onStorage);
    window.addEventListener('focus',verify);
    window.addEventListener('pageshow',back);
    window.addEventListener('mp-session-expired',verify);
    return ()=>{live=false;window.clearTimeout(timer);window.removeEventListener('focus',verify);
      window.removeEventListener('storage',onStorage);window.removeEventListener('pageshow',back);
      window.removeEventListener('mp-session-expired',verify)};
  },[separate,path]);
  if(separate)return children;
  if(!session)return <main style={{padding:'12vh 8vw'}} role="status"><h1>模力星球</h1>
    {failed?<><p>暂时无法连接学习档案，请检查课程服务。</p><button onClick={()=>location.reload()}>重新连接</button></>:<p>正在连接学习档案…</p>}
  </main>;
  return <Account.Provider value={session}>{children}</Account.Provider>;
}
