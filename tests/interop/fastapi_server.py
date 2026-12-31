"""Loopback-only browser fixture. The example owns every /auth route and /api/me."""

import socket
import sys
from pathlib import Path
from urllib.parse import urlencode

import httpx
import uvicorn
from fastapi import HTTPException, Request, Response
from fastapi.responses import HTMLResponse, RedirectResponse
from joserfc.jwk import RSAKey
from seer_authority import MemoryStore

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "python/tests"), str(ROOT / "examples/fastapi")]

import conftest as oidc
from app import build_app


def browser_app(port, bundle):
    site = f"http://127.0.0.1:{port}"
    callback = site + "/auth/callback"
    # Give the fixture its own browser origin and cookie jar in this subprocess.
    oidc.ISSUER = f"http://localhost:{port}/api/auth"
    issuer = oidc.Issuer(RSAKey.generate_key(2048, {"kid": "one", "alg": "RS256", "use": "sig"}))
    issuer.connections = httpx.Response(
        200,
        json={"connections": [{"id": "github", "label": "GitHub"}, {"id": "google", "label": "Google"}]},
    )
    auth = oidc.configure(issuer, MemoryStore(), app_url=site, scopes=["profile", "email"])
    app = build_app(auth)

    @app.get("/vue", response_class=HTMLResponse)
    async def vue():
        return '<!doctype html><main id="app"></main><script src="/vue.js"></script>'

    @app.get("/vue.js")
    async def script():
        return Response(bundle, media_type="text/javascript")

    @app.api_route("/api/auth/oauth2/authorize", methods=["GET", "POST"])
    async def consent(request: Request):
        params = request.query_params
        if params.get("redirect_uri") != callback or params.get("seer_method") not in ("github", "google"):
            raise HTTPException(400)
        if request.method == "GET":
            return HTMLResponse(
                '<form method="post"><button name="decision" value="allow">Allow</button>'
                '<button name="decision" value="deny">Deny</button></form>'
            )
        decision = await request.body()
        if decision == b"decision=allow":
            # Reuse the Python suite's authorization checks, code registry, PKCE and signed tokens.
            grant = issuer.authorize(httpx.Response(303, headers={"location": str(request.url)}))
        elif decision == b"decision=deny":
            grant = {"iss": oidc.ISSUER, "state": params["state"], "error": "access_denied"}
        else:
            raise HTTPException(400)
        return RedirectResponse(callback + "?" + urlencode(grant), status_code=303)

    return app


if __name__ == "__main__":
    with socket.create_server(("127.0.0.1", 0)) as listener:
        port = listener.getsockname()[1]
        app = browser_app(port, sys.stdin.buffer.read())
        config = uvicorn.Config(app, access_log=False, proxy_headers=False, log_level="warning")
        print(f"http://127.0.0.1:{port}", flush=True)
        uvicorn.Server(config).run(sockets=[listener])
