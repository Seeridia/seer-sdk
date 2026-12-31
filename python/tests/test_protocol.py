import hashlib
import hmac
import json
import time

import httpx
import pytest
from conftest import (
    ATTEMPT,
    CLIENT,
    ISSUER,
    ORIGIN,
    SECRET,
    SITE,
    SUB,
    application,
    b64,
    client_for,
    configure,
    post,
    start,
)
from starlette.applications import Starlette
from starlette.responses import JSONResponse

from seer_authority import Review


async def test_connections_and_shortcuts(issuer, store):
    auth = configure(issuer, store, base_path="/site/auth")
    entries = [
        {"id": "github", "label": "GitHub"},
        {"id": "google", "label": "Google"},
        {"id": "campus", "label": "学校账户"},
        {"id": "a-" + "0" * 30, "label": "School"},
    ]
    issuer.connections = httpx.Response(
        200, json={"connections": [dict(item, providerId="private") for item in entries]}
    )
    async with client_for(application(auth)) as browser:
        res = await browser.get("/site/auth/connections", headers={"Cookie": "unrelated=cookie"})
        assert res.status_code == 200 and res.json() == {"connections": entries}
        assert res.headers["cache-control"] == "private, no-store"
        assert await auth.get_connections() == entries
        assert (await browser.get("/site/auth/connections?client_id=other")).status_code == 400
        assert (await browser.post("/site/auth/connections")).status_code == 405
        for item in entries:
            cb = await start(browser, issuer, path="/site/auth", method=item["id"])
            assert issuer.codes[cb["code"]]["seer_method"] == item["id"]
            assert (await browser.get("/site/auth/callback", params=cb)).status_code == 303
        issuer.connections = httpx.Response(200, json={"connections": []})
        for method in ["other", "campus", "github"]:
            res = await browser.post("/site/auth/login", headers=ORIGIN, data={"method": method})
            assert res.status_code == 400 and "set-cookie" not in res.headers


async def test_legacy_connections_and_invalid_responses(client, issuer):
    for method in ["", "qq", "password", "email", "Google", "a\n", "9a", "a" * 33, "a/b"]:
        res = await client.post("/auth/login", headers=ORIGIN, data={"method": method})
        assert res.status_code == 400
    assert not issuer.calls
    assert (await client.get("/auth/connections")).json() == {"connections": []}
    await start(client, issuer, method="github")
    res = await client.post("/auth/login", headers=ORIGIN, data={"method": "campus"})
    assert res.status_code == 400
    issuer.connections = httpx.Response(403, text="private")
    assert (await client.get("/auth/connections")).status_code == 403
    res = await client.post("/auth/login", headers=ORIGIN, data={"method": "github"})
    assert res.status_code == 403
    await start(client, issuer, method="passkey")
    duplicate = {"id": "campus", "label": "Campus"}
    for upstream in [
        httpx.Response(302, headers={"location": "https://other.example"}),
        httpx.Response(500, text="private"),
        httpx.Response(200, json={"connections": [duplicate, duplicate]}),
        httpx.Response(200, json={"connections": [{"id": "passkey", "label": "fake"}]}),
        httpx.Response(200, json={"connections": [{"id": "campus", "label": " "}]}),
        httpx.Response(200, json={"connections": [None]}),
        httpx.Response(200, json={}),
    ]:
        issuer.connections = upstream
        for res in (
            await client.get("/auth/connections"),
            await client.post("/auth/login", headers=ORIGIN, data={"method": "campus"}),
        ):
            assert res.status_code == 503 and res.json() == {"error": "verification_unavailable"}


async def test_redirect_and_logout(issuer, store):
    auth = configure(issuer, store, scopes=["profile", "email"])
    seen = []
    app = application(auth)

    async def inspect(request):
        seen.append(await auth.get_session(request))
        return JSONResponse({})

    app.add_route("/inspect", inspect)
    async with client_for(app) as browser:
        anon = await browser.get("/auth/session")
        assert anon.json() == {"status": "anonymous"}
        assert anon.headers["cache-control"] == "private, no-store"
        assert (await browser.get("/private")).status_code == 401
        cb = await start(browser, issuer, method="github", returnTo="/folder?q=one#part")
        grant = issuer.codes[cb["code"]]
        assert grant["scope"] == "openid profile email" and grant["seer_method"] == "github"
        assert grant["redirect_uri"] == SITE + "/auth/callback"
        response = await browser.get("/auth/callback", params=cb)
        assert response.status_code == 303, response.text
        assert response.headers["location"] == "/folder?q=one#part"
        cookie = response.headers["set-cookie"]
        assert cookie.startswith("__Host-") and "Domain=" not in cookie
        for flag in ("HttpOnly", "Secure", "SameSite=lax", "Path=/"):
            assert flag in cookie
        profile = await browser.get("/auth/session")
        message = json.dumps([ISSUER, CLIENT, SUB], separators=(",", ":")).encode()
        public_id = b64(hmac.digest(SECRET.encode(), message, hashlib.sha256))
        assert profile.json() == {
            "status": "authenticated",
            "user": {
                "id": public_id,
                "displayName": "Test User",
                "username": "test-user",
                "avatarUrl": "https://img.test/avatar",
            },
        }
        await browser.get("/inspect")
        assert set(seen[0]) == {"issuer", "subject", "expiresAt", "user"}
        assert seen[0]["issuer"] == ISSUER and seen[0]["subject"] == SUB
        assert seen[0]["expiresAt"] > time.time() * 1000
        assert (await browser.get("/private")).json() == {"id": public_id}
        forbidden = await browser.get("/denied")
        assert forbidden.status_code == 403 and forbidden.json() == {"error": "access_denied"}
        assert (await browser.get("/auth/callback", params=cb)).status_code == 404
        assert issuer.calls.count(ISSUER + "/oauth2/token") == 1
        old = dict(browser.cookies)
        logged_out = await browser.post("/auth/logout", headers=ORIGIN)
        assert logged_out.status_code == 204 and not browser.cookies
        async with client_for(app, cookies=old) as stale:
            assert (await stale.get("/auth/session")).json() == {"status": "anonymous"}
            assert (await stale.get("/private")).status_code == 401


async def test_popup_no_credentials_and_single_pickup(issuer, client):
    cb = await start(client, issuer, method="passkey", attempt=ATTEMPT)
    grant = issuer.codes[cb["code"]]
    assert grant["scope"] == "openid" and grant["seer_method"] == "passkey"
    pending = await post(client, "complete")
    assert pending.status_code == 202 and pending.json() == {"status": "pending"}
    page = await client.get("/auth/callback", params=cb)
    assert page.status_code == 200 and "set-cookie" not in page.headers
    assert page.headers["referrer-policy"] == "no-referrer"
    assert "script-src 'nonce-" in page.headers["content-security-policy"]
    assert f'BroadcastChannel("seer.auth.{ATTEMPT}")' in page.text
    assert 'postMessage({type:"ready"})' in page.text
    for private in [SECRET, SUB, cb["state"], cb["code"], grant["nonce"], "private-access"]:
        assert private not in page.text
    assert (await client.get("/auth/session")).json() == {"status": "anonymous"}
    done = await post(client, "complete")
    assert done.status_code == 200
    assert done.json() == (await client.get("/auth/session")).json()
    assert set(done.json()["user"]) == {"id", "displayName"}
    assert (await post(client, "complete")).json() == {"error": "attempt_expired"}
    repeated = await client.post("/auth/login", headers=ORIGIN, data={"attempt": ATTEMPT})
    assert repeated.status_code == 404


@pytest.mark.parametrize("result", [False, Review("review_42"), "error"])
async def test_authorization_decisions(issuer, store, result):
    async def authorize(request, session):
        assert session["subject"] == SUB
        if result == "error":
            raise RuntimeError("sensitive failure")
        return result

    async with client_for(application(configure(issuer, store, authorize=authorize))) as c:
        cb = await start(c, issuer, attempt=ATTEMPT)
        page = await c.get("/auth/callback", params=cb)
        assert page.status_code == 200 and "review_42" not in page.text
        response = await post(c, "complete")
        assert "set-cookie" not in response.headers
        if isinstance(result, Review):
            assert response.status_code == 403
            assert response.json() == {"status": "review", "reference": result.reference}
        elif result == "error":
            assert response.status_code == 503
            assert response.json() == {"error": "verification_unavailable"}
        else:
            assert response.status_code == 403 and response.json() == {"error": "access_denied"}
        assert (await c.get("/private")).status_code == 401


async def test_starlette_custom_prefix_and_policy_recheck(issuer, store):
    allowed = True

    def policy(request, session):
        session["user"]["internal"] = "private"
        if allowed is None:
            raise RuntimeError("not reachable")
        return allowed

    app = Starlette()
    issuer.profile.update(email="person@example.test", email_verified=True)
    auth = configure(issuer, store, authorize=policy, scopes=["email"], base_path="/account/sso")
    auth.install(app)

    async def protected(request):
        session = await auth.require_session(request)
        return JSONResponse(session["user"])

    app.add_route("/protected", protected)
    async with client_for(app) as c:
        assert (await c.get("/auth/session")).status_code == 404
        cb = await start(c, issuer, "/account/sso")
        assert issuer.codes[cb["code"]]["redirect_uri"] == SITE + "/account/sso/callback"
        assert (await c.get("/account/sso/callback", params=cb)).status_code == 303
        user = (await c.get("/protected")).json()
        assert user["email"] == "person@example.test" and "internal" not in user
        allowed = False
        assert (await c.get("/protected")).status_code == 403
        allowed = None
        for route in ("/account/sso/session", "/protected"):
            failure = await c.get(route)
            assert failure.status_code == 503 and failure.json() == {
                "error": "verification_unavailable"
            }


@pytest.mark.parametrize("action", ["login", "complete", "cancel", "logout"])
async def test_strict_origin(client, issuer, action):
    for headers in [
        {},
        {"origin": SITE + "/"},
        {"origin": "null"},
        {"origin": "https://other.test"},
        [("origin", SITE), ("origin", SITE)],
    ]:
        response = await client.post("/auth/" + action, data={"attempt": ATTEMPT}, headers=headers)
        assert response.status_code == 403 and response.json() == {"error": "invalid_origin"}
    assert issuer.calls == []


async def test_forms_reject_ambiguous_or_unsafe_input(client, issuer):
    for value in [
        "//other.test",
        "https://other.test",
        "/\\other",
        "/%2fother",
        "/%255Cother",
        "/\nother",
    ]:
        r = await client.post("/auth/login", headers=ORIGIN, data={"returnTo": value})
        assert r.status_code == 400
    for form in [
        "attempt=ABC",
        "method=bad_id",
        "attempt=",
        "method=github&method=passkey",
        "other=yes",
        "returnTo=/" + "a" * 8200,
    ]:
        r = await client.post(
            "/auth/login",
            headers={**ORIGIN, "Content-Type": "application/x-www-form-urlencoded"},
            content=form,
        )
        assert r.status_code == 400
    assert (await client.post("/auth/login", headers=ORIGIN, json={})).status_code == 415
    assert (await post(client, "cancel", "a" * 33)).status_code == 400
    assert issuer.calls == []


async def test_callback_validation_precedes_exchange(client, issuer):
    cb = await start(client, issuer)
    for params in [
        {**cb, "iss": ISSUER + "/"},
        {"code": cb["code"], "state": cb["state"]},
        {**cb, "unknown": "x"},
        {**cb, "error": "access_denied"},
        {**cb, "state": "t" * 43},
        [*cb.items(), ("iss", ISSUER)],
        {"iss": ISSUER + "x", "state": cb["state"], "error": "access_denied"},
    ]:
        bad = await client.get("/auth/callback", params=params)
        assert bad.status_code in (400, 404) and cb["code"] not in bad.text
    assert len(issuer.calls) == 1
    assert (await client.get("/auth/callback", params=cb)).status_code == 303


async def test_provider_denial_is_sanitized(client, issuer):
    cb = await start(client, issuer)
    cb.pop("code")
    response = await client.get(
        "/auth/callback",
        params={**cb, "error": "access_denied", "error_description": "<script>private()</script>"},
    )
    assert response.status_code == 403 and "access_denied" in response.text
    assert "private()" not in response.text and len(issuer.calls) == 1


async def start_embedded(browser, issuer, origin):
    res = await browser.post(
        "/auth/login", headers=ORIGIN, data={"mode": "embedded", "attempt": ATTEMPT}
    )
    target, query = res.headers["location"].split("?", 1)
    assert target == origin + "/api/v1/frame"
    res.headers["location"] = issuer.metadata["authorization_endpoint"] + "?" + query
    return issuer.authorize(res)


async def test_cross_site_frame_requires_bound_retry(issuer, store):
    origin = "https://frame.example.org"
    app = application(configure(issuer, store, frame_origin=origin))
    frame = {"Sec-Fetch-Dest": "iframe", "Sec-Fetch-Site": "cross-site"}
    async with client_for(app) as owner, client_for(app) as stranger:
        cb = await start_embedded(owner, issuer, origin)
        page = await stranger.get("/auth/callback", params=cb, headers=frame)
        assert page.status_code == 200 and "set-cookie" not in page.headers
        assert page.headers["x-frame-options"] == "SAMEORIGIN"
        assert "frame-ancestors 'self'" in page.headers["content-security-policy"]
        assert page.headers["cache-control"] == "private, no-store"
        assert "location.replace(callback)" in page.text
        for value in ("postMessage", ATTEMPT, cb["state"], cb["code"]):
            assert value not in page.text
        bad = await stranger.get("/auth/callback", params={**cb, "iss": SITE}, headers=frame)
        assert bad.status_code == 400
        for headers in (
            {**frame, "Sec-Fetch-Dest": "document"},
            {**frame, "Sec-Fetch-Site": "same-origin"},
            {},
        ):
            denied = await stranger.get("/auth/callback", params=cb, headers=headers)
            assert denied.status_code == 404
        popup = await start(stranger, issuer, attempt="a" * 32)
        async with client_for(app) as anonymous:
            unrelated = await anonymous.get("/auth/callback", params=popup, headers=frame)
            assert unrelated.status_code == 404
        assert (await stranger.get("/auth/callback", params=cb, headers=frame)).status_code == 404
        assert (await post(owner, "complete")).status_code == 202
        assert (await post(owner, "cancel")).status_code == 204
        assert (await owner.get("/auth/callback", params=cb)).status_code == 404
        assert (await post(owner, "cancel")).status_code == 204
        late = await post(owner, "complete")
        assert late.status_code == 409 and late.json() == {"error": "cancelled"}
        assert (await post(owner, "complete", "b" * 32)).status_code == 404
        assert issuer.metadata["token_endpoint"] not in issuer.calls


async def test_embedded_flow(issuer, store):
    frame = "https://frame.example.org"
    app = application(configure(issuer, store, frame_origin=frame))
    async with client_for(app) as browser:
        for body in (
            {"mode": "embedded"},
            {"mode": "embedded", "attempt": ATTEMPT, "method": "github"},
        ):
            assert (await browser.post("/auth/login", headers=ORIGIN, data=body)).status_code == 400
        cb = await start_embedded(browser, issuer, frame)
        page = await browser.get("/auth/callback", params=cb)
        assert page.headers["x-frame-options"] == "SAMEORIGIN"
        assert "frame-ancestors 'self'" in page.headers["content-security-policy"]
        assert "parent.postMessage" in page.text and "seer:ready" in page.text
        assert cb["code"] not in page.text and cb["state"] not in page.text
        assert (await post(browser, "complete")).status_code == 200
        assert (await post(browser, "complete")).status_code == 404
    for unsafe in [
        SITE,
        SITE + ":8443",
        "https://issuer.test:8443",
        "https://*.example.org",
        frame + "/unsafe",
        "http://frame.example.org",
    ]:
        with pytest.raises(ValueError):
            configure(issuer, store, frame_origin=unsafe)
