"""The management client never needs a real provider or a personal access token."""

import json
import secrets
from uuid import UUID

import httpx
import pytest

from seer_authority import ManagementClient, ManagementError

TOKEN = "seer_pat_" + secrets.token_urlsafe(32)
PRIVATE = secrets.token_urlsafe(24)
ORIGIN = "https://id.example"
UNTIL = "2026-01-01T00:10:00Z"
PREVIEW = {
    "preview": True,
    "action": "client.update",
    "target": "blog",
    "requiresConfirmation": True,
    "version": 1,
}
PENDING = {"state": "pending", "requestId": "r1", "operationId": "op1", "expiresAt": UNTIL}


@pytest.fixture
def wire(monkeypatch):
    requests = []
    responses = []

    async def send(_transport, request):
        requests.append(request)
        response = responses.pop(0)
        if isinstance(response, Exception):
            raise response
        return response

    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", send)
    for name in ("SEER_CA_FILE", "SEER_CLIENT_CERT_FILE", "SEER_CLIENT_KEY_FILE"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("SEER_TOKEN", TOKEN)
    monkeypatch.setenv("SEER_URL", ORIGIN)
    return requests, responses


async def test_reads_are_bounded_and_scoped(wire):
    requests, responses = wire
    api = ManagementClient()
    assert TOKEN not in repr(api)
    summary = {"id": "blog", "version": 1, "enabled": True, "application": "blog"}
    responses.append(
        httpx.Response(
            200,
            json={
                "items": [{**summary, "name": TOKEN, "clientSecret": PRIVATE, "unknown": PRIVATE}],
                "nextCursor": None,
                "authorization": "Bearer " + TOKEN,
            },
        )
    )
    page = await api.list_apps(limit=10, q="A & B")
    assert page == {"items": [{**summary, "name": "[redacted]"}], "nextCursor": None}
    (request,) = requests
    assert request.url.path == "/api/management/v1/apps"
    assert dict(request.url.params) == {"limit": "10", "q": "A & B"}
    assert request.headers["authorization"] == "Bearer " + TOKEN
    assert "if-match" not in request.headers
    assert "idempotency-key" not in request.headers
    assert "x-seer-client" not in request.headers
    assert TOKEN not in str(request.url)


async def test_versioned_write_preview_and_pending_do_not_retry(wire):
    requests, responses = wire
    api = ManagementClient()
    preview = {**PREVIEW, "action": "group.create", "target": "staff", "version": None}
    responses.extend(
        [
            httpx.Response(200, json=preview),
            httpx.Response(202, json=PENDING),
            httpx.Response(
                200,
                json={
                    "operationId": "op1",
                    "state": "done",
                    "action": "group.member.add",
                    "target": "staff",
                    "expiresAt": UNTIL,
                    "result": {"groups": ["staff"], "token": TOKEN},
                },
            ),
        ]
    )
    assert await api.create_group("staff", name="Staff", preview=True) == preview
    assert "if-match" not in requests[0].headers
    assert UUID(requests[0].headers["idempotency-key"]).version == 4
    assert dict(requests[0].url.params) == {"preview": "true"}
    key = secrets.token_urlsafe(24)
    assert await api.add_member("staff", "u1", version=5, idempotency_key=key) == PENDING
    assert len(requests) == 2
    assert requests[1].content == b""
    assert requests[1].url.query == b""
    assert requests[1].headers["if-match"] == '"5"'
    assert requests[1].headers["idempotency-key"] == key
    assert (await api.get_operation("op1"))["result"] == {"groups": ["staff"]}


async def test_application_origins_rotation_and_session_receipts(wire):
    requests, responses = wire
    api = ManagementClient()
    session = {
        "id": "ref_2",
        "userId": "u1",
        "version": 12,
        "verified": False,
        "at": "2026-01-01T00:00:00Z",
        "until": "2026-01-01T00:10:00Z",
    }
    delivery = {
        "clientId": "blog",
        "delivery": "pending",
        "version": 5,
        "operationId": "op1",
        "requestId": "r1",
    }
    responses.extend(
        [
            httpx.Response(200, json={**PREVIEW, "action": "client.origins", "version": 9}),
            httpx.Response(
                202,
                json={
                    **PENDING,
                    "clientSecret": PRIVATE,
                    "key": PRIVATE,
                    "delivery": {"key": PRIVATE},
                },
            ),
            httpx.Response(
                200,
                json={
                    "state": "done",
                    "action": "client.rotate",
                    "operationId": "op1",
                    "target": "blog",
                    "expiresAt": UNTIL,
                    "result": {**delivery, "secret": PRIVATE, "key": PRIVATE},
                },
            ),
            httpx.Response(
                200, json={"items": [{**session, "internal": PRIVATE}], "nextCursor": "ref_2"}
            ),
            httpx.Response(200, json={**PREVIEW, "action": "session.revoke", "version": 12}),
        ]
    )
    await api.update_app_origins(
        "blog", origins=["https://blog.example"], version=9, test_version=2, preview=True
    )
    assert requests[0].headers["if-match"] == '"9"'
    assert json.loads(requests[0].content) == {
        "origins": ["https://blog.example"],
        "testVersion": 2,
    }
    assert await api.rotate_app_secret("blog", version=4) == PENDING
    assert requests[1].headers["if-match"] == '"4"'
    assert requests[1].content == b""
    assert (await api.get_operation("op1"))["result"] == delivery
    page = await api.list_app_sessions("blog", limit=10, cursor="ref_1")
    assert page == {"items": [session], "nextCursor": "ref_2"}
    row = page["items"][0]
    await api.revoke_app_session("blog", row["id"], version=row["version"], preview=True)
    assert requests[-1].headers["if-match"] == '"12"'
    assert requests[-1].content == b""
    assert len(requests) == 5


async def test_policy_read_simulation_explanation_and_publish(wire):
    requests, responses = wire
    api = ManagementClient()
    book = {"rules": [], "apps": [], "sets": []}
    policies = {"version": 2, "testVersion": 7, "tests": [], "book": book}
    result = {
        "version": 2,
        "verdict": "unknown",
        "reason": "Team",
        "trace": [{"name": "staff", "result": "unknown"}],
    }
    for reply in [policies, result, result, {**PREVIEW, "version": 7}, {**PREVIEW, "version": 2}]:
        responses.append(httpx.Response(200, json=reply))
    assert await api.get_policies() == policies
    for method in [api.simulate_access, api.explain_access]:
        assert (
            await method(client_id="blog", user_id="u1", network="private", proof="verified")
            == result
        )
        assert "idempotency-key" not in requests[-1].headers
        assert "if-match" not in requests[-1].headers
    await api.update_tests(version=7, tests=[], preview=True)
    await api.publish_policies(version=2, book=book, test_version=7, preview=True)
    assert requests[3].headers["if-match"] == '"7"'
    assert requests[4].headers["if-match"] == '"2"'
    assert json.loads(requests[4].content) == {"book": book, "testVersion": 7}


@pytest.mark.parametrize(
    "url",
    [
        "http://host.example",
        "http://localhost.example",
        "http://127.1",
        "http://[::1]other.example",
        "http://localhost:0",
        "https://host/../",
        "https://user:pass@id.example",
        "https://id.example?q=1",
        "https://*.example",
        "https://host#",
        "https://id.example\\@other.example",
        "https://id.example:99999",
        "file:///tmp",
        "",
    ],
)
def test_origin_rejected(wire, url):
    with pytest.raises(ManagementError, match="invalid_SEER_URL"):
        ManagementClient(url=url)


async def test_invalid_inputs_never_reach_the_transport(wire):
    requests, _ = wire
    for token in ["", TOKEN + "x", TOKEN[:-1], TOKEN + "\n", PRIVATE]:
        with pytest.raises(ManagementError, match="invalid_SEER_TOKEN"):
            ManagementClient(token=token)
    for origin in ["http://127.0.0.1:8123", "http://localhost", "http://[::1]:8100"]:
        ManagementClient(url=origin)
    api = ManagementClient()
    for method, kwargs in [
        (api.list_users, {"url": "https://other.example"}),
        (api.get_user, {"id": "../me"}),
        (api.get_group, {"key": "Staff"}),
        (api.list_groups, {"cursor": "x/../../me"}),
        (api.list_audit_events, {"decision": "bad"}),
        (api.list_apps, {"q": TOKEN}),
        (api.list_apps, {"limit": True}),
        (api.list_apps, {"limit": 101}),
        (api.delete_app, {"id": "blog", "version": 0}),
        (api.rotate_app_secret, {"id": "blog", "version": None}),
        (api.revoke_app_session, {"id": "blog", "session_id": "../me", "version": 1}),
        (api.list_app_sessions, {"id": "blog", "cursor": "a/b"}),
        (api.revoke_sessions, {"id": "u1", "version": 2, "idempotency_key": "bad"}),
        (api.update_app, {"id": "blog", "version": 5, "redirect_uris": ["http://else.example"]}),
        (api.update_app, {"id": "blog", "version": 5, "scopes": ["email"]}),
        (api.update_app, {"id": "blog", "version": 5, "scopes": ["openid", "openid"]}),
        (api.replace_groups, {"id": "u1", "version": 3, "groups": ["staff", "staff"]}),
    ]:
        with pytest.raises(ManagementError, match="invalid_input"):
            await method(**kwargs)
    for origins in [
        ["https://blog.example/path"],
        ["https://*.example"],
        ["http://blog.example"],
        ["https://blog.example", "https://blog.example"],
        ["https://user@blog.example"],
    ]:
        with pytest.raises(ManagementError, match="invalid_input"):
            await api.update_app_origins("blog", version=1, test_version=2, origins=origins)
    assert not requests


@pytest.mark.parametrize("bad", ["", {}, (), None, "staff", {"staff": 1}, [None], [[]], [1]])
async def test_collections_never_turn_invalid_values_into_empty_changes(wire, bad):
    requests, _ = wire
    api = ManagementClient()
    for method, kwargs in [
        (api.replace_groups, {"id": "u1", "groups": bad}),
        (api.update_tests, {"tests": bad}),
        (api.update_app_origins, {"id": "blog", "origins": bad, "test_version": 2}),
        (api.publish_policies, {"test_version": 2, "book": {"rules": [], "sets": bad, "apps": []}}),
        (
            api.publish_policies,
            {
                "test_version": 2,
                "book": {
                    "rules": [],
                    "sets": [{"name": "Team", "id": "s", "members": bad}],
                    "apps": [],
                },
            },
        ),
    ]:
        with pytest.raises(ManagementError, match="invalid_input"):
            await method(version=1, **kwargs)
    assert not requests


async def test_explicit_empty_groups_and_policy_expectations(wire):
    requests, responses = wire
    api = ManagementClient()
    responses.append(httpx.Response(200, json={**PREVIEW, "action": "groups.replace"}))
    await api.replace_groups("u1", version=1, groups=[], preview=True)
    assert json.loads(requests[0].content) == {"groups": []}
    case = {
        "id": "a",
        "name": "test",
        "clientId": "blog",
        "userId": "u1",
        "network": "unknown",
        "proof": "unknown",
        "expected": "unknown",
    }
    with pytest.raises(ManagementError, match="invalid_input"):
        await api.update_tests(version=1, tests=[case])
    assert len(requests) == 1


async def test_app_scopes_are_sent_as_given_without_fallback(wire):
    requests, responses = wire
    api = ManagementClient()
    values = {
        "application": "blog",
        "name": "Blog",
        "redirect_uris": ["https://blog.example/callback"],
    }
    responses.extend(
        [
            httpx.Response(400, json={"code": "invalid_request"}),
            httpx.Response(200, json={**PREVIEW, "action": "client.create", "version": None}),
        ]
    )
    with pytest.raises(ManagementError, match="invalid_request"):
        await api.create_app(**values, preview=True)
    assert len(requests) == 1
    assert set(json.loads(requests[0].content)) == {"application", "name", "redirectUris"}
    scopes = ["profile", "openid", "email"]
    await api.create_app(**values, scopes=scopes, preview=True)
    assert json.loads(requests[1].content)["scopes"] == scopes
    with pytest.raises(ManagementError, match="invalid_input"):
        await api.update_app(
            "blog",
            version=1,
            policy={
                "purpose": "unknown",
                "group": None,
                "private": True,
                "listed": False,
            },
        )
    assert len(requests) == 2


async def test_callback_validation_and_body_size(wire):
    requests, responses = wire
    api = ManagementClient()
    callbacks = ["https://blog.example/callback", "https://blog.example/other"]
    with pytest.raises(ManagementError, match="invalid_input"):
        await api.create_app(application="blog", name="Blog", redirect_uris=callbacks)
    with pytest.raises(ManagementError, match="invalid_input"):
        await api.update_app("blog", version=1, redirect_uris=callbacks)
    for uri in [
        "http://localhost/callback",
        "blob:https://app.example/callback",
        "https://app.example/callback?token=hidden",
        "https://app.example/../callback",
        "https://app.example/%2fcallback",
        "https://user@app.example/callback",
    ]:
        with pytest.raises(ManagementError, match="invalid_input"):
            await api.update_app("blog", version=1, redirect_uris=[uri])
    rule = {
        "name": "Readers",
        "effect": "allow",
        "include": [f"user:member{i}" for i in range(100)],
        "require": [],
        "exclude": [],
    }
    book = {"rules": [dict(rule, id=f"r{i}") for i in range(128)], "sets": [], "apps": []}
    with pytest.raises(ManagementError, match="invalid_input"):
        await api.publish_policies(version=1, test_version=1, book=book)
    assert not requests
    responses.append(httpx.Response(200, json=PREVIEW))
    await api.update_app(
        "blog", version=1, name="博客", redirect_uris=["https://app.example/callback"], preview=True
    )
    assert json.loads(requests[0].content)["name"] == "博客"


async def test_accepted_operations_have_safe_ids_and_do_not_imply_approval(wire):
    requests, responses = wire
    api = ManagementClient()
    for operation_id in [None, TOKEN, 123, "../unknown"]:
        responses.append(httpx.Response(202, json={**PENDING, "operationId": operation_id}))
        with pytest.raises(ManagementError, match="invalid_response"):
            await api.revoke_sessions("u1", version=2)
    outcome = {
        "applicationLogout": "unconfirmed",
        "operationId": "op1",
        "requestId": "r1",
        "version": 3,
    }
    responses.append(httpx.Response(202, json=outcome))
    assert await api.revoke_sessions("u1", version=2) == outcome
    assert len(requests) == 5


async def test_redirects_transport_and_provider_errors_are_sanitized(wire):
    requests, responses = wire
    api = ManagementClient()
    responses.extend(
        [
            httpx.Response(307, headers={"location": "https://other.example/" + PRIVATE}),
            httpx.Response(403, json={"code": "forbidden", "requestId": "r1", "detail": PRIVATE}),
            httpx.Response(503, json={"code": TOKEN, "requestId": TOKEN, "retryable": True}),
            httpx.Response(200, text=PRIVATE),
            httpx.Response(200, content=b"x" * (2 * 1024 * 1024 + 1)),
            httpx.ReadTimeout(PRIVATE),
        ]
    )
    for count, code in enumerate(
        [
            "request_failed",
            "forbidden",
            "request_failed",
            "invalid_response",
            "invalid_response",
            "transport_error",
        ],
        1,
    ):
        with pytest.raises(ManagementError) as raised:
            await api.get_settings()
        error = raised.value
        assert error.code == code
        assert error.__context__ is None
        assert len(requests) == count
        assert all(value not in repr((error, vars(error))) for value in [PRIVATE, TOKEN])
    assert all(request.url.host == "id.example" for request in requests)
