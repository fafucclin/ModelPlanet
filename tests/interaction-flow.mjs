// Use only isolated QA servers with AI disabled and disposable class/personal stores.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdir} from "node:fs/promises";
import {chromium} from "playwright";
import {createServer} from "node:http";
import next from "next";

const web="http://127.0.0.1:3205",lan="http://127.0.0.1:3215";
const root="artifacts/local/interaction-ui";
await mkdir(root,{recursive:true});
// Optionally serve the compiled UI inside this test, restricted to loopback.
let server,app;
if(process.env.FITLAB_QA_WEB==="1"){
  process.env.FITLAB_API_ORIGIN="http://127.0.0.1:8205";
  app=next({dev:false,hostname:"127.0.0.1",port:3205});
  await app.prepare();
  server=createServer(app.getRequestHandler());
  await new Promise((resolve,reject)=>server.once("error",reject).listen(3205,"127.0.0.1",resolve));
}
const browser=await chromium.launch({channel:"chrome"});
const pages=[],errors=[],pwd=randomUUID(),suffix=pwd.slice(0,7);
const page=async(width=1440)=>{
  const p=await browser.newPage({viewport:{width,height:895}});
  p.on("pageerror",e=>errors.push(e.message));
  p.on("dialog",d=>d.accept());
  p.setDefaultTimeout(14500);
  pages.push(p);return p;
};
const api=async(p,path,data)=>{
  const res=await p.request.fetch((p===pages[0]?web:lan)+"/api/course/"+path,
    data?{method:"POST",headers:{"X-Course-Action":"1"},data}:{});
  assert.equal(res.status(),200,path+" "+res.status());
  return res.json();
};
const btn=(p,name)=>p.getByRole("button",{name,exact:true});
const click=(p,name)=>btn(p,name).click();
const sheet=p=>p.locator("dialog[open]");
const see=(p,text)=>p.getByText(text,{exact:false}).first().waitFor();
const snap=async(p,name)=>{
  await p.waitForTimeout(220);
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&
      [...document.querySelectorAll("dialog[open]")].every(d=>d.scrollWidth<=d.clientWidth+1)),name+" width");
  await p.screenshot({path:root+"/"+name+".png"});
};
try{
  const t=await page(),a=await page(390),b=await page(1230),c=await page(420);
  const fresh=(await api(t,"status")).setup;
  assert(fresh||process.env.FITLAB_QA_OWNER,"Start with an empty QA database.");
  await api(t,"auth",{mode:fresh?"setup":"login",name:"演练教师",login:"owner",password:fresh?pwd:process.env.FITLAB_QA_OWNER});
  const uid=(await api(t,"board")).user.id;
  const {room}=await api(t,"control",{uid,action:"create",text:"智慧农业 · 随堂研讨"});
  const link="/course?room="+room+"&ch=6";
  const {code,ai_notice}=await api(t,"board?room="+room);
  assert(ai_notice,"Use a QA server with AI disabled.");
  const keys=[];
  for(const [i,p] of [a,b,c].entries()){
    await api(p,"auth",{mode:"register",login:"demo"+suffix+i,name:["陈同学","李同学","郑同学"][i],code,password:pwd});
    keys.push({room,ch:6,uid:(await api(p,"board")).user.id});
  }
  await t.goto(web+link);
  await click(t,"开始授课");await btn(t,"结束授课").waitFor();
  await t.getByRole("button",{name:/3\s+探究/}).click();
  await Promise.all([a.goto(lan+link),b.goto(lan+link),c.goto(lan+link+"&lab=1")]);
  await btn(c,"返回第 6 章").waitFor();
  await btn(a,"我的互动记录").waitFor();
  await snap(t,"toolbar");
  for(const j of [3,7])await api(a,"practice",{...keys[0],i:0,j});
  await click(t,"小模智能出题");
  await t.getByLabel("出题类型").selectOption("boolean");
  await t.getByLabel("出题要求").fill("结合刚才的实验，出一道过拟合判断题");
  await click(t,"生成草稿");
  await see(sheet(t),"本地规则");
  const stem=await t.getByLabel("第 1 题题干").inputValue();
  assert.match(stem,/训练准确率/);
  await t.getByLabel("活动标题").fill("怎样选择合适的树深？");
  await snap(t,"generated");
  await click(t,"预览");await see(sheet(t),"学生视角预览");
  await click(t,"发布互动");await btn(t,"查看统计").waitFor();
  const live=(await api(t,"board?room="+room)).interaction;
  const answer=live.questions[0].correct[0];
  await Promise.all([a,b,c].map(p=>see(sheet(p),"怎样选择合适的树深")));
  await snap(a,"mobile-quiz");await snap(c,"lab-quiz");
  for(const [i,p] of [a,b,c].entries()){
    await sheet(p).getByRole("radio").nth(i===0?1-answer:answer).check();
    if(i===0){
      await click(p,"关闭课堂互动");await click(p,"随堂测验 · 进行中");
      assert(await sheet(p).getByRole("radio").nth(1-answer).isChecked());
    }
    await click(p,"提交作答");await see(sheet(p),"老师结束本轮");
    assert(!(await sheet(p).innerText()).includes("参考答案"));
  }
  await see(t,"已提交 3 份");await click(t,"查看统计");await see(sheet(t),"66.7%");
  await snap(t,"stats");
  await click(sheet(t),"结束互动");await see(sheet(t),"已结束");
  await see(sheet(a),"答对 0 / 1");await see(sheet(b),"答对 1 / 1");await see(sheet(c),"答对 1 / 1");
  await snap(a,"review");await click(t,"分析本轮");await click(t,"开始分析");
  await see(sheet(t),"66.7%");await snap(t,"analysis");
  const question=(await sheet(t).locator("p").filter({hasText:"课堂追问"}).innerText()).replace(/^课堂追问\s*/,"");
  assert.match(question,/^[^？?。；\n]{1,35}[？?]$/);
  await click(t,"用这句提问");assert.equal(await t.getByLabel("第 1 题题干").inputValue(),question);
  await click(t,"关闭互动窗口");await click(t,"小模智能分析");await click(t,"开始分析");
  await click(t,"据此出题");assert.equal(await t.getByLabel("出题类型").inputValue(),"text");
  const requirement=await t.getByLabel("出题要求").inputValue();
  assert(requirement.includes(question)&&!requirement.includes("66.7%"));
  const pending=t.waitForRequest(r=>r.url().endsWith("/interactions/generate"));
  await click(t,"生成草稿");assert.equal((await pending).postDataJSON().id,live.id);
  assert.match(await t.getByLabel("第 1 题题干").inputValue(),/^[^？?。；\n]{1,35}[？?]$/);
  await click(t,"关闭互动窗口");await click(t,"小模智能出题");
  assert.equal(await t.getByLabel("出题要求").inputValue(),"");
  await click(t,"关闭互动窗口");
  for(const p of [a,b,c])await click(p,"关闭课堂互动");
  console.log("Generated question, class, lab, marking, analysis ok");
  await click(t,"问卷调查");await t.getByLabel("匿名问卷").check();
  await t.getByLabel("第 1 题题干").fill("希望下节课复习哪一部分？");
  await t.getByLabel("第 1 题选项 A").fill("过拟合");await t.getByLabel("第 1 题选项 B").fill("验证集");
  await click(t,"添加题目");await t.getByLabel("第 2 题题型").selectOption("text");
  await t.getByLabel("第 2 题题干").fill("你还有什么困惑？");
  await click(t,"发布互动");
  for(const p of [a,b,c]){
    await sheet(p).getByRole("radio").first().check();
    await sheet(p).getByLabel("第 2 题回答").fill("验证集如何选取？");
    await click(p,"提交匿名问卷");await see(sheet(p),"匿名问卷已提交");
    await click(p,"关闭课堂互动");
  }
  await see(t,"已提交 3 份");await click(t,"查看统计");await see(sheet(t),"为保护匿名");
  assert(!(await sheet(t).innerText()).includes("验证集如何选取"));
  await click(sheet(t),"结束互动");await see(sheet(t),"匿名答卷");
  await sheet(t).locator("summary").click();
  assert(!(await sheet(t).innerText()).includes("陈同学"));await snap(t,"anonymous");
  await click(t,"关闭互动窗口");
  console.log("Anonymous survey ok");
  await click(t,"课堂反馈");await click(t,"发布互动");
  await sheet(a).getByRole("radio").last().check();await click(a,"提交作答");
  await see(sheet(a),"已提交");await click(a,"关闭课堂互动");await click(t,"结束互动");
  await see(sheet(t),"有疑问");await click(t,"关闭互动窗口");
  await click(t,"随机点名");await click(t,"开始点名");await see(sheet(a),"请分享你的判断依据");
  await click(a,"关闭课堂互动");await click(t,"结束互动");await see(sheet(t),"口头回答");await click(t,"关闭互动窗口");
  await click(t,"成果分析");await see(sheet(t),"实名提交 4 人次");await see(sheet(t),"2 / 3 题次");
  await click(t,"关闭窗口");
  const portfolio=await api(a,"portfolio");
  assert.equal(portfolio.totals.interactions,2);assert.equal(portfolio.totals.quizItems,1);
  assert.equal(portfolio.totals.quizCorrect,0);
  const quiz=portfolio.timeline.find(v=>v.href.endsWith("activity="+live.id));
  assert(quiz);await click(a,"知识画像");await see(a,"查看互动记录");await snap(a,"portrait");
  await click(a,"查看互动记录");await see(a,"怎样选择合适的树深");
  await a.locator('a[href$="activity='+live.id+'"]').first().click();
  await see(sheet(a),"答对 0 / 1");
  await click(t,"结束授课");await btn(t,"开始授课").waitFor();
  await b.goto(lan+"/#classroom/learning/trees");await click(b,"统一学习档案");
  await see(b,"查看互动记录");await click(b,"查看互动记录");
  await b.locator('a[href$="activity='+live.id+'"]').first().click();
  await see(sheet(b),"答对 1 / 1");
  assert.deepEqual(errors,[]);
  console.log("Feedback, random draw, profile and review jump ok");
} catch(e) {
  for(const [i,p] of pages.entries()){
    await p.screenshot({path:root+"/failure-"+i+".png"}).catch(()=>{});
    console.error(i,((await p.locator("body").innerText().catch(()=>"")).slice(0,400)));
  }
  console.error(errors);throw e;
} finally {
  await browser.close();
  if(server){server.close();server.closeAllConnections();await app.close();}
}
