# print-app 을 Vercel(shingu-3dprint-print-app) 운영 배포. 사용: python3 scripts/deploy-print-app.py print-app
# 토큰은 환경 네트워크 시크릿(api.vercel.com)으로 프록시가 주입 — 코드에 토큰 없음
import os, sys, json, hashlib, urllib.request
ROOT = sys.argv[1]; TEAM = "team_KVHHkO55Msy3LsAiIjKOORup"; PROJECT = "shingu-3dprint-print-app"
API = "https://api.vercel.com"
def req(method, path, data=None, headers=None):
    h = {"Authorization": "Bearer proxy-injected"}; h.update(headers or {})
    r = urllib.request.Request(API + path + ("&" if "?" in path else "?") + "teamId=" + TEAM, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(r) as resp: return json.loads(resp.read() or b"{}")
    except urllib.error.HTTPError as e: return {"error": e.read().decode()[:400]}
files = []
for dp, dn, fn in os.walk(ROOT):
    dn[:] = [d for d in dn if not d.startswith(".") and d not in ("tests", "node_modules")]
    for f in fn:
        p = os.path.join(dp, f); b = open(p, "rb").read(); sha = hashlib.sha1(b).hexdigest()
        rel = "print-app/" + os.path.relpath(p, ROOT)
        res = req("POST", "/v2/files", b, {"Content-Type": "application/octet-stream", "x-vercel-digest": sha, "Content-Length": str(len(b))})
        if res.get("error"): print("upload fail", rel, res); sys.exit(1)
        files.append({"file": rel, "sha": sha, "size": len(b)})
print("uploaded", len(files))
body = {"name": PROJECT, "project": PROJECT, "target": "production", "files": files,
        "meta": {"note": "manual deploy of shingumaker/songha main"}}
res = req("POST", "/v13/deployments", json.dumps(body).encode(), {"Content-Type": "application/json"})
print(json.dumps({k: res.get(k) for k in ["id", "url", "readyState", "error"]}, ensure_ascii=False))
