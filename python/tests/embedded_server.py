"""FastAPI backend for tests/ui.test.mjs. TLS terminates at the loopback test server."""

import socket
import sys
from urllib.parse import urlencode

import conftest as oidc
import httpx
import uvicorn
from fastapi import Request
from fastapi.responses import RedirectResponse
from joserfc.jwk import RSAKey

from seer_authority import MemoryStore


def browser_app(port: int):
    site = f"https://127.0.0.1:{port}"
    frame = f"https://localhost:{port}"
    oidc.ISSUER = "https://[::1]/path/oidc"
    issuer = oidc.Issuer(RSAKey.generate_key(2048, {"kid": "one", "alg": "RS256", "use": "sig"}))
    auth = oidc.configure(issuer, MemoryStore(), app_url=site, frame_origin=frame)
    app = oidc.application(auth)

    @app.post("/api/v1/frame")
    async def consent(request: Request):
        location = issuer.metadata["authorization_endpoint"] + "?" + request.url.query
        grant = issuer.authorize(httpx.Response(303, headers={"location": location}))
        return RedirectResponse(site + "/auth/callback?" + urlencode(grant), status_code=303)

    return app


if __name__ == "__main__":
    with socket.create_server(("127.0.0.1", 0)) as listener:
        config = uvicorn.Config(
            browser_app(int(sys.argv[1])),
            access_log=False,
            forwarded_allow_ips="127.0.0.1",
            log_level="warning",
        )
        print(listener.getsockname()[1], flush=True)
        uvicorn.Server(config).run(sockets=[listener])
