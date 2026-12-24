import {accountHeaders,announceAccountChange,signedIn} from "@/lib/account-scope";
import type {Activity} from "./interaction";

export type User={id:number;role:"teacher"|"student";login:string;name:string};
export type Member=User & {trials:number;vote:number|null;note:string|null;answer:number|null;completed:number;lab:number|null;updated:number|null};
export type Work={vote:number|null;answer:number|null;note:string;revision:number};
export type Lesson={number:number;title:string;case:string;goal:string;poll:string;choices:string[];activity:string;question:string;options:string[];correct?:number;feedback?:string};
export type Board={
 interaction?:Activity|null;
 ai_notice:string;
 recent?:{room:number;ch:number;lab:number};
 user:User; rooms:{id:number;name:string;live:number|null}[]; room:number;code:string;
 plans:{ch:number;title:string;published:number;task:string;progress?:string}[];
 ch:number;live:number|null;stage:number;message:string;lesson?:Lesson;members:Member[];work:Work;
};
export type Command=(action:string,params?:{member?:number;stage?:number;text?:string})=>Promise<boolean>;
export class Failure extends Error{
  constructor(public status:number,message:string){super(message);}
}
export async function api<T>(path:string,body?:unknown):Promise<T>{
  const res=await fetch("/api/course/"+path,{method:body?"POST":"GET",cache:"no-store",
    headers:{...accountHeaders(),...(body?{"Content-Type":"application/json","X-Course-Action":"1"}:{})},
    body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(["evaluate","interactions/generate","interactions/analyze"].includes(path)?150000:30000)});
  const data=await res.json();
  if((res.status===401&&signedIn())||(res.status===409&&/账号.*(变化|切换)/.test(String(data.detail))))window.dispatchEvent(new Event("mp-session-expired"));
  if(!res.ok)throw new Failure(res.status,typeof data.detail==="string"?data.detail:path.startsWith("interactions/")?"请检查题目、选项和作答格式。":"请检查输入格式。账号为 3–40 位英文、数字或 . _ -，密码至少 8 位。");
  if(path==="auth"||path==="logout")announceAccountChange();
  return data;
}
export const message=(e:unknown)=>e instanceof Failure?e.message:"连接中断，请检查服务后重试。";
export const phases=["导入","投票","探究","离堂题","讲评"];
export const sequence=["A","B","C"];
