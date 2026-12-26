# SEER Authority for Python

[简体中文](https://github.com/Seeridia/seer-sdk/blob/main/python/README.zh-CN.md) · [FastAPI example](https://github.com/Seeridia/seer-sdk/tree/main/examples/fastapi) · [Browser protocol v1](https://github.com/Seeridia/seer-sdk/blob/main/contracts/host.md)

**0.2.0 public preview** · Python 3.11+ · Apache-2.0

This package runs the OIDC authorization-code flow in your Starlette or FastAPI backend. The browser submits same-origin forms and gets an opaque session cookie. Secrets, codes, PKCE verifiers, token validation and authorization stay on the server.

## FastAPI quick start

Install the [preview from PyPI](https://pypi.org/project/seer-authority/0.2.0/) in a Python 3.11+ virtual environment.

```sh
python -m pip install 'seer-authority[fastapi]==0.2.0' uvicorn
```

Plain `seer-authority` includes Starlette. Configure these settings in the server process.

| Variable | Value |
| --- | --- |
| `SEER_ISSUER` | Exact discovery issuer, including any path, e.g. `https://issuer.example/api/auth` |
| `SEER_CLIENT_ID` | Registered confidential web client ID |
| `SEER_CLIENT_SECRET` | Secret supplied through your server's secret manager |
| `SEER_APP_URL` | Canonical site origin, e.g. `https://app.example` |
| `SEER_FRAME_ORIGIN` | For embedded sign-in only. Set the dedicated HTTPS origin supplied by the issuer. Register your exact site origin and callback. |

Register the exact redirect URI `https://app.example/auth/callback` for this example. Mount the routes before any catch-all route. Put the database in an existing private, writable local directory.

```python
from typing import Annotated

from fastapi import Depends, FastAPI
from seer_authority import Session, SQLiteStore, create_auth

app = FastAPI()
auth = create_auth(store=SQLiteStore("sessions.sqlite"), scopes=["profile"])
auth.install(app)

@app.get("/api/me")
async def me(session: Annotated[Session, Depends(auth.require_session)]):
    return session["user"]
```

A normal HTML form works without JavaScript.

```html
<form method="post" action="/auth/login">
  <input type="hidden" name="returnTo" value="/account">
  <button>Sign in</button>
</form>
```

Serve the frontend and backend under one origin. In a reverse proxy, forward the original host and scheme from a trusted proxy only. Disable callback query strings, request bodies and cookie headers in access logs and traces. The example uses `uvicorn --no-access-log`.

## Starlette and authorization

Use the same `auth.install(app)` on a Starlette application. A handler can call `await auth.get_session(request)` for an optional session or `await auth.require_session(request)` for a protected route. The installed exception handler produces private JSON errors. The server session contains `issuer`, `subject`, `user` and absolute `expiresAt` in Unix milliseconds. Link application records with the **issuer and subject together**. Email and display data may be absent or change.

```python
from seer_authority import Review, SQLiteStore, create_auth

async def authorize(request, session):
    # accounts is the application's own identity and permission repository.
    account = await accounts.lookup(session["issuer"], session["subject"])
    if account is None:
        return False
    if account.pending:
        return Review(account.public_reference)
    return account.enabled

auth = create_auth(store=SQLiteStore("sessions.sqlite"), authorize=authorize)
```

Both synchronous and asynchronous policies receive `(request, session)`. Only `True` grants access. The policy runs on verified login, again at popup pickup, and on authenticated reads. Keep it idempotent. A review during login exposes only a public reference matching `[A-Za-z0-9_-]{1,128}` and creates no session. The application owns any enrollment record. Exceptions fail closed with 503. Add a resource-specific check with `Depends(auth.require_permission(can_edit))` or `await auth.require_permission(can_edit)(request)`. Apply your own CSRF and ownership checks on business endpoints.

## Host protocol

Set `base_path="/api/auth"` on the server and the corresponding `basePath` in the browser to change the prefix. Update the registered callback too. All POSTs require the exact site `Origin` and URL-encoded forms. Logout also accepts an empty POST. SDK responses are private and non-cacheable.

| Endpoint | Behavior |
| --- | --- |
| `POST /auth/login` | Optional local `returnTo` (default `/`) and `method=github` or `passkey`. A new login invalidates previous local access and pending work. Returns 303. |
| `GET /auth/callback` | Requires exact `iss` on success and error and a browser-bound single-use `state`. Redirects to the local destination or returns a sanitized result page. |
| `GET /auth/session` | 200 with `{"status":"anonymous"}` or `{"status":"authenticated","user":{...}}`. The profile has `id`, `displayName` and optional `username`, `avatarUrl`, `email`. |
| `POST /auth/complete` | Accepts `attempt`. Returns 202 pending, 200 authenticated with a session cookie, 403 review with a public reference, or an error. Re-read the session after success. |
| `POST /auth/cancel` | Accepts `attempt`. Idempotent 204. Late callbacks cannot sign in. |
| `POST /auth/logout` | 204. Revokes this app's session, invalidates pending work and clears cookies. Other apps and the identity provider remain signed in. |

For a popup, use the SDK browser package or send a fresh random 32-character lowercase hexadecimal `attempt` in the login form. The callback broadcasts only `{type:"ready"}` on `seer.auth.<attempt>`. The opener can also poll completion with a bounded timeout and cancel on abort. The callback never establishes a popup session. The browser must hold the transaction cookie to collect the result.

API guards return `{"error":code}` with 401 for anonymous, 403 for denied or 503 for a failed check. Start over after `attempt_expired` or `cancelled`. Hide protected content on `verification_unavailable`. A session probe is separate from resource authorization.

## Deployment boundaries

- Authlib constructs the PKCE S256 request and confidential `client_secret_basic` exchange. Discovery must match the configured issuer and advertise code, S256, RS256 and Basic authentication. SEER endpoints must share its origin. The client requires the callback issuer per [RFC 9207](https://www.rfc-editor.org/rfc/rfc9207.html) and validates RS256 against fresh JWKS, issuer, audience, authorized party, nonce, timestamps and the UserInfo subject per [OpenID Connect Core](https://openid.net/specs/openid-connect-core-1_0.html).
- By default only `openid` is requested. Opt into `profile` or `email` as needed. Only verified email is displayed. The public ID is a site-specific HMAC of the issuer, client ID and subject. For stability across client secret rotation, configure a separate, persistent high-entropy `public_id_secret` from first use and share it across workers.
- `SQLiteStore(path)` uses short transactions and works across processes sharing one local file. Protect the directory, database and backups. The file contains temporary OIDC secrets and personal data. Expired rows cannot be read and are pruned on subsequent logins. Avoid network filesystems and separate per-replica copies. This release targets one host.
- HTTPS cookies are host-only, Secure, HttpOnly and SameSite=Lax. Defaults are `transaction_ttl_ms=600000` and `session_ttl_ms=28800000`. The local lifetime is independent of ID token expiry. For timely revocation, check trusted application policy on every request. This preview implements local logout only.
- For isolated development, explicitly pass `store=MemoryStore(), demo=True`. Use one process and close the store at shutdown. HTTP is accepted only for loopback in demo mode. The issuer may still require an HTTPS callback. Keep `transport` unset except in trusted tests.

## Verify the distributions

From `python/`, run `uv run --no-project --python 3.12 python tests/check_dist.py`. It builds an sdist and wheel, installs them in separate temporary uv environments, verifies the Starlette-only import, and tests the installed FastAPI extra with an in-process issuer and ephemeral signing keys. The tests require no live account, deployment or JavaScript installation.
