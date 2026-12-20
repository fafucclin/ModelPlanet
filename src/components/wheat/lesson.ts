export const course = "机器学习与模型识别";
export const steps = [
  ["提出问题", "0–4", "训练全对，就能认准每一粒小麦吗？", "把全班带入检测中心的选型会议。只给出训练结果，请每个人先做判断，再说出缺少的证据。"],
  ["学情诊断", "4–8", "选模型，还缺哪一份证据？", "若有人相信训练全对即可使用，请他举例解释背题和解题的区别。若大家都选验证，追问反复调参后由谁做最终核验。"],
  ["追踪路径", "8–14", "一粒小麦是怎样被分类的？", "先看深度 4，再看上限 8。切换两粒样本，追踪共同路径和新增分支。最后一个叶节点里有多少训练样本？"],
  ["提出假设", "14–19", "把树加深，验证表现会怎样？", "将最大树深作为唯一自变量。讨论为什么两次必须使用同一批验证样本。把假设写在结果之前。"],
  ["对照实验", "19–27", "训练全对的树，验证也更好吗？", "对比 4 和 8，数一数多错了几粒。若有人认为越浅越好，调到 1 观察欠拟合。再比较 4 和 6，讨论如何处理并列。"],
  ["协同验证", "27–33", "限制叶节点，能改善泛化吗？", "先让小模提出可检验的问题。固定最大树深上限 8，分别试 2 和 8。找到反例后，请用验证正确数评价建议。"],
  ["迁移应用", "33–42", "这套规则能用于下一批果蔬吗？", "先回到刚才的误判样本，讨论复杂规则的证据。切换果蔬批次情境，明确选参、最终评估和人工复核的边界。"],
  ["离堂评价", "42–45", "现在，你会怎样选择模型？", "比较首答和离堂题。请用一个数字和一个局限解释选择。课后作业是设计跨批次验证，并写明何时转交人工。"],
];
export const choices = ["可以，训练集上已经全对", "暂缓，先看未参与训练的样本", "继续加深决策树，再投入使用"];
export const hypotheses = ["判对更多", "基本不变", "判对更少"];
export const transfer = ["混合全部批次，再随机切分", "前三批训练，第四批选参，第五批最终核验", "反复查看第五批结果，直到选出满意的模型"];
export const quiz = [
  ["训练全对，下一批一定也准吗？", "一定", "不能确定", 1, "训练结果只说明对已见样本的拟合程度。"],
  ["加深后训练更准、验证变差，提示什么？", "可能过拟合", "一定欠拟合", 0, "先考虑过拟合，再用交叉验证检查稳定性。"],
  ["如何验证 AI 的调参建议？", "反复试测试集", "固定划分做对照", 1, "先用验证集比较，冻结方案后再做最终核验。"],
] as const;
export type NodeInfo = {n:number; label?:string; threshold?:number; value?:number; direction?:string};
export type Run = {limit:number; depth:number; leaf:number; leaves:number; val:number; train:number; hits:number; signature:string;
  samples:{row:number; actual:string; predicted:string; nodes:NodeInfo[]}[]};
export type Reply = {mode:"rules"|"online"; notice:string; content:string; model:string|null};
export type Answer = {
  id:string; vote:number; hypothesis:number; why:string; trials:number[]; judgement:number; transfer:number;
  exit:number[]; conclusion:string; depthLog:number[]; replies:Record<string,Reply>;
};
export function empty():Answer {
  const id=crypto.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(18)),n=>n.toString(16).padStart(2,"0")).join("");
  return {id,vote:-1,hypothesis:-1,why:"",trials:[],judgement:-1,transfer:-1,
    exit:[-1,-1,-1],conclusion:"",depthLog:[],replies:{}};
}
export type Slip = Pick<Answer,"id"|"vote"|"hypothesis"|"transfer"|"exit"|"judgement"> & {format:"seeds-v1"};
export function slip(a:Answer):Slip {
  return {format:"seeds-v1",id:a.id,vote:a.vote,hypothesis:a.hypothesis,transfer:a.transfer,exit:a.exit,judgement:a.judgement};
}
export function parseSlip(raw:string):Slip {
  const s=JSON.parse(raw);
  if(s?.format==="seeds-pre-v1" && typeof s.id==="string" && /^[a-f0-9-]{36}$/.test(s.id) && [0,1,2].includes(s.vote)){
    return slip({...empty(),vote:s.vote,id:s.id});
  }
  if(s?.format!=="seeds-v1" || typeof s.id!=="string" || !/^[a-f0-9-]{36}$/.test(s.id) ||
    ![s.vote,s.hypothesis,s.transfer,s.judgement].every(x=>[0,1,2].includes(x)) ||
    !Array.isArray(s.exit)||s.exit.length!==3||!s.exit.every((x:number)=>x===0||x===1)) {
    throw Error("请选择本课学生端导出的完整匿名答卷。");
  }
  return slip(s);
}
export function saveFile(name:string,value:unknown){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  const a=document.createElement("a");
  a.href=url;a.download=name+".json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
}
export const pct=(x:number)=>(x*100).toFixed(2)+"%";
