import asyncio

import pytest
from conftest import ATTEMPT, ORIGIN, SUB, application, client_for, configure, post, start

from seer_authority import MemoryStore, SQLiteStore


@pytest.mark.parametrize("action", ["cancel", "logout", "new_login"])
async def test_callback_loses_to_browser_action(issuer, client, action):
    issuer.resume.clear()
    cb = await start(client, issuer, attempt=ATTEMPT)
    waiting = asyncio.create_task(client.get("/auth/callback", params=cb))
    await asyncio.wait_for(issuer.token_started.wait(), 2)
    try:
        assert (await post(client, "complete")).status_code == 202
        assert (await client.get("/auth/callback", params=cb)).status_code == 404
        if action == "new_login":
            replacement = await start(client, issuer)
        elif action == "logout":
            assert (await client.post("/auth/logout", headers=ORIGIN)).status_code == 204
        else:
            assert (await post(client, "cancel")).status_code == 204
            assert (await post(client, "cancel")).status_code == 204
    finally:
        issuer.resume.set()
    late = await waiting
    assert late.status_code == 404 and "set-cookie" not in late.headers
    assert (await post(client, "complete")).status_code in (404, 409)
    assert (await client.get("/auth/session")).json() == {"status": "anonymous"}
    if action == "new_login":
        assert (await client.get("/auth/callback", params=replacement)).status_code == 303


async def test_cancel_before_login_response(client, issuer):
    assert (await post(client, "cancel")).status_code == 204
    response = await client.post("/auth/login", data={"attempt": ATTEMPT}, headers=ORIGIN)
    assert response.status_code == 404 and "set-cookie" not in response.headers


async def test_cancel_during_final_permission_check(issuer, store):
    started = asyncio.Event()
    allowed = asyncio.Event()

    async def policy(request, session):
        if request.url.path.endswith("/complete"):
            started.set()
            await allowed.wait()
        return True

    app = application(configure(issuer, store, authorize=policy))
    async with client_for(app) as c:
        cb = await start(c, issuer, attempt=ATTEMPT)
        assert (await c.get("/auth/callback", params=cb)).status_code == 200
        completion = asyncio.create_task(post(c, "complete"))
        await asyncio.wait_for(started.wait(), 2)
        try:
            assert (await post(c, "cancel")).status_code == 204
        finally:
            allowed.set()
        response = await completion
        assert response.status_code == 404 and "set-cookie" not in response.headers
        assert (await c.get("/private")).status_code == 401


async def test_competing_workers_and_reopen(tmp_path, issuer):
    path = tmp_path / "site.db"

    def worker(**options):
        return application(configure(issuer, SQLiteStore(path), **options))

    async with client_for(worker()) as c:
        cb = await start(c, issuer, attempt=ATTEMPT)
        binding = dict(c.cookies)
    async with (
        client_for(worker(), cookies=binding) as a,
        client_for(worker(), cookies=binding) as b,
    ):
        callbacks = await asyncio.gather(*[c.get("/auth/callback", params=cb) for c in (a, b)])
        assert sorted(r.status_code for r in callbacks) == [200, 404]
        assert sum(url.endswith("/token") for url in issuer.calls) == 1
        pickups = await asyncio.gather(post(a, "complete"), post(b, "complete"))
        assert sorted(r.status_code for r in pickups) == [200, 404]
        winner = a if pickups[0].status_code == 200 else b
        cookies = dict(winner.cookies)
    async with client_for(worker(), cookies=cookies) as c:
        response = await c.get("/private")
        assert response.status_code == 200 and SUB not in response.text
        assert (await c.post("/auth/logout", headers=ORIGIN)).status_code == 204
    async with client_for(worker(), cookies=cookies) as stale:
        assert (await stale.get("/private")).status_code == 401
    assert path.stat().st_mode & 0o077 == 0
    raw = path.read_bytes()
    for value in [*cookies.values(), cb["code"], "private-access"]:
        assert value.encode() not in raw


async def test_demos_and_applications_are_isolated(issuer, store):
    app = application(configure(issuer, store))
    async with client_for(app) as c:
        cb = await start(c, issuer)
        assert (await c.get("/auth/callback", params=cb)).status_code == 303
        cookies = dict(c.cookies)
    separate = MemoryStore()
    try:
        for auth in (configure(issuer, separate), configure(issuer, store, client_id="other")):
            async with client_for(application(auth), cookies=cookies) as c:
                assert (await c.get("/private")).status_code == 401
    finally:
        separate.close()


@pytest.mark.parametrize("action", ["cancel", "logout"])
async def test_abort_after_callback_before_pickup(client, issuer, action):
    cb = await start(client, issuer, attempt=ATTEMPT)
    assert (await client.get("/auth/callback", params=cb)).status_code == 200
    if action == "cancel":
        assert (await post(client, "cancel")).status_code == 204
    else:
        assert (await client.post("/auth/logout", headers=ORIGIN)).status_code == 204
    result = await post(client, "complete")
    assert result.status_code in (404, 409) and "set-cookie" not in result.headers
    assert (await client.get("/private")).status_code == 401
