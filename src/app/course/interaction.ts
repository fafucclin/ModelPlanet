import {api,type Board} from "./api";
export type Kind="ask"|"poll"|"survey"|"quiz"|"draw"|"feedback";
export type Form="single"|"multiple"|"boolean"|"text";
export const forms:Record<Form,string>={single:"单选",multiple:"多选",boolean:"判断",text:"文字回答"};
export const letter=(i:number)=>String.fromCharCode(65+i);
export const labels:Record<Kind,string>={ask:"即时提问",poll:"快速投票",survey:"问卷调查",quiz:"随堂测验",draw:"随机点名",feedback:"课堂反馈"};
// prompt 1–500, options 2–8 unique strings of 1–120, boolean ["正确","错误"], text [].
// correct zero based indices only for quiz (multiple >=2), explanation <=500 for quiz or teacher-only ask notes.
export type Question={type:Form;prompt:string;options:string[];correct:number[];explanation:string};
// title 1–80. ask: 1 text. poll: 1 nontext. survey: 1–12 any. quiz: 1–12 nontext.
// draw: [] (title as oral question). feedback: 1 single choice. Only surveys may be anonymous.
export type Draft={kind:Kind;title:string;anonymous:boolean;questions:Question[]};
export type Answer=string|number[];
export type Stats={counts:number[];right:number|null;textCount:number;signals:Record<string,number>};
export type Entry={name:string;answers:Answer[];correct:number|null;total:number|null};
export type Summary={id:number;kind:Kind;title:string;anonymous:boolean;created:number;closed:number|null;submitted:number};
export type Activity=Draft & Summary & {
  picked:{name:string}|null; // draw only
  // teacher only. Anonymous survey counts and text released only after close with >=3 responses.
  sealed:boolean;stats:Stats[];entries:Entry[]; // anonymous entries have empty name, randomized order
  // student only. quiz key and score only when closed. no personal data returned for anonymous.
  responded:boolean;mine:Answer[]|null;correct:number|null;total:number|null;
};
export type Template=Draft & {id:number;updated:number;ch:number};
export type AIResult={mode:"deepseek"|"local";notice:string;model:string;content:string;followup?:string;usage?:unknown};
function base(b:Board){return {room:b.room,ch:b.ch,uid:b.user.id};}
function query(b:Board){return "?room="+b.room+"&ch="+b.ch;}
export const interactions={
  // Bank is teacher-wide across chapters. Pass id for update, omit for copy/new.
  bank:(b:Board)=>api<Template[]>("interactions/bank"+query(b)),
  save:(b:Board,draft:Draft,id?:number)=>api<Template>("interactions/save",{...base(b),draft,id}),
  remove:(b:Board,id:number)=>api<{ok:boolean}>("interactions/remove",{...base(b),id}),
  publish:(b:Board,draft:Draft)=>api<Activity>("interactions/publish",{...base(b),draft}),
  close:(b:Board,id:number)=>api<Activity>("interactions/close",{...base(b),id}),
  history:(b:Board)=>api<Summary[]>("interactions/history"+query(b)),
  detail:(b:Board,id:number)=>api<Activity>("interactions/detail"+query(b)+"&id="+id),
  submit:(b:Board,id:number,answers:Answer[])=>api<Activity>("interactions/submit",{...base(b),id,answers}),
  generate:(b:Board,prompt:string,form:Form,offline=false,id?:number)=>api<AIResult & {draft:Draft}>("interactions/generate",{...base(b),prompt,form,offline,id}),
  analyze:(b:Board,id?:number,offline=false)=>api<AIResult>("interactions/analyze",{...base(b),id,offline}),
};
