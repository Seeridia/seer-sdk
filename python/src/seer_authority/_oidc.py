"""Confidential authorization-code client. The browser never receives a token."""

import base64
import hmac
import json
import re
import secrets
import time
import unicodedata
from dataclasses import dataclass, field
from typing import Any, TypeGuard
from urllib.parse import urlsplit

import anyio
import httpx
from authlib.oauth2.auth import ClientAuth
from authlib.oauth2.rfc6749.parameters import prepare_grant_uri, prepare_token_request
from authlib.oauth2.rfc7636 import create_s256_code_challenge
from authlib.oidc.core import CodeIDToken
from joserfc import jwt
from joserfc.errors import JoseError
from joserfc.jwk import KeySet

from .models import AuthError, Connection, Flow, User, connection_id


def origin(url: str, *, demo: bool = False) -> str:
    """Accept canonical HTTPS URLs and explicit loopback demos only."""
    parts = urlsplit(url)
    local = demo and parts.scheme == "http" and parts.hostname in ("127.0.0.1", "::1", "localhost")
    if (
        (parts.scheme != "https" and not local)
        or not parts.hostname
        or parts.username is not None
        or not url.isascii()
        or re.search(r"[\x00-\x20\x7f\\?#]", url)
        or str(httpx.URL(url)) != url
    ):
        raise ValueError("Expected a canonical HTTPS URL without credentials, query or fragment")
    return f"{parts.scheme}://{parts.netloc}"


def _object(response: httpx.Response) -> dict[str, Any]:
    if response.status_code != 200:
        raise AuthError()
    body = response.json()
    if not isinstance(body, dict):
        raise AuthError()
    return body


def _text(value: Any, limit: int = 256) -> TypeGuard[str]:
    return isinstance(value, str) and 0 < len(value) <= limit and bool(value.strip())


@dataclass(frozen=True)
class Provider:
    issuer: str
    client_id: str
    client_secret: str = field(repr=False)
    redirect_uri: str
    scopes: tuple[str, ...]
    public_id_secret: str = field(repr=False)
    transport: httpx.AsyncBaseTransport | None = field(default=None, repr=False)

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            timeout=5, follow_redirects=False, trust_env=False, transport=self.transport
        )

    def _endpoint(self, url: str) -> str:
        local = self.issuer.startswith("http://")
        if origin(url, demo=local) != origin(self.issuer, demo=local):
            raise AuthError()
        return url

    async def connections(self) -> list[Connection] | None:
        endpoint = origin(self.issuer, demo=self.issuer.startswith("http://"))
        with anyio.fail_after(8):
            async with self._client() as client:
                response = await client.get(
                    endpoint + "/api/v1/identity/connections",
                    params={"client_id": self.client_id},
                    headers={"Accept": "application/json", "Cache-Control": "no-store"},
                )
        # Missing on legacy issuers. An empty list explicitly disables shortcuts.
        if response.status_code == 404:
            return None
        if response.status_code in (400, 401, 403):
            raise AuthError("access_denied")
        entries = _object(response).get("connections")
        if not isinstance(entries, list):
            raise AuthError()
        result: list[Connection] = []
        seen = set[str]()
        for entry in entries:
            if not isinstance(entry, dict):
                raise AuthError()
            name, label = entry.get("id"), entry.get("label")
            if (
                not isinstance(name, str)
                or not connection_id(name)
                or name in seen
                or not isinstance(label, str)
                or not label.strip()
                or len(label) > 64
                or any(unicodedata.category(char) in ("Cc", "Cf") for char in label)
            ):
                raise AuthError()
            seen.add(name)
            result.append({"id": name, "label": label})
        return result

    async def begin(
        self, state: str, return_to: str, attempt: str | None, method: str | None
    ) -> tuple[str, Flow]:
        if method and method != "passkey":
            entries = await self.connections()
            allowed = method == "github" if entries is None else any(
                entry["id"] == method for entry in entries
            )
            if not allowed:
                raise AuthError("invalid_request")
        discovery = self.issuer.rstrip("/") + "/.well-known/openid-configuration"
        with anyio.fail_after(8):
            async with self._client() as client:
                metadata = _object(await client.get(discovery))
        if metadata.get("issuer") != self.issuer:
            raise AuthError()
        for key, required in (
            ("code_challenge_methods_supported", "S256"),
            ("token_endpoint_auth_methods_supported", "client_secret_basic"),
            ("id_token_signing_alg_values_supported", "RS256"),
            ("response_types_supported", "code"),
        ):
            if not isinstance(metadata.get(key), list) or required not in metadata[key]:
                raise AuthError()
        if metadata.get("authorization_response_iss_parameter_supported", True) is not True:
            raise AuthError()
        flow = Flow(
            nonce=secrets.token_urlsafe(32),
            verifier=secrets.token_urlsafe(48),
            return_to=return_to,
            attempt=attempt,
            token_endpoint=self._endpoint(metadata["token_endpoint"]),
            jwks_uri=self._endpoint(metadata["jwks_uri"]),
            userinfo_endpoint=self._endpoint(metadata["userinfo_endpoint"]),
        )
        url = prepare_grant_uri(
            self._endpoint(metadata["authorization_endpoint"]),
            client_id=self.client_id,
            response_type="code",
            redirect_uri=self.redirect_uri,
            scope=self.scopes,
            state=state,
            nonce=flow.nonce,
            code_challenge=create_s256_code_challenge(flow.verifier),
            code_challenge_method="S256",
            **({"seer_method": method} if method else {}),
        )
        return url, flow

    async def verify(self, flow: Flow, params: dict[str, str]) -> tuple[str, User]:
        if "error" in params:
            if params["error"] in ("server_error", "temporarily_unavailable"):
                raise AuthError()
            raise AuthError("access_denied")
        code = params["code"]
        form = prepare_token_request(
            "authorization_code",
            code=code,
            redirect_uri=self.redirect_uri,
            code_verifier=flow.verifier,
        )
        endpoint, headers, body = ClientAuth(
            self.client_id, self.client_secret, "client_secret_basic"
        ).prepare(
            "POST", flow.token_endpoint, {"Content-Type": "application/x-www-form-urlencoded"}, form
        )
        with anyio.fail_after(12):
            async with self._client() as client:
                response = await client.post(endpoint, content=body, headers=headers)
                if response.status_code == 400 and response.json().get("error") == "invalid_grant":
                    raise AuthError("access_denied")
                tokens = _object(response)
                access = tokens.get("access_token")
                if (
                    "error" in tokens
                    or str(tokens.get("token_type", "")).lower() != "bearer"
                    or not _text(access, 16384)
                    or not _text(tokens.get("id_token"), 16384)
                ):
                    raise AuthError("access_denied")
                jwks = _object(await client.get(flow.jwks_uri))
                keys = KeySet.import_key_set({"keys": jwks["keys"]})
                claims = self._validate(tokens["id_token"], keys, flow.nonce, access)
                subject = claims["sub"]
                info = _object(
                    await client.get(
                        flow.userinfo_endpoint, headers={"Authorization": f"Bearer {access}"}
                    )
                )
                if info.get("sub") != subject:
                    raise AuthError("access_denied")
        granted = tokens.get("scope", " ".join(self.scopes))
        scopes = set(granted.split(" ")) if isinstance(granted, str) else set()
        return subject, self._profile(subject, info, scopes)

    def _validate(self, token: str, keys: KeySet, nonce: str, access: str) -> dict[str, Any]:
        try:
            signed = jwt.decode(token, keys, algorithms=["RS256"])
            claims = CodeIDToken(
                signed.claims,
                signed.header,
                options={"iss": {"essential": True, "value": self.issuer}},
                params={"client_id": self.client_id, "nonce": nonce, "access_token": access},
            )
            claims.validate()
            # SEER trusts one audience and does not delegate to a different authorized party.
            if (
                claims["iss"] != self.issuer
                or claims["aud"] not in (self.client_id, [self.client_id])
                or claims.get("azp", self.client_id) != self.client_id
                or not _text(claims["sub"], 255)
                or type(claims["iat"]) is not int
                or type(claims["exp"]) is not int
                or not claims["iat"] <= time.time() < claims["exp"]
            ):
                raise AuthError("access_denied")
            return dict(claims)
        except (JoseError, KeyError, TypeError, ValueError) as exc:
            raise AuthError("access_denied") from exc

    def _profile(self, subject: str, claims: dict[str, Any], granted: set[str]) -> User:
        scopes = granted.intersection(self.scopes)
        key = json.dumps(
            [self.issuer, self.client_id, subject], ensure_ascii=False, separators=(",", ":")
        ).encode()
        digest = hmac.digest(self.public_id_secret.encode(), key, "sha256")
        public_id = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
        user: User = {"id": public_id, "displayName": "SEER user"}
        if "profile" in scopes:
            if _text(claims.get("preferred_username")):
                user["username"] = claims["preferred_username"].strip()
                user["displayName"] = user["username"]
            if _text(claims.get("name")):
                user["displayName"] = claims["name"].strip()
            picture = claims.get("picture")
            if _text(picture, 2048) and picture.startswith("https://"):
                url = urlsplit(picture)
                if url.hostname and url.username is None and "\\" not in picture:
                    user["avatarUrl"] = picture
        if (
            "email" in scopes
            and claims.get("email_verified") is True
            and _text(claims.get("email"), 320)
        ):
            user["email"] = claims["email"].strip()
        return user
