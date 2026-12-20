"""Optional student-only LAN entry. Never expose the local workbench or its API."""
import os
import re

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.responses import RedirectResponse

app = FastAPI(openapi_url=None, docs_url=None, redoc_url=None)
WEB_PORT = int(os.environ.get("FITLAB_CLASS_WEB_PORT", "3000"))
WHEAT_ONLY = os.environ.get("FITLAB_WHEAT_ONLY") == "1"
WHEAT_ROUTES = {
    "GET": {"student", "api/wheat/data", "brand/model-planet.svg"},
    "POST": {"api/course/wheat-live/" + action for action in ("join", "check", "vote", "exit", "coach")},
}
ROUTES = {
    "GET": {"course", "api/course/status", "api/course/board", "api/course/lab",
            "api/course/practice","api/course/profile","api/course/review",
            "api/wheat/data", "brand/model-planet.svg"},
    "POST": {"api/course/auth", "api/course/logout", "api/course/control",
             "api/course/work", "api/course/lab", "api/course/coach","api/course/practice","api/course/evaluate"},
}


@app.api_route("/{path:path}",methods=["GET","POST"])
async def handle(path:str,request:Request):
    if not path:
        return RedirectResponse("/student" if WHEAT_ONLY else "/course")
    # Turbopack names may include [turbopack] or @swc in development builds.
    asset=request.method=="GET" and re.fullmatch(r"_next/static/[\w./@\[\]-]+\.(js|css|woff2?)", path) and ".." not in path
    if not asset and path not in WHEAT_ROUTES[request.method] and (WHEAT_ONLY or path not in ROUTES[request.method]):
        return Response(status_code=404)
    headers={"X-Course-Access":"student","X-Course-Secure":"1" if request.url.scheme=="https" else "0"}
    if path.startswith("api/course/"):
        headers["Cookie"]=request.headers.get("cookie","")
    body=bytearray()
    if request.method=="POST":
        if request.headers.get("sec-fetch-site")=="cross-site" or request.headers.get("content-type")!="application/json":
            return Response(status_code=403)
        headers["Content-Type"]="application/json"
        headers["X-Course-Action"]=request.headers.get("x-course-action","")
        async for part in request.stream():
            body.extend(part)
            if len(body)>750000:
                return Response(status_code=413)
    # Explicitly construct the upstream URL. No forwarding of rewrites, host, or redirect targets.
    try:
        long_request = path in ("api/course/evaluate", "api/course/wheat-live/coach")
        async with httpx.AsyncClient(trust_env=False,timeout=105 if long_request else 30) as client:
            res=await client.request(request.method, f"http://127.0.0.1:{WEB_PORT}/{path}",
                                     headers=headers,params=dict(request.query_params),content=bytes(body))
    except httpx.HTTPError:
        return Response("请先在教师电脑启动课程中心。",status_code=503)
    output={k:v for k,v in res.headers.items() if k.lower() in ("content-type","cache-control","set-cookie")}
    output["X-Frame-Options"]="DENY"
    return Response(res.content,status_code=res.status_code,headers=output)
