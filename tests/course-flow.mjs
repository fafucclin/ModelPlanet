// Run only against the dedicated QA service with FITLAB_COURSE_DB set to a disposable database.
import {chromium} from "playwright";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdir,readFile} from "node:fs/promises";

const local="http://127.0.0.1:3105", lan="http://127.0.0.1:3115";
const root="artifacts/local/course-test";
await mkdir(root,{recursive:true});
const browser=await chromium.launch({channel:"chrome"});
const errors=[],pwd=randomUUID();
const btn=(p,name)=>p.getByRole("button",{name,exact:true});
const click=(p,name)=>btn(p,name).click();
const see=(p,text)=>p.getByText(text,{exact:true}).first().waitFor();
const snap=async(p,name)=>{
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.screenshot({path:root+"/"+name+".png"});
};
async function page(origin=lan,width=1366){
  const p=await browser.newPage({viewport:{width,height:800}});
  p.on("pageerror",err=>errors.push(err.message));
  p.setDefaultTimeout(8500);
  await p.goto(origin+"/course");
  return p;
}
async function sign(p,login,name,code){
  if(code)await click(p,"学生首次注册");
  if(name)await p.getByLabel("显示名").fill(name);
  await p.locator("input[name=login]").fill(login);
  await p.locator("input[name=password]").fill(pwd);
  if(code)await p.getByLabel("班级邀请码").fill(code);
  await click(p,code?"注册并加入班级":name?"创建教师账号":"登录");
}
const api=async(p,path,data)=>p.request.post(new URL(p.url()).origin+"/api/course/"+path,
  {headers:{"X-Course-Action":"1"},data});
const board=async(p,q="")=>(await p.request.get(new URL(p.url()).origin+"/api/course/board"+q)).json();
try{
  const t=await page(local);
  t.on("dialog",d=>d.accept());
  await see(t,"设置首位教师");await snap(t,"setup");
  await sign(t,"owner","演练教师");
  await t.getByLabel("班级名称").fill("智慧农业 · 试讲一班");
  await click(t,"创建班级");
  await see(t,"班级管理");
  const init=await board(t);
  assert.equal(init.plans.length,13);
  const alpha=await page(),beta=await page(lan,375);
  assert.equal((await alpha.request.get(lan+"/api/health")).status(),404);
  assert.equal((await api(alpha,"auth",{mode:"setup",login:"illegal",password:pwd,name:"演练"})).status(),403);
  await sign(alpha,"alpha","测试甲",init.code);
  await sign(beta,"beta","测试乙",init.code);
  await see(alpha,"学生课堂");await see(beta,"学生课堂");
  const a=await board(alpha);assert(!a.lesson);
  assert.equal((await api(alpha,"practice",{room:init.room,ch:1,uid:a.user.id,i:0,j:0})).status(),403);
  assert.equal((await api(alpha,"control",{action:"start",room:init.room,ch:2,uid:a.user.id})).status(),403);
  await click(t,"编辑任务");
  await t.locator("textarea").fill("记录采种时间并判断信息是否泄漏。");
  await click(t,"保存并发布");
  await see(alpha,"记录采种时间并判断信息是否泄漏。");
  await click(t,"开始授课");await see(t,"结束授课");
  await t.getByRole("button",{name:/2\s+投票/}).click();
  await see(alpha,"第 1 章 · 投票");
  await alpha.locator("main section").nth(1).getByRole("button").nth(1).click();
  await beta.locator("main section").nth(1).getByRole("button").nth(0).click();
  await see(alpha,"投票已保存，教师可查看统计。");
  await alpha.locator("textarea").fill("播种后发芽数不可用。");
  await alpha.waitForFunction(()=>document.body.innerText.includes("尚未同步"));
  await see(alpha,"已同步到账号");
  await see(t,"首答投票　2 / 2");
  await t.getByLabel("全班提示").fill("再想想预测时点");await click(t,"发送提示");await see(alpha,"再想想预测时点");
  await snap(t,"dashboard");await snap(beta,"mobile");
  await click(t,"课堂投屏");await snap(t,"project");
  assert(!(await t.locator("body").innerText()).includes("测试甲"));
  await click(t,"退出投屏");
  await click(alpha,"运行实验");
  await see(alpha,"引用本次结果");
  await alpha.getByLabel("输入特征").selectOption("1");
  await click(alpha,"运行实验");
  await see(alpha,"引用两组结果");
  await btn(alpha,"运行实验").evaluate(el=>el.scrollIntoView({block:"center"}));
  await snap(alpha,"experiment");
  await click(beta,"运行实验");await see(beta,"引用本次结果");
  await snap(beta,"mobile-experiment");
  assert.equal((await beta.request.get(lan+"/api/course/review?room="+init.room+"&ch=1&uid="+a.user.id)).status(),403);
  assert.equal((await beta.request.get(lan+"/api/course/report?room="+init.room)).status(),404);
  const resumed=await page();await sign(resumed,"alpha");
  await see(resumed,"学生课堂");
  assert.equal(await resumed.locator("textarea").inputValue(),"播种后发芽数不可用。");
  await see(resumed,"引用两组结果");
  await click(resumed,"引用两组结果");
  assert.match(await resumed.locator("textarea").inputValue(),/存在泄漏/);
  await see(resumed,"尚未同步");await see(resumed,"已同步到账号");
  assert.equal((await board(beta)).work.note,"");
  assert.equal((await api(alpha,"work",{room:init.room,uid:a.user.id,ch:1,revision:0,vote:2})).status(),409);
  await resumed.locator("main section").nth(3).getByRole("button").nth(1).click();
  await click(resumed,"提交本章");
  await resumed.getByText(/回答正确/).waitFor();
  await see(t,"离堂题答对 1 / 1 人　·　尚未提交 1 人");
  if(init.ai_notice){
    await resumed.getByText(/请联系任课教师/).waitFor();
    assert(await btn(resumed,"请求 AI 评价").isDisabled());
    assert.equal(await resumed.locator('a[href="/#settings"]').count(),0);
  }
  await click(resumed,"生成规则评价");await see(resumed,"本地规则评价");
  await click(t,"查看学生明细");
  if(init.ai_notice)assert.equal(await t.getByRole("link",{name:"配置 DeepSeek"}).getAttribute("href"),"/#settings");
  await btn(t,"实验明细与评价").first().click();await see(t,"本地规则评价");
  await t.getByLabel("评语").fill("再核对特征可用时点。");
  await click(t,"保存教师反馈");await see(t,"教师反馈 · 基本达成");
  await click(resumed,"刷新评价");await see(resumed,"再核对特征可用时点。");
  await click(resumed,"知识画像");await see(resumed,"我的知识画像");await snap(resumed,"profile");
  await click(resumed,"关闭窗口");
  await click(t,"成果分析");await see(t,"《机器学习与模型识别》教学成效证据");
  await snap(t,"report");
  await t.getByLabel("报告范围").selectOption("1");
  await see(t,"第 1 章 · 林木种子发芽率估计");await snap(t,"chapter");
  for(const label of ["导出竞赛报告","导出 CSV"]){
    const dl=t.waitForEvent("download");await click(t,label);
    const exported=await readFile(await (await dl).path(),"utf8");
    assert.match(exported,/100.0%/);
    assert.doesNotMatch(exported,/K 近邻与决策树/);
    if(label==="导出竞赛报告")assert.match(exported,/讲评要点/);
    assert.doesNotMatch(exported,/测试甲|测试乙|播种后发芽数不可用|核对特征|alpha|演练教师|试讲一班/);
  }
  await click(t,"关闭窗口");
  const report=async room=>(await t.request.get(local+"/api/course/report?room="+room)).json();
  const r1=(await report(init.room)).chapters[0];
  assert.deepEqual([r1.ran,r1.paired,r1.submitted,r1.correct,r1.rules,r1.online,r1.marked],[2,1,1,1,1,0,1]);
  await click(t,"结束授课");await see(t,"开始授课");
  await t.locator("nav button").nth(5).click();await see(t,"小麦识别与果蔬分级");await click(t,"开始授课");
  await t.getByRole("button",{name:/3\s+探究/}).click();
  await click(t,"课堂投屏");
  await t.setViewportSize({width:1280,height:720});
  await click(t,"全屏演示");await see(t,"退出全屏");
  const depth=t.getByRole("combobox",{name:/最大树深/});
  await depth.selectOption({label:"4"});await click(t,"运行实验");
  await t.getByText("树验证准确率",{exact:true}).waitFor({timeout:30000}).catch(async err=>{
    await snap(t,"full-error");console.log(await t.locator(":fullscreen").innerText());throw err;
  });
  assert.match(await t.locator(":fullscreen").innerText(),/本次结果.*1\s*\/\s*4/);
  await depth.selectOption({label:"8"});await click(t,"运行实验");
  await t.getByText(/只改变了最大树深/).waitFor();
  assert.match(await t.locator(":fullscreen").innerText(),/本次结果.*1\s*\/\s*8/);
  await snap(t,"full");
  await click(t,"退出全屏");await click(t,"退出投屏");
  await click(alpha,"进入课堂");await click(alpha,"进入小麦决策树实验");
  await click(alpha,"A 可以，训练集上已经全对");await alpha.locator("footer button").last().click();
  await alpha.getByText(/已同步到账号.*课堂/).waitFor();
  const lab=await (await resumed.request.get(lan+"/api/course/lab?room="+init.room)).json();
  assert.equal(lab.state.step,1);assert.equal(lab.state.answer.vote,0);
  await click(resumed,"进入课堂");await click(resumed,"进入小麦决策树实验");await see(resumed,"我的首答");
  if(!(await (await resumed.request.get(lan+"/api/wheat/data")).json()).configured){
    await click(resumed,"小模 · 诊断与追问");
    await see(resumed,"本地规则提示");
    await resumed.getByText(/已同步到账号.*课堂/).waitFor();
  }
  await click(resumed,"返回第 6 章");
  await click(t,"结束授课");await see(t,"开始授课");
  await resumed.reload();
  await click(resumed,"继续上次学习 · 第 6 章实验");await see(resumed,"我的首答");
  await click(t,"新建班级");await t.getByLabel("班级名称").fill("试讲二班");await click(t,"创建班级");
  await see(t,"开始授课");
  const second=await board(t);
  assert.notEqual(second.room,init.room);
  assert.equal((await beta.request.get(lan+"/api/course/board?room="+second.room)).status(),403);
  for(let ch=1;ch<=13;ch++){
    const params={uid:init.user.id,room:second.room,ch};
    assert((await api(t,"control",{...params,action:"start"})).ok());
    const b=await board(t,"?room="+second.room);
    assert.equal(b.lesson.number,ch);assert.equal(b.lesson.options.length,3);
    const result=await api(t,"practice",{...params,i:0,j:0});
    assert(result.ok());assert((await result.json()).latest.plots.length);
    assert((await api(t,"control",{...params,action:"end"})).ok());
  }
  assert((await report(second.room)).chapters.every(r=>!r.ran&&!r.submitted));
  assert((await api(t,"control",{uid:init.user.id,action:"remove",room:init.room,member:a.user.id})).ok());
  assert.equal((await report(init.room)).chapters[0].submitted,0);
  assert.equal((await alpha.request.get(lan+"/api/course/lab?room="+init.room)).status(),403);
  await click(beta,"退出");await see(beta,"登录课堂");
  assert.equal((await beta.request.get(lan+"/api/course/board")).status(),401);
  assert.deepEqual(errors,[]);
  console.log("13 chapters, separate accounts, live signals, isolation, lab resume and logout passed");
}finally{await browser.close();}
