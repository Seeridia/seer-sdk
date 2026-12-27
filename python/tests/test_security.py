import time

import pytest
from conftest import (
    ATTEMPT,
    CLIENT,
    ISSUER,
    ORIGIN,
    SECRET,
    SITE,
    application,
    client_for,
    configure,
    post,
    start,
)
from joserfc.jwk import RSAKey

from seer_authority import MemoryStore, Review, SQLiteStore, create_auth


@pytest.mark.parametrize(
    ("key", "value"),
    [
        ("issuer", ISSUER + "/"),
        ("token_endpoint", "https://other.test/token"),
        ("authorization_endpoint", ISSUER + "/authorize?redirect_uri=bad"),
        ("jwks_uri", "http://issuer.test/jwks"),
        ("userinfo_endpoint", "https://user@issuer.test/userinfo"),
        ("code_challenge_methods_supported", ["plain"]),
        ("token_endpoint_auth_methods_supported", ["client_secret_post"]),
        ("id_token_signing_alg_values_supported", ["HS256"]),
        ("authorization_response_iss_parameter_supported", False),
    ],
)
async def test_bad_discovery_is_rejected(issuer, client, key, value):
    issuer.metadata[key] = value
    result = await client.post("/auth/login", data={"method": "passkey"}, headers=ORIGIN)
    assert result.status_code == 503 and result.json() == {"error": "verification_unavailable"}
    assert issuer.calls == [ISSUER + "/.well-known/openid-configuration"]
    assert "set-cookie" not in result.headers


@pytest.mark.parametrize(
    "problem",
    [
        {"iss": ISSUER + "/"},
        {"aud": "other"},
        {"aud": [CLIENT, "other"]},
        {"azp": "other"},
        {"nonce": "other"},
        {"sub": ""},
        {"iat": int(time.time()) + 86400},
        {"exp": 1},
        {"nbf": int(time.time()) + 86400},
        {"at_hash": "invalid"},
        "missing_nonce",
        "missing_iat",
        "missing_exp",
        "signature",
        "userinfo_sub",
    ],
)
async def test_untrusted_tokens_never_create_session(client, issuer, problem):
    if problem == "signature":
        issuer.jwks_key = RSAKey.generate_key(2048, {"kid": "one"})
    elif problem == "userinfo_sub":
        issuer.profile["sub"] = "different-user"
    elif isinstance(problem, str):
        issuer.omit = problem.removeprefix("missing_")
    else:
        issuer.claims = problem
    cb = await start(client, issuer)
    rejected = await client.get("/auth/callback", params=cb)
    assert rejected.status_code == 403 and "access_denied" in rejected.text
    assert "set-cookie" not in rejected.headers
    assert (await client.get("/private")).json() == {"error": "unauthorized"}
    assert (await client.get("/auth/callback", params=cb)).status_code == 404


@pytest.mark.parametrize("stage", ["/token", "/jwks", "/userinfo"])
async def test_provider_failure_is_private_and_not_retried(client, issuer, stage):
    issuer.fail = stage
    cb = await start(client, issuer, attempt=ATTEMPT)
    assert (await client.get("/auth/callback", params=cb)).status_code == 200
    failure = await post(client, "complete")
    assert failure.status_code == 503 and failure.json() == {"error": "verification_unavailable"}
    assert (await client.get("/auth/callback", params=cb)).status_code == 404
    assert issuer.calls.count(ISSUER + "/oauth2/token") == 1
    assert (await client.get("/auth/session")).json() == {"status": "anonymous"}


async def test_browser_binding_and_session_change(issuer, store):
    app = application(configure(issuer, store))
    async with client_for(app) as owner, client_for(app) as stranger:
        cb = await start(owner, issuer, attempt=ATTEMPT)
        assert (await stranger.get("/auth/callback", params=cb)).status_code == 404
        assert (await post(stranger, "cancel")).status_code == 204
        assert (await owner.get("/auth/callback", params=cb)).status_code == 200
        assert (await post(stranger, "complete")).status_code == 404
        # A different session appearing between login and pickup must not be replaced.
        new = await start(stranger, issuer)
        assert (await stranger.get("/auth/callback", params=new)).status_code == 303
        sid = next(k for k in stranger.cookies if k.endswith("-session"))
        async with client_for(
            app, cookies={**dict(owner.cookies), sid: stranger.cookies[sid]}
        ) as changed:
            assert (await post(changed, "complete")).status_code == 404
        assert (await post(owner, "complete")).status_code == 200


async def test_pending_account_switch_cannot_use_old_authority(issuer, store):
    pending = False

    def enroll(request, session):
        return Review("ref-1") if pending else True

    app = application(configure(issuer, store, authorize=enroll))
    async with client_for(app) as c:
        cb = await start(c, issuer)
        assert (await c.get("/auth/callback", params=cb)).status_code == 303
        old = dict(c.cookies)
        pending = True
        second = await start(c, issuer)
        review = await c.get("/auth/callback", params=second)
        assert review.status_code == 403 and "ref-1" in review.text
        assert (await c.get("/auth/session")).json() == {"status": "anonymous"}
        pending = False
        async with client_for(app, cookies=old) as stale:
            assert (await stale.get("/private")).status_code == 401


async def test_expiry_at_each_boundary(issuer, store, monkeypatch):
    import seer_authority.store as storage

    now = storage.now_ms()
    monkeypatch.setattr(storage, "now_ms", lambda: now)
    app = application(configure(issuer, store, session_ttl_ms=5000, transaction_ttl_ms=1000))
    async with client_for(app) as c:
        cb = await start(c, issuer)
        now += 1000
        assert (await c.get("/auth/callback", params=cb)).status_code == 404
        late = await start(c, issuer, attempt=ATTEMPT)
        assert (await c.get("/auth/callback", params=late)).status_code == 200
        now += 1001
        assert (await post(c, "complete")).status_code == 404
        normal = await start(c, issuer)
        assert (await c.get("/auth/callback", params=normal)).status_code == 303
        now += 5000
        assert (await c.get("/private")).status_code == 401


async def test_store_outage_is_not_anonymous(issuer, monkeypatch, store):
    def unavailable(*args):
        raise OSError("sensitive file location")

    async with client_for(application(configure(issuer, store))) as c:
        cb = await start(c, issuer)
        assert (await c.get("/auth/callback", params=cb)).status_code == 303
        monkeypatch.setattr(store, "session", unavailable)
        for route in ("/auth/session", "/private"):
            response = await c.get(route)
            assert response.status_code == 503
            assert response.json() == {"error": "verification_unavailable"}
            assert response.headers["cache-control"] == "private, no-store"


def test_environment_and_configuration(issuer, tmp_path, monkeypatch):
    db = SQLiteStore(tmp_path / "local.db")
    for name, value in {
        "SEER_APP_URL": SITE,
        "SEER_ISSUER": ISSUER,
        "SEER_CLIENT_ID": CLIENT,
        "SEER_CLIENT_SECRET": SECRET,
    }.items():
        monkeypatch.setenv(name, value)
    auth = create_auth(store=db)
    assert auth.provider.issuer == ISSUER and auth.provider.redirect_uri == SITE + "/auth/callback"
    assert SECRET not in repr(auth)
    for options in [
        {"issuer": "http://issuer.test"},
        {"app_url": "http://localhost:8000"},
        {"app_url": SITE + "/path"},
        {"base_path": "//other"},
        {"client_secret": ""},
        {"scopes": ["groups"]},
        {"issuer": ISSUER + "/.well-known/openid-configuration"},
        {"transaction_ttl_ms": 0},
    ]:
        with pytest.raises(ValueError):
            create_auth(store=db, **options)
    with pytest.raises(ValueError):
        SQLiteStore(":memory:")
    with pytest.raises(ValueError):
        Review("private information")
    demo = MemoryStore()
    try:
        with pytest.raises(ValueError):
            create_auth(store=demo)
        create_auth(store=demo, demo=True, app_url="http://127.0.0.1:8000")
    finally:
        demo.close()
    monkeypatch.delenv("SEER_CLIENT_SECRET")
    with pytest.raises(ValueError, match="SEER_CLIENT_SECRET"):
        create_auth(store=db)


@pytest.mark.parametrize(
    "token_fields",
    [{"token_type": "other"}, {"access_token": ""}, {"id_token": None}, {"error": "invalid_grant"}],
)
async def test_incomplete_or_conflicting_token_response(issuer, client, token_fields):
    issuer.token_fields = token_fields
    cb = await start(client, issuer)
    result = await client.get("/auth/callback", params=cb)
    assert result.status_code == 403
    assert "set-cookie" not in result.headers
    assert not any(url.endswith("/userinfo") for url in issuer.calls)


async def test_unverified_email_and_unsafe_avatar_are_omitted(issuer, store):
    issuer.profile.update(
        email="test@example.test", email_verified=False, picture="data:text/plain,test"
    )
    config = configure(issuer, store, scopes=["profile", "email"])
    async with client_for(application(config)) as browser:
        cb = await start(browser, issuer)
        assert (await browser.get("/auth/callback", params=cb)).status_code == 303
        profile = (await browser.get("/auth/session")).json()["user"]
        assert set(profile) == {"id", "displayName", "username"}


async def test_non_callback_routes_require_the_configured_site(client, issuer):
    for path in ("/auth/login?attempt=x", "https://other.test/auth/login"):
        response = await client.post(path, data={"returnTo": "/"}, headers=ORIGIN)
        assert response.status_code == 400
    assert not issuer.calls


async def test_profile_not_granted(issuer, store):
    issuer.token_fields = {"scope": "openid"}
    config = configure(issuer, store, scopes=["profile", "email"])
    async with client_for(application(config)) as browser:
        cb = await start(browser, issuer)
        assert (await browser.get("/auth/callback", params=cb)).status_code == 303
        profile = (await browser.get("/auth/session")).json()["user"]
        assert profile == {"id": profile["id"], "displayName": "SEER user"}
