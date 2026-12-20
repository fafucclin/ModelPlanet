import {chromium} from "playwright";
import assert from "node:assert/strict";
import {mkdir} from "node:fs/promises";

const origin=process.argv[2]||"http://127.0.0.1:3020";
const studentOrigin=process.argv[3]||origin;
const dir="artifacts/local/wheat-check";
await mkdir(dir,{recursive:true});
const browser=await chromium.launch({channel:"chrome",headless:true});
let page=await browser.newPage({viewport:{width:1280,height:720},reducedMotion:"reduce"});
const errors=[];
page.on("pageerror",err=>errors.push(err.message));
page.setDefaultTimeout(8000);
const click=name=>page.getByRole("button",{name,exact:true}).click();
const next=()=>page.locator("footer button").last().click();
async function snap(n){
  const sizes=await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight]);
  console.log(n,sizes);
  assert(sizes[0]<=page.viewportSize().width);
  if(page.viewportSize().width>=1280&&sizes[1]>page.viewportSize().height)errors.push(n+" exceeds the projection height");
  await page.screenshot({path:dir+"/"+n+".png",fullPage:true});
}
try{
  const data=await (await page.request.get(origin+"/api/wheat/data")).json();
  assert.equal(data.runs[3].hits,37);
  assert.equal(data.runs[7].hits,35);
  assert.equal(new Set(data.runs.map(r=>r.signature)).size,1);
  await page.goto(origin+"/teacher");
  await page.locator("main h1").waitFor();
  await snap("open");
  await click("A 可以，训练集上已经全对");
  await next();
  if(!data.configured){
    assert.match(data.ai_notice,/DeepSeek/);
    await page.getByText(data.ai_notice,{exact:false}).first().waitFor();
    assert.equal(await page.getByRole("link",{name:"去设置"}).getAttribute("href"),"/#settings");
    await click("小模 · 诊断与追问");
    await page.getByText("本地规则提示",{exact:true}).waitFor();
  }
  await snap("diagnosis");
  await next();
  await click("8");
  await page.getByText("预测 Canadian · 误判").waitFor();
  await snap("path");
  await click("样本 #199");
  await page.getByText("预测 Canadian · 判对").waitFor();
  await next();await click("载入示例假设");await snap("predict");
  await next();await click("揭晓 A / B 实验结果");await snap("curve");
  await click("1");await page.getByText(/是否出现了欠拟合/).waitFor();
  await next();
  if(!data.configured)await click("小模 · 提出假设");
  await click("验证建议");await click("8 粒");await click("验证建议");await click("相反");
  if(!data.configured){
    await click("小模 · 复核结论");
    await page.getByText(/验证集从/).waitFor();
  }
  await snap("test");
  await next();await click("B 前三批训练，第四批选参，第五批最终核验");await snap("transfer");
  await next();
  async function finish(){
    await click("不能确定");await click("可能过拟合");await click("固定划分做对照");
    await page.locator("textarea").fill("测试记录，37 粒，仍需检查新批次。");
    await click("提交并查看反馈");await page.getByText(/答对 3/).waitFor();
  }
  await finish();await snap("finish");
  const teacher=page;
  await teacher.setViewportSize({width:1360,height:766});
  await click("开启课堂");
  const codeButton=teacher.getByRole("button",{name:/课堂码 \d{6}/});
  const code=(await codeButton.innerText()).match(/\d{6}/)[0];
  await snap("created");
  await codeButton.click();
  await snap("share");
  await click("返回");
  await teacher.locator("nav button").nth(1).click();
  await teacher.getByText("已收 0 份首答").waitFor();
  assert.equal(await teacher.locator("input[type=file]").count(),0);

  page=await browser.newPage({viewport:{width:1360,height:766},reducedMotion:"reduce"});
  page.on("pageerror",err=>errors.push(err.message));
  page.on("download",()=>errors.push("student downloads must not be required"));
  page.setDefaultTimeout(8000);
  await page.goto(studentOrigin+"/student");
  await click("加入课堂");
  await page.getByLabel("课堂码",{exact:true}).fill(code);
  await snap("join");
  await click("确认加入");
  await page.getByRole("button",{name:"提交首答"}).waitFor();
  assert(await page.locator("footer button").last().isDisabled());
  await click("B 暂缓，先看未参与训练的样本");
  await snap("before-submit");
  assert(await page.locator("footer button").last().isDisabled());
  await click("提交首答");
  await page.getByText("首答已提交",{exact:true}).waitFor();
  await teacher.getByText("已收 1 份首答").waitFor();
  await snap("submitted");
  await page.getByRole("button",{name:/课堂码 \d{6}/}).click();
  await click("退出课堂");
  await click("加入课堂");
  await page.getByLabel("课堂码",{exact:true}).fill(code);
  await click("确认加入");
  await page.getByText("首答已提交",{exact:true}).waitFor();
  await page.reload();
  assert(await page.getByRole("button",{name:"A 可以，训练集上已经全对"}).isDisabled());
  assert.equal(await page.getByRole("button",{name:"B 暂缓，先看未参与训练的样本"}).getAttribute("aria-pressed"),"true");
  await next();await next();await next();
  await click("判对更少");
  await page.locator("textarea").fill("可能过拟合。");
  await next();await click("揭晓 A / B 实验结果");await next();
  await click("验证建议");await click("支持");await next();
  await click("B 前三批训练，第四批选参，第五批最终核验");await next();
  await finish();
  await page.getByText("离堂答卷已提交",{exact:true}).waitFor();
  await snap("exit");
  await page.reload();
  await page.getByText("离堂答卷已提交",{exact:true}).waitFor();
  await page.close();

  // Pause the coach's response until another student's vote has arrived.
  const delayed=Promise.withResolvers();
  const requested=Promise.withResolvers();
  await teacher.route("**/api/wheat/coach",async route=>{
    requested.resolve(route.request().postDataJSON());
    await delayed.promise;
    await route.fulfill({json:{mode:"rules",notice:"",model:null,content:"测试回包，仅针对第一份首答。"}});
  });
  await teacher.getByRole("button",{name:"小模 · 诊断与追问"}).click();
  assert.deepEqual((await requested.promise).counts,[0,1,0]);
  page=await browser.newPage({viewport:{width:375,height:812}});
  page.on("pageerror",err=>errors.push(err.message));
  await page.goto(studentOrigin+"/student?code="+code);
  await click("C 继续加深决策树，再投入使用");
  await click("提交首答");
  await page.getByText("首答已提交",{exact:true}).waitFor();
  await snap("student-phone");
  const mobile=page;
  page=teacher;
  await teacher.getByText("已收 2 份首答").waitFor();
  delayed.resolve();
  await teacher.getByText("测试回包，仅针对第一份首答。").waitFor();
  await teacher.getByText(/上次追问基于 1 份首答/).waitFor();
  await teacher.reload();
  await teacher.getByText("已收 2 份首答").waitFor();
  assert.deepEqual(await teacher.locator("progress").evaluateAll(els=>els.map(x=>x.value)),[0,1,1]);
  await snap("live-diagnosis");
  await page.locator("nav button").nth(7).click();
  await click("答卷统计");
  await page.getByText("已收 1 份离堂答卷").waitFor();
  await page.getByText(/离堂三题全对 1 份/).waitFor();
  assert.deepEqual(await teacher.locator("progress").evaluateAll(els=>els.map(x=>x.value)),[1,1,1]);
  await snap("summary");
  await page.setViewportSize({width:375,height:812});
  for(let i=0;i<8;i++){
    await page.locator("nav button").nth(i).click();
    await snap("phone"+i);
  }
  await page.setViewportSize({width:844,height:390});
  await snap("landscape");
  await codeButton.click();
  page.once("dialog",dialog=>dialog.accept());
  await click("结束课堂");
  await page.getByText("课堂已结束").first().waitFor();
  await mobile.bringToFront();
  await mobile.getByRole("alert").filter({hasText:/本次课堂已结束/}).waitFor({timeout:12000});
  await mobile.getByRole("button",{name:"返回个人练习"}).waitFor();
  assert.equal(await mobile.getByRole("button",{name:"提交首答"}).count(),0);
  await mobile.close();
  await page.goto(studentOrigin+"/student?code="+code);
  await page.getByRole("alert").first().waitFor();
  assert.deepEqual(errors,[]);
}finally{await browser.close();}
