"""Server-only, asynchronous client for the private management v1 API."""

import json
import math
import os
import re
import ssl
from datetime import datetime
from importlib.resources import files
from typing import Any, Literal, TypedDict, Unpack
from urllib.parse import urlsplit
from uuid import uuid4

import anyio
import httpx

Result = dict[str, Any]
Status = Literal["active", "disabled"]
Network = Literal["private", "public", "unknown"]
Proof = Literal["verified", "missing", "unknown"]


class WriteOptions(TypedDict, total=False):
    preview: bool
    idempotency_key: str


class PageOptions(TypedDict, total=False):
    limit: int
    cursor: str


class AppPolicy(TypedDict):
    purpose: Literal["reader", "admin"]
    group: str | None
    private: bool
    listed: bool


class ManagementError(Exception):
    """A safe failure without a request, raw provider message or transport exception."""

    def __init__(
        self, code: str, status: int = 0, request_id: str | None = None, retryable: bool = False
    ):
        super().__init__(f"Management request failed (HTTP {status}, {code})." if status else code)
        self.code = code
        self.status = status
        self.request_id = request_id
        self.retryable = retryable


_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
_MAX_REQUEST_BYTES = 128 * 1024
_MAX_RESPONSE_BYTES = 2 * 1024 * 1024
_ROUTES: dict[str, Result] = json.loads(
    files(__package__).joinpath("_management.json").read_text(encoding="utf-8")
)
_FIELDS = frozenset(
    [
        "id",
        "key",
        "name",
        "scopes",
        "apps",
        "mode",
        "expiresAt",
        "tokenId",
        "restrictions",
        "networks",
        "privateNetwork",
        "alwaysConfirm",
        "items",
        "nextCursor",
        "total",
        "enabled",
        "version",
        "application",
        "redirectUris",
        "environment",
        "private",
        "group",
        "purpose",
        "listed",
        "policy",
        "delivery",
        "clientId",
        "createdAt",
        "updatedAt",
        "username",
        "email",
        "status",
        "admin",
        "groups",
        "mfa",
        "emailVerified",
        "members",
        "clients",
        "label",
        "current",
        "at",
        "until",
        "verified",
        "network",
        "proof",
        "userId",
        "role",
        "granted",
        "lastLoginAt",
        "activeSessions",
        "book",
        "rules",
        "sets",
        "testVersion",
        "tests",
        "effect",
        "include",
        "require",
        "exclude",
        "registeredGroup",
        "minutes",
        "fallback",
        "order",
        "origins",
        "expected",
        "verdict",
        "reason",
        "trace",
        "result",
        "actor",
        "target",
        "operationId",
        "action",
        "decision",
        "source",
        "requestId",
        "state",
        "preview",
        "requiresConfirmation",
        "defaultMethod",
        "allowPermanentTokens",
        "deleted",
        "affected",
        "applicationLogout",
        "actorName",
        "targetName",
        "resource",
        "resourceName",
    ]
)
_SENSITIVE = re.compile(
    r"seer_pat_|\bbearer\s|-----BEGIN [^\r\n]*(?:PRIVATE KEY|CERTIFICATE)", re.IGNORECASE
)
_RECEIPT_FIELDS = frozenset(
    [
        "preview",
        "action",
        "target",
        "requiresConfirmation",
        "state",
        "operationId",
        "requestId",
        "expiresAt",
        "clientId",
        "version",
        "enabled",
        "delivery",
    ]
)


def _app_receipt(data: Result) -> Result:
    """A group key is public, but a credential must never appear in an app receipt."""
    return {
        key: value
        for key, value in data.items()
        if key in _RECEIPT_FIELDS
        and not isinstance(value, (dict, list))
        and (key != "delivery" or value in ("pending", "ready", "external"))
    }


def _project(value: Any, schema: Result, depth: int = 0) -> Any:
    if depth > 16:
        raise ManagementError("invalid_response")
    if isinstance(value, str):
        return "[redacted]" if _SENSITIVE.search(value) else value
    if isinstance(value, list):
        return [_project(item, schema.get("items", {}), depth + 1) for item in value]
    if isinstance(value, dict):
        fields = schema.get("properties", {})
        return {
            k: _project(v, fields.get(k, {}), depth + 1)
            for k, v in value.items()
            if k in _FIELDS and (not fields or k in fields)
        }
    return value


def _matches(value: Any, schema: Result) -> bool:
    """Check the field kinds and constraints retained in the generated v1 contract."""
    if "const" in schema:
        return value is schema["const"]
    types = schema["type"]
    if isinstance(types, list):
        if value is None:
            return "null" in types
        types = types[0]
    if types == "object":
        return (
            isinstance(value, dict)
            and all(key in value for key in schema.get("required", []))
            and all(
                key not in value or _matches(value[key], child)
                for key, child in schema.get("properties", {}).items()
            )
        )
    if types == "array":
        return (
            isinstance(value, list)
            and schema.get("minItems", 0) <= len(value) <= schema.get("maxItems", len(value))
            and all(_matches(item, schema["items"]) for item in value)
        )
    if types == "boolean":
        return type(value) is bool
    if types == "integer":
        return type(value) is int and schema.get("minimum", value) <= value <= schema.get(
            "maximum", value
        )
    if types != "string" or not isinstance(value, str):
        return False
    if schema.get("format") == "date-time":
        try:
            return "T" in value and datetime.fromisoformat(value).tzinfo is not None
        except ValueError:
            return False
    return (
        schema.get("minLength", 0) <= len(value) <= schema.get("maxLength", len(value))
        and ("enum" not in schema or value in schema["enum"])
        and (
            "pattern" not in schema or re.fullmatch(schema["pattern"], value, re.ASCII) is not None
        )
    )


def _matched_schema(data: Result, schema: Result) -> Result | None:
    if "oneOf" in schema:
        matches = [_matched_schema(data, branch) for branch in schema["oneOf"]]
        valid = [item for item in matches if item is not None]
        return valid[0] if len(valid) == 1 else None
    return schema if _matches(data, schema) else None


def _id(value: str) -> str:
    if not isinstance(value, str) or not _ID.fullmatch(value):
        raise ManagementError("invalid_input")
    return value


def _group(value: str) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"[a-z][a-z0-9-]{1,62}", value):
        raise ManagementError("invalid_input")
    return value


def _origin(value: str) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"https?://[a-z0-9.\[\]:-]+/?", value):
        return False
    try:
        url = urlsplit(value)
        host = url.hostname
        if not host or url.port == 0:
            return False
        if url.scheme != "https" and host not in ("localhost", "127.0.0.1", "::1"):
            return False
        authority = f"[{host}]" if ":" in host else host
        if url.port is not None and url.port != (443 if url.scheme == "https" else 80):
            authority += f":{url.port}"
        return url.netloc == authority
    except ValueError:
        return False


def _callback(uri: str) -> bool:
    if not isinstance(uri, str) or len(uri) > 512 or not re.fullmatch(r"[!-~]+", uri):
        return False
    try:
        url = urlsplit(uri)
        return (
            uri == f"https://{url.netloc}{url.path}"
            and _origin(f"https://{url.netloc}")
            and not (url.hostname or "").endswith(".")
            and url.path.startswith("/")
            and "//" not in url.path
            and not {".", ".."}.intersection(url.path.split("/"))
            and not any(char in uri for char in ("%", "*", "\\"))
        )
    except ValueError:
        return False


def _version(value: int) -> int:
    if type(value) is not int or not 1 <= value <= 999_999_999:
        raise ManagementError("invalid_input")
    return value


def _strings(value: object) -> bool:
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


def _valid_origins(value: list[str]) -> bool:
    return (
        _strings(value)
        and len(value) <= 8
        and len(set(value)) == len(value)
        and all(_origin(s) and not s.endswith("/") and len(s) <= 512 for s in value)
    )


def _params(page: PageOptions, **filters: str | None) -> dict[str, str | int]:
    if set(page) - {"limit", "cursor"}:
        raise ManagementError("invalid_input")
    limit, cursor = page.get("limit"), page.get("cursor")
    if limit is not None and (type(limit) is not int or not 1 <= limit <= 100):
        raise ManagementError("invalid_input")
    result: dict[str, str | int] = {}
    if limit is not None:
        result["limit"] = limit
    for key, value in {"cursor": cursor, **filters}.items():
        if value is None:
            continue
        if not isinstance(value, str) or not value or not value.isprintable():
            raise ManagementError("invalid_input")
        if key in ("cursor", "actor", "target", "operationId"):
            _id(value)
        if key == "q" and len(value) > 80:
            raise ManagementError("invalid_input")
        if key == "action" and not re.fullmatch(r"[a-z.-]{1,64}", value):
            raise ManagementError("invalid_input")
        if key == "decision" and value not in ("allowed", "denied", "pending", "failed"):
            raise ManagementError("invalid_input")
        if key in ("since", "until"):
            try:
                if not value.endswith("Z") or "T" not in value:
                    raise ManagementError("invalid_input")
                datetime.fromisoformat(value)
            except ValueError:
                raise ManagementError("invalid_input") from None
        result[key] = value
    return result


def _app_fields(
    name: str | None,
    redirect_uris: list[str] | None,
    scopes: list[str] | None,
    policy: AppPolicy | None,
    enabled: bool | None = None,
) -> Result:
    if name is not None and (
        not isinstance(name, str) or not 1 <= len(name) <= 60 or not name.isprintable()
    ):
        raise ManagementError("invalid_input")
    if enabled is not None and type(enabled) is not bool:
        raise ManagementError("invalid_input")
    if scopes is not None and (
        not _strings(scopes)
        or not 1 <= len(scopes) <= 4
        or "openid" not in scopes
        or any(scope not in ("openid", "profile", "email", "groups") for scope in scopes)
        or len(set(scopes)) != len(scopes)
    ):
        raise ManagementError("invalid_input")
    if redirect_uris is not None and (
        not _strings(redirect_uris)
        or not 1 <= len(redirect_uris) <= 8
        or len(set(redirect_uris)) != len(redirect_uris)
        or any(not _callback(uri) for uri in redirect_uris)
        or (policy is not None and len(redirect_uris) != 1)
    ):
        raise ManagementError("invalid_input")
    if policy is not None and (
        not isinstance(policy, dict) or set(policy) != {"purpose", "group", "private", "listed"}
    ):
        raise ManagementError("invalid_input")
    if policy is not None:
        if (
            policy["purpose"] not in ("reader", "admin")
            or (policy["purpose"] == "admin") != (policy["group"] is not None)
            or type(policy["private"]) is not bool
            or type(policy["listed"]) is not bool
        ):
            raise ManagementError("invalid_input")
        if policy["group"] is not None:
            _group(policy["group"])
    fields = {
        "name": name,
        "redirectUris": redirect_uris,
        "scopes": scopes,
        "enabled": enabled,
        "policy": policy,
    }
    return {key: value for key, value in fields.items() if value is not None}


def _decode(status: int, raw: bytearray, name: str, preview: bool) -> Result:
    try:
        data = json.loads(raw)
    except (ValueError, RecursionError):
        data = None
    if not isinstance(data, dict):
        data = {}
    if not 200 <= status < 300:
        code = data.get("code")
        request_id = data.get("requestId")
        raise ManagementError(
            code
            if isinstance(code, str)
            and re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]{0,63}", code)
            and not _SENSITIVE.search(code)
            else "request_failed",
            status,
            request_id
            if isinstance(request_id, str)
            and _ID.fullmatch(request_id)
            and not _SENSITIVE.search(request_id)
            else None,
            data.get("retryable") is True,
        )
    route = _ROUTES[name]
    if name == "getApp" and "environment" not in data:
        route = route["hosted"]
    response = route["responses"].get(str(status))
    schema = _matched_schema(data, response) if response else None
    operation = data.get("operationId")
    if (
        not schema
        or ("preview" in schema["properties"]) != preview
        or (data.get("preview") is True) != preview
        or (isinstance(operation, str) and _SENSITIVE.search(operation))
    ):
        raise ManagementError("invalid_response")
    if name in ("createApp", "rotateAppSecret"):
        data = _app_receipt(data)
    elif name == "getOperation" and data.get("action") in ("client.create", "client.rotate"):
        receipt = data.get("result")
        data = _app_receipt(data)
        data["result"] = _app_receipt(receipt) if isinstance(receipt, dict) else None
    result = _project(data, schema)
    if not isinstance(result, dict) or not result:
        raise ManagementError("invalid_response")
    return result


def _management_tls(origin: str) -> bool | ssl.SSLContext:
    cert = os.getenv("SEER_CLIENT_CERT_FILE")
    key = os.getenv("SEER_CLIENT_KEY_FILE")
    ca = os.getenv("SEER_CA_FILE")
    if cert is None and key is None and ca is None:
        return True
    if (
        not origin.startswith("https://")
        or (cert is None) != (key is None)
        or "" in (cert, key, ca)
    ):
        raise ManagementError("invalid_tls_configuration")
    try:
        context = (
            ssl.create_default_context(cafile=ca)
            if ca
            else httpx.create_ssl_context(trust_env=False)
        )
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        if cert and key:
            # Never let OpenSSL prompt on stdin for an encrypted private key.
            context.load_cert_chain(cert, key, password=lambda: b"")
        return context
    except (OSError, ValueError):
        pass
    # Do not chain a file-system or TLS exception containing local details.
    raise ManagementError("invalid_tls_configuration")


class ManagementClient:
    """A fixed set of management operations. No redirects, ambient proxies or automatic retries."""

    __slots__ = ("__token", "_base", "_timeout", "_verify")

    def __init__(
        self, *, url: str | None = None, token: str | None = None, timeout: float = 10.0
    ) -> None:
        origin = os.getenv("SEER_URL", "") if url is None else url
        pat = os.getenv("SEER_TOKEN", "") if token is None else token
        if not _origin(origin):
            raise ManagementError("invalid_SEER_URL")
        if not isinstance(pat, str) or not re.fullmatch(r"seer_pat_[A-Za-z0-9_-]{43}", pat):
            raise ManagementError("invalid_SEER_TOKEN")
        if not math.isfinite(timeout) or timeout <= 0:
            raise ManagementError("invalid_timeout")
        self._base = origin.rstrip("/") + "/api/management/v1"
        self._verify = _management_tls(origin)
        self.__token = pat
        self._timeout = timeout

    async def _request(
        self,
        operation: str,
        path: str,
        *,
        params: dict[str, str | int] | None = None,
        body: Result | None = None,
        headers: dict[str, str] | None = None,
    ) -> Result:
        encoded = None
        if body is not None:
            encoded = json.dumps(body, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if _SENSITIVE.search(json.dumps([path, params, headers])) or (
            encoded and (_SENSITIVE.search(encoded) or len(encoded.encode()) > _MAX_REQUEST_BYTES)
        ):
            raise ManagementError("invalid_input")
        request_headers = {"Authorization": f"Bearer {self.__token}", "Accept": "application/json"}
        if encoded is not None:
            request_headers["Content-Type"] = "application/json"
        request_headers.update(headers or {})
        raw = bytearray()
        try:
            with anyio.fail_after(self._timeout):
                async with (
                    httpx.AsyncClient(
                        timeout=self._timeout,
                        follow_redirects=False,
                        trust_env=False,
                        verify=self._verify,
                    ) as http,
                    http.stream(
                        _ROUTES[operation]["method"],
                        self._base + path,
                        params=params,
                        content=encoded,
                        headers=request_headers,
                    ) as response,
                ):
                    async for chunk in response.aiter_bytes():
                        if len(raw) + len(chunk) > _MAX_RESPONSE_BYTES:
                            raise ManagementError("invalid_response")
                        raw.extend(chunk)
                    return _decode(
                        response.status_code, raw, operation, bool(params and "preview" in params)
                    )
        except (httpx.HTTPError, TimeoutError, OSError, ValueError):
            pass
        raise ManagementError("transport_error")

    async def _write(
        self,
        operation: str,
        path: str,
        version: int | None,
        body: Result | None,
        *,
        preview: bool = False,
        idempotency_key: str | None = None,
    ) -> Result:
        key = str(uuid4()) if idempotency_key is None else idempotency_key
        if (
            type(preview) is not bool
            or not isinstance(key, str)
            or not re.fullmatch(r"[A-Za-z0-9_-]{16,128}", key)
        ):
            raise ManagementError("invalid_input")
        headers = {"Idempotency-Key": key}
        # Only resource creation omits If-Match. Rotation is a versioned POST.
        if path not in ("/apps", "/groups"):
            if version is None:
                raise ManagementError("invalid_input")
            headers["If-Match"] = f'"{_version(version)}"'
        return await self._request(
            operation,
            path,
            params={"preview": "true"} if preview else None,
            body=body,
            headers=headers,
        )

    async def get_identity(self) -> Result:
        return await self._request("getIdentity", "/me")

    async def get_permissions(self) -> Result:
        return await self._request("getPermissions", "/me/permissions")

    async def list_apps(self, *, q: str | None = None, **page: Unpack[PageOptions]) -> Result:
        return await self._request("listApps", "/apps", params=_params(page, q=q))

    async def get_app(self, id: str) -> Result:
        return await self._request("getApp", f"/apps/{_id(id)}")

    async def create_app(
        self,
        *,
        application: str,
        name: str,
        redirect_uris: list[str],
        scopes: list[str] | None = None,
        environment: str | None = None,
        policy: AppPolicy | None = None,
        **options: Unpack[WriteOptions],
    ) -> Result:
        if (
            not isinstance(application, str)
            or not re.fullmatch(r"[a-z][a-z0-9-]{0,62}", application)
            or name is None
            or not isinstance(redirect_uris, list)
            or (
                environment is not None
                and (
                    not isinstance(environment, str)
                    or not re.fullmatch(r"[a-z][a-z0-9-]{0,62}", environment)
                    or len(redirect_uris) != 1
                )
            )
        ):
            raise ManagementError("invalid_input")
        body = _app_fields(name, redirect_uris, scopes, policy)
        body["application"] = application
        if environment is not None:
            body["environment"] = environment
        return await self._write("createApp", "/apps", None, body, **options)

    async def update_app(
        self,
        id: str,
        *,
        version: int,
        name: str | None = None,
        redirect_uris: list[str] | None = None,
        scopes: list[str] | None = None,
        enabled: bool | None = None,
        policy: AppPolicy | None = None,
        **options: Unpack[WriteOptions],
    ) -> Result:
        body = _app_fields(name, redirect_uris, scopes, policy, enabled)
        if not body:
            raise ManagementError("invalid_input")
        return await self._write("updateApp", f"/apps/{_id(id)}", version, body, **options)

    async def delete_app(self, id: str, *, version: int, **options: Unpack[WriteOptions]) -> Result:
        return await self._write("deleteApp", f"/apps/{_id(id)}", version, None, **options)

    async def update_app_origins(
        self,
        id: str,
        *,
        origins: list[str],
        version: int,
        test_version: int,
        **options: Unpack[WriteOptions],
    ) -> Result:
        """Change the registered callback origins using both versions from get_policies()."""
        if not _valid_origins(origins):
            raise ManagementError("invalid_input")
        return await self._write(
            "updateAppOrigins",
            f"/apps/{_id(id)}/origins",
            version,
            {"origins": origins, "testVersion": _version(test_version)},
            **options,
        )

    async def rotate_app_secret(
        self, id: str, *, version: int, **options: Unpack[WriteOptions]
    ) -> Result:
        """Request owner approval for separate credential delivery. No secret is returned."""
        return await self._write(
            "rotateAppSecret", f"/apps/{_id(id)}/rotate-secret", version, None, **options
        )

    async def list_app_sessions(self, id: str, **page: Unpack[PageOptions]) -> Result:
        return await self._request(
            "listAppSessions", f"/apps/{_id(id)}/sessions", params=_params(page)
        )

    async def revoke_app_session(
        self, id: str, session_id: str, *, version: int, **options: Unpack[WriteOptions]
    ) -> Result:
        """Use the session reference and version from list_app_sessions()."""
        return await self._write(
            "revokeAppSession",
            f"/apps/{_id(id)}/sessions/{_id(session_id)}",
            version,
            None,
            **options,
        )

    async def list_users(
        self,
        *,
        q: str | None = None,
        status: Status | None = None,
        role: Literal["authority_admin", "member"] | None = None,
        group: str | None = None,
        mfa: Literal["enabled", "disabled"] | None = None,
        sessions: Literal["active", "none"] | None = None,
        since: str | None = None,
        **page: Unpack[PageOptions],
    ) -> Result:
        if status not in (None, "active", "disabled") or role not in (
            None,
            "authority_admin",
            "member",
        ):
            raise ManagementError("invalid_input")
        if mfa not in (None, "enabled", "disabled") or sessions not in (None, "active", "none"):
            raise ManagementError("invalid_input")
        params = _params(
            page,
            q=q,
            status=status,
            role=role,
            group=_group(group) if group is not None else None,
            mfa=mfa,
            sessions=sessions,
            since=since,
        )
        return await self._request("listUsers", "/users", params=params)

    async def get_user(self, id: str) -> Result:
        return await self._request("getUser", f"/users/{_id(id)}")

    async def update_user(
        self,
        id: str,
        *,
        version: int,
        status: Status,
        reason_code: Literal["access_removed", "security_review", "restored"],
        **options: Unpack[WriteOptions],
    ) -> Result:
        if status not in ("active", "disabled") or reason_code not in (
            "access_removed",
            "security_review",
            "restored",
        ):
            raise ManagementError("invalid_input")
        return await self._write(
            "updateUser",
            f"/users/{_id(id)}",
            version,
            {"status": status, "reasonCode": reason_code},
            **options,
        )

    async def update_role(
        self,
        id: str,
        *,
        version: int,
        granted: bool,
        role: Literal["authority_admin"] = "authority_admin",
        **options: Unpack[WriteOptions],
    ) -> Result:
        if role != "authority_admin" or type(granted) is not bool:
            raise ManagementError("invalid_input")
        return await self._write(
            "updateRole",
            f"/users/{_id(id)}/role",
            version,
            {"role": role, "granted": granted},
            **options,
        )

    async def replace_groups(
        self, id: str, *, version: int, groups: list[str], **options: Unpack[WriteOptions]
    ) -> Result:
        if not _strings(groups) or len(groups) > 100 or len(set(groups)) != len(groups):
            raise ManagementError("invalid_input")
        return await self._write(
            "replaceGroups",
            f"/users/{_id(id)}/groups",
            version,
            {"groups": [_group(g) for g in groups]},
            **options,
        )

    async def list_groups(self, *, q: str | None = None, **page: Unpack[PageOptions]) -> Result:
        return await self._request("listGroups", "/groups", params=_params(page, q=q))

    async def get_group(self, key: str) -> Result:
        return await self._request("getGroup", f"/groups/{_group(key)}")

    async def create_group(self, key: str, *, name: str, **options: Unpack[WriteOptions]) -> Result:
        if not 1 <= len(name) <= 64 or not name.isprintable():
            raise ManagementError("invalid_input")
        return await self._write(
            "createGroup", "/groups", None, {"key": _group(key), "name": name}, **options
        )

    async def update_group(
        self, key: str, *, name: str, version: int, **options: Unpack[WriteOptions]
    ) -> Result:
        if not 1 <= len(name) <= 64 or not name.isprintable():
            raise ManagementError("invalid_input")
        return await self._write(
            "updateGroup", f"/groups/{_group(key)}", version, {"name": name}, **options
        )

    async def list_members(self, key: str, **page: Unpack[PageOptions]) -> Result:
        return await self._request(
            "listMembers", f"/groups/{_group(key)}/members", params=_params(page)
        )

    async def add_member(
        self, key: str, user_id: str, *, version: int, **options: Unpack[WriteOptions]
    ) -> Result:
        return await self._write(
            "addMember", f"/groups/{_group(key)}/members/{_id(user_id)}", version, None, **options
        )

    async def remove_member(
        self, key: str, user_id: str, *, version: int, **options: Unpack[WriteOptions]
    ) -> Result:
        return await self._write(
            "removeMember",
            f"/groups/{_group(key)}/members/{_id(user_id)}",
            version,
            None,
            **options,
        )

    async def list_sessions(self, id: str, **page: Unpack[PageOptions]) -> Result:
        return await self._request(
            "listSessions", f"/users/{_id(id)}/sessions", params=_params(page)
        )

    async def revoke_sessions(
        self, id: str, *, version: int, **options: Unpack[WriteOptions]
    ) -> Result:
        return await self._write(
            "revokeSessions", f"/users/{_id(id)}/sessions", version, None, **options
        )

    async def revoke_session(
        self, id: str, device_id: str, *, version: int, **options: Unpack[WriteOptions]
    ) -> Result:
        return await self._write(
            "revokeSession", f"/users/{_id(id)}/sessions/{_id(device_id)}", version, None, **options
        )

    async def get_policies(self) -> Result:
        return await self._request("getPolicies", "/policies")

    async def publish_policies(
        self, *, version: int, test_version: int, book: Result, **options: Unpack[WriteOptions]
    ) -> Result:
        if (
            not isinstance(book, dict)
            or set(book) != {"rules", "sets", "apps"}
            or any(not isinstance(rows, list) for rows in book.values())
            or any(not isinstance(row, dict) for rows in book.values() for row in rows)
        ):
            raise ManagementError("invalid_input")
        for app in book["apps"]:
            if set(app) - {"registeredGroup"} != {
                "minutes",
                "clientId",
                "fallback",
                "privateNetwork",
                "mfa",
                "order",
                "origins",
            }:
                raise ManagementError("invalid_input")
            if not _valid_origins(app["origins"]) or not _strings(app["order"]):
                raise ManagementError("invalid_input")
        for rule in book["rules"]:
            if set(rule) != {"id", "name", "effect", "include", "require", "exclude"} or any(
                not _strings(rule[key]) for key in ("include", "require", "exclude")
            ):
                raise ManagementError("invalid_input")
        for group in book["sets"]:
            if set(group) != {"id", "name", "members"} or not _strings(group["members"]):
                raise ManagementError("invalid_input")
        return await self._write(
            "publishPolicies",
            "/policies",
            version,
            {"book": book, "testVersion": _version(test_version)},
            **options,
        )

    async def update_tests(
        self, *, version: int, tests: list[Result], **options: Unpack[WriteOptions]
    ) -> Result:
        if (
            not isinstance(tests, list)
            or len(tests) > 200
            or any(
                not isinstance(case, dict)
                or set(case) != {"id", "name", "clientId", "userId", "network", "proof", "expected"}
                or any(not isinstance(field, str) for field in case.values())
                or case["expected"] not in ("allow", "deny", "verify")
                or case["network"] not in ("private", "public", "unknown")
                or case["proof"] not in ("verified", "missing", "unknown")
                for case in tests
            )
        ):
            raise ManagementError("invalid_input")
        return await self._write(
            "updateTests", "/policies/tests", version, {"tests": tests}, **options
        )

    async def simulate_access(
        self, *, client_id: str, user_id: str, network: Network, proof: Proof
    ) -> Result:
        return await self._request(
            "simulateAccess",
            "/policies/simulate",
            body=_scenario(client_id, user_id, network, proof),
        )

    async def explain_access(
        self, *, client_id: str, user_id: str, network: Network, proof: Proof
    ) -> Result:
        return await self._request(
            "explainAccess", "/policies/explain", body=_scenario(client_id, user_id, network, proof)
        )

    async def list_audit_events(
        self,
        *,
        q: str | None = None,
        actor: str | None = None,
        target: str | None = None,
        operation_id: str | None = None,
        action: str | None = None,
        decision: str | None = None,
        since: str | None = None,
        until: str | None = None,
        **page: Unpack[PageOptions],
    ) -> Result:
        params = _params(
            page,
            q=q,
            actor=actor,
            target=target,
            operationId=operation_id,
            action=action,
            decision=decision,
            since=since,
            until=until,
        )
        return await self._request("listAuditEvents", "/audit-events", params=params)

    async def get_settings(self) -> Result:
        return await self._request("getSettings", "/settings")

    async def update_settings(
        self,
        *,
        version: int,
        default_method: Literal["otp", "securityKey"],
        **options: Unpack[WriteOptions],
    ) -> Result:
        if default_method not in ("otp", "securityKey"):
            raise ManagementError("invalid_input")
        return await self._write(
            "updateSettings", "/settings", version, {"defaultMethod": default_method}, **options
        )

    async def get_operation(self, id: str) -> Result:
        return await self._request("getOperation", f"/operations/{_id(id)}")


def _scenario(client_id: str, user_id: str, network: Network, proof: Proof) -> Result:
    if network not in ("private", "public", "unknown") or proof not in (
        "verified",
        "missing",
        "unknown",
    ):
        raise ManagementError("invalid_input")
    return {"clientId": _id(client_id), "userId": _id(user_id), "network": network, "proof": proof}
