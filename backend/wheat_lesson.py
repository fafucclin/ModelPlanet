"""A read-only classroom experiment. No test predictions or learner records."""
from functools import lru_cache
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from backend import coach, planet_data, planet_engine

router = APIRouter(prefix="/wheat")
NAMES = ("Kama", "Rosa", "Canadian")
ROWS = (30, 199)
LEAVES = (1, 2, 3, 5, 8)


def fit(depth, leaf, source, anchor):
    spec = planet_engine.Spec(
        dataset="seeds", task="classification", model="tree_c", seed=42,
        features=[v["id"] for v in source["features"]],
        targets=[source["targets"][0]["id"]],
        cleaning=dict(numeric="keep", categorical="keep", scale="none", deduplicate=False),
        split=dict(train=60, validation=20, test=20, strategy="stratified"),
        parameters=dict(max_depth=depth, min_samples_leaf=leaf, criterion="gini"),
        session_id="0" * 32,
    )
    split = planet_engine.split_rows(source, spec, anchor)
    result, artifact = planet_engine.fit_payload(dict(dataset=source, spec=spec, split=split))
    model = artifact["model"]
    tree = model.tree_
    labels = {v["id"]: v["label"] for v in source["features"]}
    samples = []
    for row in ROWS:
        idx = next(i for i in split["roles"]["validation"] if split["rows"][i]["id"] == str(row))
        point = next(x for x in result["validation"] if x["row"] == str(row))
        x = artifact["preprocessor"].transform(artifact["X"][[idx]])
        nodes = []
        for node in model.decision_path(x).indices:
            feature = tree.feature[node]
            item = {"n": int(tree.n_node_samples[node])}
            if feature >= 0:
                value, boundary = float(x[0, feature]), float(tree.threshold[node])
                item.update(label=labels[artifact["feature_names"][feature]],
                            value=value, threshold=round(boundary, 5),
                            direction="≤" if value <= boundary else ">")
            nodes.append(item)
        samples.append(dict(row=row, actual=NAMES[point["actual"][0]],
                            predicted=NAMES[point["prediction"][0]], nodes=nodes))
    return dict(limit=depth, leaf=leaf, depth=int(model.get_depth()), leaves=int(model.get_n_leaves()),
                train=result["training_metrics"]["accuracy"],
                val=result["validation_metrics"]["accuracy"],
                hits=sum(p["actual"] == p["prediction"] for p in result["validation"]),
                samples=samples, signature=result["evaluation_signature"]), split["anchor"]


@lru_cache(maxsize=1)
def experiment():
    source = planet_data.builtin("seeds")
    runs = []
    anchor = None
    for depth, leaf in [(d, 1) for d in range(1, 9)] + [(8, n) for n in LEAVES[1:]]:
        run, anchor = fit(depth, leaf, source, anchor)
        runs.append(run)
    return runs


@router.get("/data")
def data():
    reason = coach.ai_notice()
    return {"runs": experiment(), "configured": not reason, "ai_notice": reason}


class Inquiry(BaseModel):
    topic: Literal["diagnosis", "verify", "review"]
    vote: Literal[0, 1, 2]
    leaf: Literal[1, 2, 3, 5, 8] = 1
    # Only counts and selected options leave the device, never free-text submissions.
    counts: tuple[int, int, int] = Field(default=(0, 0, 0))


@router.post("/coach")
async def ask(q: Inquiry):
    runs = experiment()
    a, b = runs[3], runs[7]
    evidence = dict(dataset="UCI Seeds 小麦籽粒", model="决策树分类", seed=42,
                    split="分层 126 训练、42 验证、42 测试封存", available_controls=["最大树深", "叶节点最少样本数"])
    if q.topic == "diagnosis":
        options = ["训练全对即可使用", "先用未参与训练的数据验证", "应继续加深树"]
        evidence.update(选项=options, 匿名首答分布=list(q.counts) if sum(q.counts) else None,
                        单次选择=None if sum(q.counts) else options[q.vote])
        prompts = ["训练时见过的籽粒，能代表下一批吗？", "如果验证集也被反复用来调参，该用哪份数据做最终核验？",
                   "把规则细分到仅剩一粒时，还有多少证据支持它？"]
        key = max(range(3), key=lambda i: q.counts[i]) if sum(q.counts) else q.vote
        fallback = prompts[key] + " 请区分拟合规则、选择参数和最终核验这三项任务。"
        question = "根据选择诊断一个可能的误区，给教师一个启发式追问。不推测人数，勿泄露实验结果。"
    else:
        current = next(r for r in runs if r["limit"] == 8 and r["leaf"] == q.leaf)
        selected = [a, b] if q.topic == "verify" else [b, current]
        evidence["对照"] = [dict(最大树深=r["limit"], 最小叶样本=r["leaf"],
                                  训练准确率=r["train"], 验证正确数=r["hits"]) for r in selected]
        if q.topic == "verify":
            question = "从两棵树的结果出发，提出固定最大树深8、只提高最小叶样本数的可检验假设。只提问，不预测具体数字。"
            fallback = f"深树在验证集少判对了 {a['hits']-b['hits']} 粒。如果固定最大树深为 8，把最小叶样本数从 1 提高到 2，会减少误判吗？再试一个更大的值，寻找反例。"
        else:
            question = "用验证正确数评价这一次调整，追问怎样检验能否推广，提醒不要用测试集调参。"
            fallback = f"验证集从 {b['hits']} 粒判对变为 {current['hits']} 粒。一次对照能证明所有批次都有效吗？请保留独立测试集，在开发数据内进一步交叉验证。"
    result = await coach.explain(evidence, question + " 不超过100个汉字，直接用纯文本。", fallback)
    return {k: result[k] for k in ("mode", "model", "notice", "content")}
