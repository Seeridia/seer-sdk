"""Run with uvicorn app:create_app --factory --no-access-log."""

import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from html import escape
from typing import Annotated

from fastapi import Depends, FastAPI, Request, Response
from fastapi.responses import HTMLResponse
from seer_authority import Auth, MemoryStore, Session, SQLiteStore, create_auth


def build_app(auth: Auth) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            if isinstance(auth.store, MemoryStore):
                auth.store.close()

    app = FastAPI(lifespan=lifespan)
    auth.install(app)

    @app.get("/", response_class=HTMLResponse)
    async def home(request: Request) -> HTMLResponse:
        session = await auth.get_session(request)
        if session:
            name = escape(session["user"]["displayName"])
            body = f"""
                <p>Signed in as <strong>{name}</strong></p>
                <p><a href="/api/me">View my profile</a></p>
                <form method="post" action="/auth/logout">
                  <button>Sign out of this app</button>
                </form>
                <p role="status"></p>
                <script>
                  document.querySelector("form").onsubmit = async (event) => {{
                    event.preventDefault()
                    try {{
                      const response = await fetch("/auth/logout", {{
                        method: "POST", body: new URLSearchParams(), redirect: "error"
                      }})
                      if (response.status === 204) return location.replace("/")
                    }} catch {{}}
                    document.querySelector('[role=status]').textContent = "Sign-out failed. Try again."
                  }}
                </script>"""
        else:
            body = """
                <form method="post" action="/auth/login">
                  <input type="hidden" name="returnTo" value="/">
                  <button>Sign in with SEER</button>
                  <button name="method" value="github">GitHub</button>
                  <button name="method" value="passkey">Passkey</button>
                </form>"""
        return HTMLResponse(
            '<!doctype html><html lang="en"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            "<title>SEER · FastAPI</title><main><h1>SEER · FastAPI</h1>"
            f"{body}</main></html>",
            headers={"Cache-Control": "private, no-store"},
        )

    @app.get("/api/me")
    async def me(
        response: Response, session: Annotated[Session, Depends(auth.require_session)]
    ) -> dict[str, str]:
        # Use (session["issuer"], session["subject"]) to find records in your database.
        response.headers["Cache-Control"] = "private, no-store"
        return {"id": session["user"]["id"], "displayName": session["user"]["displayName"]}

    return app


def create_app() -> FastAPI:
    return build_app(
        create_auth(store=SQLiteStore(os.environ["SEER_SQLITE_PATH"]), scopes=["profile"])
    )


def create_demo() -> FastAPI:
    return build_app(create_auth(store=MemoryStore(), demo=True, scopes=["profile"]))
