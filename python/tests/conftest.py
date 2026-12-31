"""An isolated issuer. All OIDC I/O goes through an in-process HTTPX transport."""

import asyncio
import base64
import hashlib
import secrets
import time
from urllib.parse import parse_qs, urlencode, urljoin, urlsplit

import httpx
import pytest
from fastapi import Depends, FastAPI
from joserfc import jwt
from joserfc.jwk import RSAKey

from seer_authority import MemoryStore, SQLiteStore, create_auth

ISSUER = "https://issuer.test/api/auth"
SITE = "https://app.test"
CLIENT = "web-test"
SUB = "private-subject"
ORIGIN = {"Origin": SITE}
ATTEMPT = "bacd" * 8
SECRET = secrets.token_urlsafe(32)


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


class Issuer:
    def __init__(self, key):
        self.key = key
        self.metadata = {
            "issuer": ISSUER,
            "authorization_endpoint": ISSUER + "/oauth2/authorize",
            "token_endpoint": ISSUER + "/oauth2/token",
            "jwks_uri": ISSUER + "/jwks",
            "userinfo_endpoint": ISSUER + "/oauth2/userinfo",
            "response_types_supported": ["code"],
            "id_token_signing_alg_values_supported": ["RS256"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": ["client_secret_basic"],
            "authorization_response_iss_parameter_supported": True,
        }
        self.profile = {
            "sub": SUB,
            "preferred_username": "test-user",
            "name": "Test User",
            "picture": "https://img.test/avatar",
            "groups": ["staff"],
        }
        self.codes = {}
        self.claims = {}
        self.connections = httpx.Response(404)
        self.token_fields = {}
        self.omit = None
        self.calls = []
        self.jwks_key = key
        self.fail = ""
        self.token_started = asyncio.Event()
        self.resume = asyncio.Event()
        self.resume.set()
        self.transport = httpx.MockTransport(self.handle)

    def authorize(self, response):
        assert response.status_code == 303, response.text
        target = urlsplit(response.headers["location"])
        assert target._replace(query="").geturl() == self.metadata["authorization_endpoint"]
        query = {k: v[0] for k, v in parse_qs(target.query).items()}
        assert query["client_id"] == CLIENT and query["response_type"] == "code"
        assert query["code_challenge_method"] == "S256"
        assert len(query["state"]) >= 32 and len(query["nonce"]) >= 32
        assert SECRET not in target.query and "code_verifier" not in query
        code = secrets.token_urlsafe(32)
        self.codes[code] = query
        return {"code": code, "iss": ISSUER, "state": query["state"]}

    async def handle(self, request):
        url = str(request.url)
        self.calls.append(url)
        if self.fail and url.endswith(self.fail):
            return httpx.Response(503, text="sensitive upstream detail")
        if url == urljoin(ISSUER, f"/api/v1/identity/connections?client_id={CLIENT}"):
            assert request.method == "GET"
            assert "authorization" not in request.headers and "cookie" not in request.headers
            return self.connections
        if url == ISSUER + "/.well-known/openid-configuration":
            return httpx.Response(200, json=self.metadata)
        if url == ISSUER + "/jwks":
            assert "authorization" not in request.headers
            return httpx.Response(200, json={"keys": [self.jwks_key.as_dict(private=False)]})
        if url == ISSUER + "/oauth2/userinfo":
            assert request.headers["authorization"] == "Bearer private-access"
            return httpx.Response(200, json=self.profile)
        assert url == ISSUER + "/oauth2/token" and request.method == "POST"
        assert request.headers["content-type"] == "application/x-www-form-urlencoded"
        assert request.headers["authorization"] == (
            "Basic " + base64.b64encode(f"{CLIENT}:{SECRET}".encode()).decode()
        )
        params = parse_qs(request.content.decode())
        assert set(params) == {"code", "code_verifier", "grant_type", "redirect_uri"}
        assert params["grant_type"] == ["authorization_code"]
        grant = self.codes[params["code"][0]]
        assert params["redirect_uri"] == [grant["redirect_uri"]]
        verifier = params["code_verifier"][0]
        assert 43 <= len(verifier) <= 128
        assert b64(hashlib.sha256(verifier.encode()).digest()) == grant["code_challenge"]
        self.token_started.set()
        await self.resume.wait()
        now = int(time.time())
        claims = {
            "iss": ISSUER,
            "aud": CLIENT,
            "sub": SUB,
            "azp": CLIENT,
            "iat": now,
            "exp": now + 300,
            "nonce": grant["nonce"],
            "at_hash": b64(hashlib.sha256(b"private-access").digest()[:16]),
            **self.claims,
        }
        claims.pop(self.omit, None)
        token = jwt.encode({"alg": "RS256", "kid": "one"}, claims, self.key)
        return httpx.Response(
            200,
            json={
                "token_type": "Bearer",
                "access_token": "private-access",
                "id_token": token,
                **self.token_fields,
            },
        )


@pytest.fixture(scope="session")
def signing_key():
    return RSAKey.generate_key(2048, {"kid": "one", "alg": "RS256", "use": "sig"})


@pytest.fixture
def issuer(signing_key):
    return Issuer(signing_key)


@pytest.fixture(params=["memory", "sqlite"])
def store(request, tmp_path):
    if request.param == "sqlite":
        yield SQLiteStore(tmp_path / "sessions.sqlite")
    else:
        db = MemoryStore()
        yield db
        db.close()


def configure(issuer, store, **options):
    return create_auth(
        **{
            "issuer": ISSUER,
            "app_url": SITE,
            "client_id": CLIENT,
            "client_secret": SECRET,
            "store": store,
            "demo": isinstance(store, MemoryStore),
            "transport": issuer.transport,
            **options,
        }
    )


def application(auth):
    app = FastAPI()
    auth.install(app)

    @app.get("/private")
    async def account(session=Depends(auth.require_session)):  # noqa: B008
        return {"id": session["user"]["id"]}

    @app.get("/denied")
    async def denied(session=Depends(auth.require_permission(lambda req, user: False))):  # noqa: B008
        return {"never": True}

    return app


def client_for(app, **kwargs):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=SITE, **kwargs)


@pytest.fixture
async def client(issuer, store):
    async with client_for(application(configure(issuer, store))) as client:
        yield client


async def start(client, issuer, path="/auth", **form):
    response = await client.post(
        path + "/login",
        content=urlencode(form),
        headers={**ORIGIN, "Content-Type": "application/x-www-form-urlencoded"},
    )
    assert response.headers["cache-control"] == "private, no-store"
    return issuer.authorize(response)


async def post(client, action, attempt=ATTEMPT):
    return await client.post("/auth/" + action, data={"attempt": attempt}, headers=ORIGIN)
