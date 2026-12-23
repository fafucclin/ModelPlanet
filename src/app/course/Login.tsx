import {useState} from "react";
import {ArrowRight,BookOpen,GraduationCap} from "lucide-react";
import {course} from "@/components/wheat/lesson";
import {GrainPlate} from "@/components/wheat/Figures";
import {api,message} from "./api";
import s from "./course.module.css";

export function Login({setup,local,done}:{setup:boolean;local:boolean;done:()=>void}){
  const [mode,setMode]=useState(setup?"setup":"login");
  const [error,setError]=useState(""),[busy,setBusy]=useState(false);
  return <div className={s.login}>
    <div className={s.cover}>
      <span><BookOpen/> 模力星球　/　课程中心</span>
      <h1>{course}</h1>
      <p>13 章农业案例，从一粒种子的特征到温室控制决策。</p>
      <GrainPlate/>
    </div>
    <div className={s.auth}>
      <div className={s.row}><GraduationCap/><h2>{mode==="setup"?"设置首位教师":mode==="register"?"加入教学班":"登录课堂"}</h2></div>
      <p>{mode==="setup"?"首次使用，请在教师电脑上创建管理账号。":mode==="register"?"请使用教师提供的班级邀请码。":local?"教师和学生均可登录。":"学生专用入口，请用课堂账号登录。"}</p>
      <p>一个账号通用课堂和自主学习，实验记录与知识画像可在两处查看。</p>
      <form key={mode} className={s.stack} onSubmit={async e=>{
        e.preventDefault();setBusy(true);setError("");
        const fields=Object.fromEntries(new FormData(e.currentTarget));
        try{await api("auth",{...fields,mode});done();}catch(err){setError(message(err));}finally{setBusy(false);}
      }}>
        {mode!=="login"&&<label>显示名<input name="name" required maxLength={32} autoComplete="name"/></label>}
        <label>账号<input name="login" required minLength={3} maxLength={40} autoComplete="username" placeholder="英文、数字或 . _ -"/></label>
        <label>密码<input name="password" type="password" required minLength={8} maxLength={128} autoComplete={mode==="login"?"current-password":"new-password"} placeholder="至少 8 位，请使用独立密码"/></label>
        {mode==="register"&&<label>班级邀请码<input name="code" required maxLength={16}/></label>}
        {error&&<p role="alert">{error}</p>}
        <button className={s.primary} disabled={busy}>{busy?"正在验证…":mode==="setup"?"创建教师账号":mode==="register"?"注册并加入班级":"登录"}<ArrowRight/></button>
      </form>
      {!setup&&<button className={s.link} onClick={()=>{setMode(mode==="login"?"register":"login");setError("");}}>{mode==="login"?"学生首次注册":"已有账号，返回登录"}</button>}
      {local&&<a href="/">返回模力星球</a>}
    </div>
  </div>
}
