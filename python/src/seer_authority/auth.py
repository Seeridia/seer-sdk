"""SEER v1 browser endpoints and server-side guards for ASGI applications."""

import hashlib
import inspect
import json
import os
import re
import secrets
from collections.abc import Awaitable, Callable, Sequence
from copy import deepcopy
from dataclasses import dataclass, replace
from typing import ParamSpec, TypeVar
from urllib.parse import urlsplit

import httpx
from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.requests import Request
from starlette.responses import JSONResponse, RedirectResponse, Response

from ._http import callback_page, error_response, fields, form, private
from ._oidc import Provider, origin
from .models import AuthError, Authorize, Connection, Flow, Outcome, Review, Session
from .store import MemoryStore, SQLiteStore, now_ms

_P = ParamSpec("_P")
_R = TypeVar("_R")
_POST = ("login", "cancel", "complete", "logout")
_GET = ("callback", "session", "connections")
_OPAQUE = re.compile(r"[A-Za-z0-9_-]{43}")
_STATE = re.compile(r"(?:frame\.)?[A-Za-z0-9_-]{43}")


def _cookie(request: Request, name: str) -> str:
    values = [
        item.strip().partition("=")[2]
        for header in request.headers.getlist("cookie")
        for item in header.split(";")
        if item.strip().startswith(name + "=")
    ]
    return values[0] if len(values) == 1 and _OPAQUE.fullmatch(values[0]) else ""


async def _db(method: Callable[_P, _R], *args: _P.args, **kwargs: _P.kwargs) -> _R:
    try:
        return await run_in_threadpool(method, *args, **kwargs)
    except AuthError:
        raise
    except Exception as exc:
        raise AuthError() from exc


async def _policy(check: Authorize | None, request: Request, session: Session) -> Review | None:
    if check is None:
        return None
    try:
        # A policy cannot accidentally add private claims to the returned profile.
        if inspect.iscoroutinefunction(check):
            decision = await check(request, deepcopy(session))
        else:
            decision = await run_in_threadpool(check, request, deepcopy(session))
            if inspect.isawaitable(decision):
                decision = await decision
    except Exception as exc:
        raise AuthError() from exc
    if isinstance(decision, Review):
        return decision
    if decision is not True:
        raise AuthError("access_denied")
    return None


async def _auth_error(request: Request, exc: Exception) -> Response:
    return error_response(exc if isinstance(exc, AuthError) else AuthError())


@dataclass(frozen=True)
class Auth:
    """Use create_auth() and install once, before serving requests."""

    provider: Provider
    app_url: str
    base_path: str
    store: SQLiteStore
    authorize: Authorize | None
    session_ttl_ms: int
    transaction_ttl_ms: int
    _namespace: str
    frame_origin: str | None = None

    def install(self, app: Starlette) -> None:
        """Register the protocol routes and JSON guard errors in FastAPI or Starlette."""
        app.add_exception_handler(AuthError, _auth_error)
        for action in (*_GET, *_POST):
            app.add_route(
                f"{self.base_path}/{action}",
                self.handle,
                methods=["POST" if action in _POST else "GET"],
                name=f"seer_{action}",
                include_in_schema=False,
            )

    def _key(self, kind: str, value: str) -> str:
        return hashlib.sha256(f"{self._namespace}:{kind}:{value}".encode()).hexdigest()

    def _cookie_name(self, kind: str) -> str:
        prefix = "__Host-" if self.app_url.startswith("https://") else ""
        return f"{prefix}seer-{self._namespace[:16]}-{kind}"

    def _set(self, response: Response, kind: str, value: str = "", ttl: int = 0) -> None:
        response.set_cookie(
            self._cookie_name(kind),
            value,
            max_age=(ttl + 999) // 1000,
            path="/",
            httponly=True,
            secure=self.app_url.startswith("https://"),
            samesite="lax",
        )

    def _read(self, request: Request, kind: str) -> str:
        value = _cookie(request, self._cookie_name(kind))
        return self._key(kind, value) if value else ""

    async def get_connections(self) -> list[Connection]:
        """Return this application's public shortcuts, or an empty list for older issuers."""
        try:
            return await self.provider.connections() or []
        except AuthError:
            raise
        except Exception:  # noqa: BLE001 - redact transport and malformed response details
            raise AuthError() from None

    async def get_session(self, request: Request) -> Session | None:
        """Return a server session, None for anonymous, or raise AuthError on denial/failure."""
        sid = self._read(request, "session")
        if not sid:
            return None
        session = await _db(self.store.session, sid)
        if session is not None and await _policy(self.authorize, request, session):
            raise AuthError("access_denied")
        return session

    async def require_session(self, request: Request) -> Session:
        """Use as Depends(auth.require_session) or await directly in Starlette."""
        session = await self.get_session(request)
        if session is None:
            raise AuthError("unauthorized")
        return session

    def require_permission(self, policy: Authorize) -> Callable[[Request], Awaitable[Session]]:
        """Add a route-specific permission check after the global authorization policy."""

        async def guard(request: Request) -> Session:
            session = await self.require_session(request)
            if await _policy(policy, request, session):
                raise AuthError("access_denied")
            return session

        return guard

    async def handle(self, request: Request) -> Response:
        action = request.scope["path"].rsplit("/", 1)[-1]
        try:
            if action not in (*_GET, *_POST):
                raise AuthError("invalid_request")
            if request.method != ("POST" if action in _POST else "GET"):
                raise AuthError("method_not_allowed")
            if action == "callback":
                return await self._callback(request)
            if str(request.url) != f"{self.app_url}{self.base_path}/{action}":
                raise AuthError("invalid_request")
            if action == "connections":
                return private(JSONResponse({"connections": await self.get_connections()}))
            if action == "session":
                try:
                    session = await self.get_session(request)
                except AuthError as exc:
                    if exc.code != "access_denied":
                        raise
                    session = None
                payload = (
                    {"status": "anonymous"}
                    if session is None
                    else {"status": "authenticated", "user": session["user"]}
                )
                response = private(JSONResponse(payload))
                if self.frame_origin:
                    response.headers["Seer-Frame-Origin"] = self.frame_origin
                return response
            params = await form(request, self.app_url, action)
            if action == "login":
                return await self._login(request, params)
            browser = self._read(request, "browser")
            if action == "logout":
                await _db(self.store.logout, browser, self._read(request, "session"))
                response = private(Response(status_code=204))
                self._set(response, "session")
                self._set(response, "browser")
                return response
            attempt = self._key("attempt", params["attempt"])
            if action == "cancel":
                await _db(self.store.cancel, browser, attempt, self.transaction_ttl_ms)
                return private(Response(status_code=204))
            return await self._complete(request, browser, attempt)
        except Exception as exc:  # noqa: BLE001 - do not echo upstream errors
            error = exc if isinstance(exc, AuthError) else AuthError()
            if action == "callback":
                return callback_page(Outcome(error=error.code))
            return error_response(error)

    async def _login(self, request: Request, params: dict[str, str]) -> Response:
        binding = secrets.token_urlsafe(32)
        attempt = params.get("attempt")
        embedded = params.get("mode") == "embedded"
        if embedded and self.frame_origin is None:
            raise AuthError("invalid_request")
        state = ("frame." if embedded else "") + secrets.token_urlsafe(32)
        url, flow = await self.provider.begin(
            state, params.get("returnTo", "/"), attempt, params.get("method")
        )
        if embedded:
            url = f"{self.frame_origin}/api/v1/frame?{urlsplit(url).query}"
            flow = replace(flow, embedded=True)
        await _db(
            self.store.start,
            self._key("browser", binding),
            self._read(request, "browser"),
            self._read(request, "session"),
            self._key("state", state),
            self._key("attempt", attempt) if attempt else None,
            flow,
            self.transaction_ttl_ms,
        )
        response = private(RedirectResponse(url, status_code=303))
        self._set(response, "browser", binding, self.transaction_ttl_ms)
        self._set(response, "session")
        return response

    async def _verify(self, request: Request, flow: Flow, params: dict[str, str]) -> Outcome:
        try:
            subject, user = await self.provider.verify(flow, params)
            session: Session = {
                "issuer": self.provider.issuer,
                "subject": subject,
                "user": user,
                "expiresAt": now_ms() + self.session_ttl_ms,
            }
            review = await _policy(self.authorize, request, session)
            if review:
                return Outcome(reference=review.reference)
            return Outcome(session=session)
        except AuthError as exc:
            return Outcome(error=exc.code)
        except Exception:  # noqa: BLE001 - transport and provider errors are private
            return Outcome(error="verification_unavailable")

    async def _callback(self, request: Request) -> Response:
        try:
            params = fields(request.scope["query_string"])
        except AuthError as exc:
            raise AuthError("callback_mismatch") from exc
        accepted = {"state", "iss", "code"}
        if "error" in params:
            accepted = {"state", "iss", "error", "error_description", "error_uri"}
        if (
            str(request.url).partition("?")[0] != self.provider.redirect_uri
            or params.keys() - accepted
            or params.get("iss") != self.provider.issuer
            or not _STATE.fullmatch(params.get("state", ""))
            or not 1 <= len(params.get("error", params.get("code", ""))) <= 1024
        ):
            raise AuthError("callback_mismatch")
        browser = self._read(request, "browser")
        # Cross-site iframe navigation omits Lax cookies. The marker selects a static
        # page only. The same-origin request must still prove ownership and state.
        if (
            self.frame_origin
            and params["state"].startswith("frame.")
            and request.headers.get("sec-fetch-dest") == "iframe"
            and request.headers.get("sec-fetch-site") == "cross-site"
            and not browser
        ):
            return callback_page(Outcome(), embedded=True)
        if self._read(request, "session"):
            raise AuthError("attempt_expired")
        state = self._key("state", params["state"])
        flow = await _db(self.store.claim, browser, state)
        result = await self._verify(request, flow, params)
        sid = secrets.token_urlsafe(32)
        await _db(self.store.finish, browser, state, result, self._key("session", sid))
        if flow.attempt or result.session is None:
            return callback_page(result, flow.attempt, flow.embedded)
        response = private(RedirectResponse(flow.return_to, status_code=303))
        self._set(response, "session", sid, self.session_ttl_ms)
        return response

    async def _complete(self, request: Request, browser: str, attempt: str) -> Response:
        sid = secrets.token_urlsafe(32)
        if self._read(request, "session"):
            raise AuthError("attempt_expired")
        result = await _db(self.store.take_result, browser, attempt)
        if result is None:
            return private(JSONResponse({"status": "pending"}, status_code=202))
        if result.reference:
            return private(JSONResponse({"status": "review", "reference": result.reference}, 403))
        if result.session is None:
            raise AuthError(result.error or "verification_unavailable")
        try:
            if await _policy(self.authorize, request, result.session):
                raise AuthError("access_denied")
        except AuthError:
            await _db(self.store.cancel, browser, attempt, self.transaction_ttl_ms)
            raise
        await _db(self.store.commit, browser, attempt, result, self._key("session", sid))
        response = private(
            JSONResponse({"status": "authenticated", "user": result.session["user"]})
        )
        self._set(response, "session", sid, max(0, result.session["expiresAt"] - now_ms()))
        return response


def _setting(name: str, value: str | None) -> str:
    value = os.environ.get(name) if value is None else value
    if not value or value != value.strip():
        raise ValueError(f"Configure {name} with a non-empty value without surrounding whitespace")
    return value


def create_auth(
    *,
    store: SQLiteStore,
    issuer: str | None = None,
    frame_origin: str | None = None,
    client_id: str | None = None,
    client_secret: str | None = None,
    app_url: str | None = None,
    base_path: str = "/auth",
    scopes: Sequence[str] = (),
    public_id_secret: str | None = None,
    authorize: Authorize | None = None,
    session_ttl_ms: int = 28_800_000,
    transaction_ttl_ms: int = 600_000,
    demo: bool = False,
    transport: httpx.AsyncBaseTransport | None = None,
) -> Auth:
    """Use the four SEER_* settings unless explicit server configuration is provided."""
    if not isinstance(store, SQLiteStore) or (isinstance(store, MemoryStore) and not demo):
        raise ValueError("Provide SQLiteStore(path) or explicitly use MemoryStore() with demo=True")
    issuer = _setting("SEER_ISSUER", issuer)
    client_id = _setting("SEER_CLIENT_ID", client_id)
    secret = _setting("SEER_CLIENT_SECRET", client_secret)
    site = _setting("SEER_APP_URL", app_url).removesuffix("/")
    if frame_origin is None:
        frame_origin = os.getenv("SEER_FRAME_ORIGIN")
    origin(issuer, demo=demo)
    if frame_origin is not None and (
        origin(frame_origin, demo=demo) != frame_origin
        or "*" in frame_origin
        or urlsplit(frame_origin).hostname in (urlsplit(site).hostname, urlsplit(issuer).hostname)
    ):
        raise ValueError("SEER_FRAME_ORIGIN must be an exact origin on a separate host")
    if "/.well-known/" in issuer:
        raise ValueError("Use the issuer URL, not its discovery document")
    if authorize is not None and not callable(authorize):
        raise ValueError("authorize must be callable")
    if origin(site, demo=demo) != site:
        raise ValueError("SEER_APP_URL must be the exact site origin")
    if not re.fullmatch(r"(?:/[A-Za-z0-9_-]+)+", base_path):
        raise ValueError("Use a path such as /auth or /api/auth")
    if not all(type(n) is int and n > 0 for n in (session_ttl_ms, transaction_ttl_ms)):
        raise ValueError("Lifetimes must be positive integer milliseconds")
    if set(scopes) - {"openid", "profile", "email"}:
        raise ValueError("Supported scopes are openid, profile and email")
    provider = Provider(
        issuer,
        client_id,
        secret,
        site + base_path + "/callback",
        tuple(dict.fromkeys(("openid", *scopes))),
        secret if public_id_secret is None else _setting("public_id_secret", public_id_secret),
        transport,
    )
    namespace = hashlib.sha256(
        json.dumps([issuer, client_id, site, base_path]).encode()
    ).hexdigest()
    return Auth(
        provider,
        site,
        base_path,
        store,
        authorize,
        session_ttl_ms,
        transaction_ttl_ms,
        namespace,
        frame_origin,
    )
