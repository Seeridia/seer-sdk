"""Small, bounded v1 form and response helpers."""

import re
import secrets
from urllib.parse import parse_qsl, unquote

from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, Response

from .models import AuthError, Outcome, connection_id

_PRIVATE = {
    "Cache-Control": "private, no-store",
    "Pragma": "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
}
_ATTEMPT = re.compile("[a-f0-9]{32}")


def private(response: Response) -> Response:
    response.headers.update(_PRIVATE)
    return response


def error_response(error: AuthError) -> Response:
    return private(JSONResponse({"error": error.code}, status_code=error.status))


def fields(raw: bytes) -> dict[str, str]:
    if len(raw) > 8192:
        raise AuthError("invalid_request")
    try:
        pairs = parse_qsl(raw.decode(), keep_blank_values=True, errors="strict", max_num_fields=16)
    except ValueError as exc:
        raise AuthError("invalid_request") from exc
    values = dict(pairs)
    if len(pairs) != len(values):
        raise AuthError("invalid_request")
    return values


async def form(request: Request, app_url: str, action: str) -> dict[str, str]:
    if request.headers.getlist("origin") != [app_url]:
        raise AuthError("invalid_origin")
    content_types = request.headers.getlist("content-type")
    if not content_types and action == "logout":
        async for chunk in request.stream():
            if chunk:
                raise AuthError("invalid_content_type")
        return {}
    if (
        len(content_types) != 1
        or content_types[0].split(";")[0].strip().lower() != "application/x-www-form-urlencoded"
    ):
        raise AuthError("invalid_content_type")
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > 8192:
            raise AuthError("invalid_request")
        raw.extend(chunk)
    params = fields(bytes(raw))
    if "attempt" in params and not _ATTEMPT.fullmatch(params["attempt"]):
        raise AuthError("invalid_request")
    if action == "login":
        if params.keys() - {"attempt", "returnTo", "method", "mode"}:
            raise AuthError("invalid_request")
        if "mode" in params and (
            params["mode"] != "embedded" or "attempt" not in params or "method" in params
        ):
            raise AuthError("invalid_request")
        method = params.get("method")
        if method is not None and method != "passkey" and not connection_id(method):
            raise AuthError("invalid_request")
        path = params.get("returnTo", "/")
        if len(path) > 2048:
            raise AuthError("invalid_request")
        # Reject control characters, protocol-relative URLs and encoded separators.
        for _ in range(3):
            if (
                not path.startswith("/")
                or path.startswith("//")
                or re.search(r"[\x00-\x1f\x7f\\]", path)
            ):
                raise AuthError("invalid_request")
            path = unquote(path)
    elif action == "logout":
        if params:
            raise AuthError("invalid_request")
    elif params.keys() != {"attempt"}:
        raise AuthError("invalid_request")
    return params


def callback_page(result: Outcome, attempt: str | None = None, embedded: bool = False) -> Response:
    # Only static text, a validated reference, or a 32-hex channel ID can enter this page.
    nonce = secrets.token_urlsafe(24)
    script = 'history.replaceState(null, "", location.pathname);'
    if embedded:
        status = 200
        text = "正在确认登录…"
        if attempt:
            script += (
                'window.parent.postMessage({type:"seer:ready",attempt:"'
                + attempt
                + '"},location.origin)'
            )
        else:
            script = "const callback = location.href;" + script + "location.replace(callback)"
    elif attempt:
        status = 200
        text = "Return to the original window to finish signing in."
        script += (
            'try { const channel = new BroadcastChannel("seer.auth.' + attempt + '");'
            'channel.postMessage({type:"ready"}); channel.close(); } catch {} window.close();'
        )
    elif result.reference:
        status = 403
        text = f"Enrollment awaiting review. Reference <code>{result.reference}</code>"
    else:
        error = AuthError(result.error or "verification_unavailable")
        status = error.status
        text = f"Sign-in failed (<code>{error.code}</code>). Return to the app and try again."
    ancestors = "self" if embedded else "none"
    lang = "zh-CN" if embedded else "en"
    response = private(
        HTMLResponse(
            f'<!doctype html><html lang="{lang}"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<title>Sign in</title><script nonce="{nonce}">{script}</script>'
            f'<main><p role="status">{text}</p></main></html>',
            status_code=status,
            headers={
                "Content-Security-Policy": (
                    f"default-src 'none'; script-src 'nonce-{nonce}'; "
                    f"base-uri 'none'; frame-ancestors '{ancestors}'; form-action 'none'"
                )
            },
        )
    )
    if embedded:
        response.headers["X-Frame-Options"] = "SAMEORIGIN"
    return response
