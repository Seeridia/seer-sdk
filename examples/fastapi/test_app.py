"""Smoke-test both example entry points against the installed FastAPI extra."""

import secrets

import httpx
import pytest
from app import create_app, create_demo


@pytest.mark.asyncio
@pytest.mark.parametrize("factory", [create_app, create_demo])
async def test_factory(factory, tmp_path, monkeypatch):
    site = "https://app.test"
    monkeypatch.setenv("SEER_ISSUER", "https://issuer.test/api/auth")
    monkeypatch.setenv("SEER_APP_URL", site)
    monkeypatch.setenv("SEER_CLIENT_ID", "test-client")
    monkeypatch.setenv("SEER_CLIENT_SECRET", secrets.token_urlsafe())
    monkeypatch.setenv("SEER_SQLITE_PATH", str(tmp_path / "sessions.sqlite"))
    app = factory()
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=site) as client,
    ):
        page = await client.get("/")
        assert page.status_code == 200 and 'action="/auth/login"' in page.text
        assert (await client.get("/auth/session")).json() == {"status": "anonymous"}
        result = await client.get("/api/me")
        assert result.status_code == 401 and result.json() == {"error": "unauthorized"}
        assert (await client.post("/auth/logout", headers={"Origin": site})).status_code == 204
