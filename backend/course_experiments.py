"""Small deterministic investigations; only parameters from the syllabus grid are accepted."""
from functools import lru_cache
from threading import Lock
import warnings

import numpy as np
from sklearn.cluster import KMeans
from sklearn.decomposition import PCA
from sklearn.discriminant_analysis import LinearDiscriminantAnalysis
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import LinearRegression, LogisticRegression
from sklearn.metrics import silhouette_score
from sklearn.neighbors import KNeighborsClassifier
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits

from backend import planet_data, planet_engine
from backend.wheat_lesson import experiment

# Controls use finite grids to keep cost and examples reproducible.
SPECS = [
 ("发芽率预测与信息泄漏","输入特征",["仅播种前","加入实际发芽数"],"训练批次数",[2,4,6],
  "每批 20 组，每组 100 粒。比较在第 7 批的误差。实际发芽数只能在播种后得到，故意加入它能揭示什么？"),
 ("单产回归的梯度下降","学习率",[0.02,0.1,0.4,0.8,1.02],"迭代次数",[5,10,20,40],
  "用标准化降水量拟合单产。固定前 80 个样本训练，其余 40 个验证。哪种步长会使均方误差反弹？"),
 ("病叶筛查的取舍","判病阈值",[0.25,0.4,0.5,0.65,0.8],"正则化逆强度 C",[0.01,0.1,1,10],
  "用色彩和纹理拟合逻辑回归。观察同一批验证叶片中漏报与误报的变化。C 越小，惩罚越强。"),
 ("小麦籽粒的判别投影","判别维数",[1,2],"输入特征数",[2,4,7],
  "按数据原顺序取前几项特征。第一维能区分哪些品种？比较投影后最近类中心分类的验证准确率。"),
 ("预警后的暴发概率","先验暴发率（%）",[1,5,10,20,40],"误报率（%）",[2,5,10,20,30],
  "固定检出率 80%。用 1,000 个假想地块的期望频数计算一次报警的后验概率，再比较两次条件独立的报警。"),
 ("近邻投票与树分裂","邻居数 K",[1,3,5,9,15,25],"最大树深",[1,2,3,4,5,6,7,8],
  "使用同一组 126 粒训练、42 粒验证，另 42 粒封存。KNN 使用训练集标准化参数，树按原始特征分裂。"),
 ("森林蓄积量的集成估计","树的数量",[1,5,15,40,80],"最大树深",[2,4,6,10],
  "用胸径、树高和密度代理量估计蓄积量。比较验证集偏差和树间预测离散度，离散度不是置信区间。"),
 ("火险指数的逐轮纠错","学习率",[0.03,0.1,0.3,0.8],"提升轮数",[5,15,40,80,140],
  "用温度、风速、湿度代理量回归模拟指数。比较训练与验证误差曲线，寻找适合停止的轮次。"),
 ("农田分区与量纲","分区数 K",[2,3,4,5,6],"尺度处理",["原始单位","放大第一维 100 倍","放大后标准化"],
  "固定 120 个土壤采样点，仅改变距离计算方式。颜色代表聚类编号，在原始特征坐标中查看分区。"),
 ("作物表型的主成分","保留维数",[1,2,3,4],"输入尺度",["标准化","原始单位"],
  "对 100 份模拟表型的株高、穗长、叶宽和粒重做 PCA。观察累计解释方差与重构误差。"),
 ("温湿度联合判断","隐藏层宽度",[1,2,4,8,16],"激活函数",["identity","tanh","relu"],
  "仅温度或湿度之一超标才需复核。比较线性激活与非线性激活能否学到这种异或关系。"),
 ("覆盖度与时序注意力","影像卷积核",["均值平滑","水平差分","垂直差分"],"预警可见范围",["仅前 5 天","误用未来 2 天"],
  "左图对模拟植被掩膜作单层卷积操作，右图对 7 天序列做单头点积注意力。比较遮蔽未来前后第 5 天的输出。这里只演示两种核心算子。"),
 ("温室灌溉的长期回报","折扣因子",[0,0.5,0.9,0.98],"每单位用水代价",[0.1,0.5,1,3],
  "在离散湿度模拟器里训练 Q 学习策略。比较 24 步内耗水与缺水次数。仅用于课堂模拟，不连接真实设备。"),
]


def config(ch):
    name, x, xs, y, ys, prompt = SPECS[ch-1]
    source = "UCI Seeds · CC BY 4.0 · DOI 10.24432/C5H30K" if ch in (4,6) else "教学模拟 · 固定情境"
    return dict(title=name, controls=[dict(label=x,options=xs),dict(label=y,options=ys)],
                prompt=prompt, source=source)


def rounded(x):
    return round(float(x), 4)


def percent(x):
    return f"{100*x:.1f}%"


def error(a,b):
    return np.sqrt(np.mean((a-b)**2))


def bars(title,labels,values):
    return dict(kind="bar",title=title,labels=labels,values=[rounded(v) for v in values])


def lines(title,start=0,**series):
    return dict(kind="line",title=title,start=start,series={k:np.round(v,5).tolist() for k,v in series.items()})


def scatter(title,x,y,groups=None,diagonal=False):
    return dict(kind="scatter",title=title,points=[
        [rounded(a),rounded(b),int(groups[i]) if groups is not None else 0] for i,(a,b) in enumerate(zip(x,y))
    ],diagonal=diagonal)


def seed_split():
    d=planet_data.builtin("seeds")
    spec=planet_engine.Spec(dataset="seeds",task="classification",model="tree_c",seed=42,
        features=[v["id"] for v in d["features"]],targets=[d["targets"][0]["id"]],
        cleaning=dict(numeric="keep",categorical="keep",scale="none",deduplicate=False),
        split=dict(train=60,validation=20,test=20,strategy="stratified"),
        parameters=dict(max_depth=4,min_samples_leaf=1,criterion="gini"),session_id="0"*32)
    split=planet_engine.split_rows(d,spec)
    def select(part):
        ids=split["roles"][part]
        return np.array([[split["rows"][i]["values"][f] for f in spec.features] for i in ids]),split["y"][ids,0]
    return *select("training"),*select("validation")


_compute_lock = Lock()


@lru_cache(maxsize=400)
def run(ch,i,j):
    _,_,xs,_,ys,_=SPECS[ch-1]
    with _compute_lock, threadpool_limits(limits=1), warnings.catch_warnings():
        warnings.simplefilter("ignore",ConvergenceWarning)
        metrics,plots=calculate(ch,xs[i],ys[j],np.random.default_rng(4200+ch))
    return dict(i=i,j=j,metrics={k:rounded(v) if not isinstance(v,str) else v for k,v in metrics.items()},plots=plots)


def calculate(ch,a,b,rng):
    if ch==1:
        x=rng.normal(size=(140,2))
        y=rng.binomial(100,np.clip(.65+.09*x[:,0]-.12*x[:,1],.05,.95))
        if a=="加入实际发芽数":
            x=np.column_stack([x,y])
        pred=LinearRegression().fit(x[:20*b],y[:20*b]).predict(x[120:])
        return {"验证 MAE（百分点）":np.abs(pred-y[120:]).mean(),"训练组数":20*b,
                "播前可用":"否，存在泄漏" if x.shape[1]==3 else "是"},[
                scatter("横轴为实际发芽率，纵轴为预测值（%）",y[120:],pred,diagonal=True)]
    if ch==2:
        rain=rng.normal(600,90,120)
        y=4.5+.006*(rain-600)+rng.normal(0,.3,120)
        x=(rain-rain[:80].mean())/rain[:80].std()
        X=np.c_[np.ones(120),x]
        w=np.zeros(2)
        loss=[]
        for step in range(b+1):
            diff=X@w-y
            loss.append([np.mean(diff[:80]**2),np.mean(diff[80:]**2)])
            if step<b:
                w-=a*2*(X[:80].T@diff[:80])/80
        train,val=np.array(loss).T
        return {"验证 RMSE（吨/公顷）":np.sqrt(val[-1]),"截距":w[0],"标准化斜率":w[1]},[
            lines("每轮均方误差（含初始值）",训练=train,验证=val)]
    if ch==3:
        x=rng.normal(size=(240,2))
        y=x[:,0]-x[:,1]+rng.normal(0,.85,240)>.5
        p=LogisticRegression(C=b).fit(x[:160],y[:160]).predict_proba(x[160:])[:,1]
        truth=y[160:]
        pos=p>=a
        tp,fp,fn,tn=[np.sum(v) for v in [truth&pos,~truth&pos,truth&~pos,~truth&~pos]]
        return {"召回率":percent(tp/(tp+fn)),"漏报":fn,"误报":fp},[
            bars("验证集 80 片叶 · 片数",["检出","误报","漏报","正确排除"],[tp,fp,fn,tn])]
    if ch==5:
        prior,fp=a/100,b/100
        def posterior(n):
            return prior*.8**n/(prior*.8**n+(1-prior)*fp**n)
        return {"一次报警后":percent(posterior(1)),"两次报警后":percent(posterior(2))},[
            bars("首次报警的期望地块数",["真报警","误报警"],[1000*prior*.8,1000*(1-prior)*fp])]
    if ch in (4,6):
        X,y,V,t=seed_split()
        if ch==4:
            lda=LinearDiscriminantAnalysis(n_components=a).fit(X[:,:b],y)
            z=lda.transform(X[:,:b])
            centers=np.array([z[y==k].mean(0) for k in range(3)])
            v=lda.transform(V[:,:b])
            pred=((v[:,None]-centers)**2).sum(2).argmin(1)
            return {"验证准确率":percent((pred==t).mean()),"验证判对":sum(pred==t),"输入特征":b},[
                scatter("训练投影 LD1 × "+("LD2" if a==2 else "品种序号")+" · 蓝 Kama / 橙 Rosa / 绿 Canadian",
                        z[:,0],z[:,1] if a==2 else y,y)]
        scaler=StandardScaler().fit(X)
        knn=KNeighborsClassifier(n_neighbors=a).fit(scaler.transform(X),y)
        hit=int(sum(knn.predict(scaler.transform(V))==t))
        depths=experiment()[:8]
        tree=depths[b-1]
        curve=lines("决策树 · 横轴为最大树深，纵轴为准确率（%）",start=1,
                    训练=[100*d["train"] for d in depths],验证=[100*d["val"] for d in depths])
        curve["selected"]=b-1
        return {"KNN 验证准确率":percent(hit/len(t)),"树训练准确率":percent(tree["train"]),
                "树验证准确率":percent(tree["val"])},[
            curve,bars("当前参数 · 42 粒验证样本中判对粒数",["KNN","决策树"],[hit,tree["hits"]])]
    if ch in (7,8):
        X=rng.random((240,3))
        x,y,z=X.T
        target=(25+180*x*x*y+60*z+rng.normal(0,8,240) if ch==7
                else 4*x+2*y-3*z+2*(y>.6)+rng.normal(0,1,240))
        T,V=X[:160],X[160:]
        train,val=target[:160],target[160:]
        if ch==7:
            model=RandomForestRegressor(n_estimators=a,max_depth=b,max_features=2,random_state=42).fit(T,train)
            pred=model.predict(V)
            spread=np.std([tree.predict(V) for tree in model.estimators_],axis=0).mean()
            return {"验证 RMSE":error(pred,val),"平均偏差":np.mean(pred-val),"平均树间标准差":spread},[
                scatter("实际值 × 预测值（立方米/公顷）",val,pred,diagonal=True)]
        model=GradientBoostingRegressor(n_estimators=b,learning_rate=a,max_depth=2,random_state=42).fit(T,train)
        tr=[error(p,train) for p in model.staged_predict(T)]
        va=[error(p,val) for p in model.staged_predict(V)]
        return {"末轮验证 RMSE":va[-1],"最佳验证轮次":np.argmin(va)+1,"最低验证 RMSE":min(va)},[
            lines("火险指数 RMSE · 从第 1 轮开始",start=1,训练=tr,验证=va)]

    if ch==9:
        X=rng.normal(size=(120,2))*.65+np.repeat([[3,4],[5,8],[7,4]],40,axis=0)
        Z=X.copy()
        if b!="原始单位":
            Z[:,0]*=100
        if b=="放大后标准化":
            Z=StandardScaler().fit_transform(Z)
        model=KMeans(n_clusters=a,n_init=10,random_state=42).fit(Z)
        labels=model.labels_
        return {"轮廓系数":silhouette_score(Z,labels),"最小分区点数":np.bincount(labels).min()},[
            scatter("土壤有机质（%）× 速效磷（mg/kg）",*X.T,labels)]
    if ch==10:
        u,v,w,h=rng.normal(size=(4,100))
        X=np.c_[90+12*u,15+2*u+v,2+.2*v+.1*w,30+4*v+3*h]
        Z=StandardScaler().fit_transform(X) if b=="标准化" else X
        model=PCA(n_components=a).fit(Z)
        rec=model.inverse_transform(model.transform(Z))
        return {"累计解释方差":percent(sum(model.explained_variance_ratio_)),"输入尺度重构 RMSE":error(Z,rec)},[
            bars("各主成分的方差贡献（%）",[f"PC{k+1}" for k in range(a)],100*model.explained_variance_ratio_)]
    if ch==11:
        X=rng.uniform(-1,1,size=(360,2))
        y=X[:,0]*X[:,1]<0
        model=MLPClassifier(hidden_layer_sizes=(a,),activation=b,solver="lbfgs",max_iter=500,random_state=42)
        model.fit(X[:240],y[:240])
        pred=model.predict(X[240:])
        return {"验证准确率":percent(np.mean(pred==y[240:])),"判错":sum(pred!=y[240:]),"验证样本":120},[
            scatter("温度偏差 × 湿度偏差（归一化）· 橙色需复核，蓝色无需复核",*X[240:].T,pred)]
    if ch==12:
        from scipy.ndimage import correlate
        mask=np.zeros((8,8))
        mask[1:6,2:5]=1
        mask[4:7,4:7]=1
        kernel=np.array([[-1,0,1]]*3)/3
        out=correlate(mask,{"均值平滑":np.ones((3,3))/9,"水平差分":kernel,"垂直差分":kernel.T}[a])
        levels=np.array([.2,.5,.25,.6,.7,.95,1.])
        logits=levels[4]*levels
        if b=="仅前 5 天":
            logits[5:]=-np.inf
        weights=np.exp(logits)/np.exp(logits).sum()
        return {"响应绝对均值":np.abs(out).mean(),"第 5 天加权值":weights@levels,"未来权重":percent(sum(weights[5:]))},[
            dict(kind="grid",title="原图与卷积响应 · 蓝正橙负",original=mask.tolist(),values=out.round(4).tolist()),
            bars("日权重（%）· 输入 "+ " / ".join(map(str,levels)),list("1234567"),weights*100)]
    if ch==13:
        # 0..4 moisture units. Water adds two units before daily evaporation.
        def step(s,act):
            after=max(0,min(4,s+2*act)-1)
            return after,-(4 if after==0 else 0)-b*2*act
        Q=np.zeros((5,2))
        for episode in range(300):
            s=int(rng.integers(5))
            for _ in range(24):
                act=int(rng.integers(2) if rng.random()<.3 else Q[s].argmax())
                nxt,r=step(s,act)
                Q[s,act]+=.3*(r+a*Q[nxt].max()-Q[s,act])
                s=nxt
        trace=[2]
        water=reward=0
        for _ in range(24):
            act=int(Q[trace[-1]].argmax())
            nxt,r=step(trace[-1],act)
            trace.append(nxt)
            reward+=r
            water+=act*2
        return {"总回报（未折扣）":reward,"总用水量":water,"缺水次数":trace.count(0)},[
            lines("初始湿度 2 · 每步蒸发 1，灌溉加 2（上限 4），湿度为零扣 4 分",湿度=trace)]
    raise ValueError("无此章节")
