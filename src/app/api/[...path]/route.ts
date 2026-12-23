export const dynamic = "force-dynamic";
async function proxy(request: Request, context: {params: Promise<{path:string[]}>}) {
  const origin = process.env.FITLAB_API_ORIGIN || "http://127.0.0.1:8000";
  if (!/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(origin)) return Response.json({detail:"计算服务地址配置不正确。"},{status:503});
  const {path} = await context.params;
  const url = `${origin}/${path.map(encodeURIComponent).join("/")}${new URL(request.url).search}`;
  try {
    const headersToForward:Record<string,string>={"Content-Type":request.headers.get("Content-Type") || "application/json"};
    if (request.method === 'POST' && request.headers.get('sec-fetch-site') === 'cross-site')
      return Response.json({detail:"请从本平台提交。"},{status:403});
    headersToForward["Cookie"]=request.headers.get("cookie")||"";
    if(request.headers.get("x-course-access")==="student")headersToForward["X-Course-Access"]="student";
    const scope=request.headers.get("x-learner-scope");
    if(scope)headersToForward["X-Learner-Scope"]=scope;
    if (path[0]==="course") {
      if(request.method==="POST" && (request.headers.get("X-Course-Action")!=="1" ||
        request.headers.get("sec-fetch-site")==="cross-site"))return Response.json({detail:"请从课程页提交。"},{status:403});
      headersToForward["X-Course-Action"]="1";
      if(request.headers.get("x-course-secure")==="1")headersToForward["X-Course-Secure"]="1";
    }
    if(path[0]==='learning-archive'&&request.headers.get('X-ModelPlanet-Archive')==='1')headersToForward['X-ModelPlanet-Archive']='1';
    const response = await fetch(url, {method:request.method, headers:headersToForward,
      body:request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer(),
      signal:request.signal, cache:"no-store"});
    const headers = new Headers({"Cache-Control":"no-store"});
    if(path[0]==="course"&&response.headers.has("set-cookie")) headers.set("set-cookie",response.headers.get("set-cookie")!);
    for (const key of ["Content-Type","Content-Disposition"]) { const value=response.headers.get(key); if(value)headers.set(key,value); }
    return new Response(response.body,{status:response.status,headers});
  } catch { return Response.json({detail:"计算服务暂未连接，请检查启动状态后重试。"},{status:503}); }
}
export {proxy as GET,proxy as POST,proxy as HEAD};
