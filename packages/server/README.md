# @seeridia/authority-server

SEER public preview 0.5.0 · Apache-2.0 · ESM on Node.js 24 or newer.

[Choose a stack](https://authority-docs.seeridia.top/en/quickstarts/?version=0.5.0) · [Session API](https://authority-docs.seeridia.top/en/reference/?version=0.5.0) · [Access checks](https://authority-docs.seeridia.top/en/access/) · [排查登录问题](https://authority-docs.seeridia.top/troubleshooting/)

Run the OIDC client and site sessions on the backend. The browser uses the [same-origin v1 protocol](https://github.com/Seeridia/seer-sdk/blob/main/contracts/host.md). Client credentials, provider tokens, OIDC subject and admission IDs stay on the server.

```sh
npm install @seeridia/authority-server@0.5.0 express@5 pg
```

```js
import express from 'express'
import { Pool } from 'pg'
import { createAuth, createPostgresStore } from '@seeridia/authority-server/express'

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const store = createPostgresStore(pool)
await store.setup() // Run once as a migration before serving traffic.
const auth = createAuth({ store, scopes: ['profile'] })

const app = express()
app.use(auth.basePath, auth.router()) // Mount before body parsers.
app.get('/api/me', auth.requireSession(), (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(req.auth.user)
})
app.listen(3000, '127.0.0.1')
```

## Configure a confidential web client

Register the exact public redirect URI `<SEER_APP_URL>/auth/callback`. Keep the scheme, port, path and trailing slash consistent. Use the configured route prefix in place of `/auth` when changing `basePath`. Register separate development and production clients. Use [the frame configuration](#embedded-sign-in) for same-page sign-in.

| Option             | Environment default  | Meaning                                                                                              |
| ------------------ | -------------------- | ---------------------------------------------------------------------------------------------------- |
| `issuer`           | `SEER_ISSUER`        | Exact provider issuer, including its path                                                            |
| `clientId`         | `SEER_CLIENT_ID`     | Registered confidential client                                                                       |
| `clientSecret`     | `SEER_CLIENT_SECRET` | Server-only client secret                                                                            |
| `appUrl`           | `SEER_APP_URL`       | Public site origin without a path                                                                    |
| `basePath`         | `/auth`              | Same prefix as the browser client                                                                    |
| `scopes`           | `['openid']`         | Always includes `openid`. Add `profile` or `email` only as needed                                    |
| `sessionTtlMs`     | 28,800,000           | Absolute session lifetime, capped by any admission expiry                                            |
| `transactionTtlMs` | 600,000              | Total lifetime for callback and popup pickup                                                         |
| `publicIdSecret`   | Client secret        | Set an independent, stable secret across replicas for public IDs that survive client secret rotation |
| `store`            | Development memory   | Required persistent store in production, including with host sessions                                |
| `fetch`            | Platform Fetch       | Optional trusted OIDC transport, including for in-process tests                                      |

`createAuth(options)` is synchronous. Configuration errors fail immediately. The first login or valid callback starts discovery. Concurrent requests share the discovery promise. Failed discovery can be retried on a new login.

Production requires HTTPS and `NODE_ENV=production`. HTTP is allowed on loopback in development. Route the site and auth prefix through the same trusted origin. Restrict accepted hosts at the edge, preserve the original path, Origin and individual Set-Cookie headers, and pass a canonical public URL to Fetch handlers. Node adapters construct the URL from `appUrl` and the request path. Disable caching and query, body, token and cookie logging at every proxy and application layer.

## Fetch API

```js
import { createAuth, AuthUnavailableError } from '@seeridia/authority-server'

const auth = createAuth({ store })
export const handleAuth = auth.handle

export async function me(request) {
  const session = await auth.guard(request)
  if (!('user' in session)) return session
  return Response.json(session.user, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function pageSession(request) {
  try {
    return await auth.getSession(request)
  } catch (error) {
    if (error instanceof AuthUnavailableError) return new Response('Try again later', { status: 503 })
    throw error
  }
}
```

- `auth.handle(request)` returns a Web Response. Forward every Set-Cookie separately.
- `auth.getSession(request)` returns `{ issuer, subject, user, expiresAt }` or `null` when anonymous or denied. Expiry is in Unix milliseconds. A verification outage throws `AuthUnavailableError` with code `verification_unavailable`.
- `auth.guard(request, policy?)` returns a verified session or a JSON Response with 401, 403 or 503. Apply resource ownership and business policy in each protected handler. Keep SSR and API responses private.
- `user` contains only `id`, `displayName` and optional `username`, `email`, `avatarUrl`. Default mapping derives the public ID with HMAC from issuer, client and subject. Profile fields require their scope. Only verified email is projected. Missing names fall back to `SEER user`.

### Frameworks

Each subpath exports the core options, errors and stores. Install the matching optional peer. Start a local demo from this package directory with the four settings above, a registered callback and a provider reachable from the server. The examples listen on loopback port 3000 or `PORT`. They use development memory.

| Import suffix | Mount                                           | Protected API                                                               | Runnable demo                                     |
| ------------- | ----------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------- |
| `/node`       | `createServer(auth.handler())`                  | `auth.guard(toRequest(req, auth.appUrl))` and `sendResponse(res, response)` | `node examples/node.mjs`                          |
| `/express`    | `app.use(auth.basePath, auth.router())`         | `auth.requireSession(policy?)`, then `req.auth`                             | `node examples/express.mjs`                       |
| `/fastify`    | `await app.register(auth.plugin())`             | `{ preHandler: auth.requireSession(policy) }`, then `req.auth`              | `node examples/fastify.mjs`                       |
| `/hono`       | `app.all(auth.basePath + '/*', auth.handler())` | `auth.requireSession(policy?)`, then `c.get('auth')`                        | `node examples/hono.mjs` with `@hono/node-server` |

Express TypeScript users should install `@types/express`. Hono exports `AuthEnv` for `new Hono<AuthEnv>()`. Use one auth instance per application and store. Keep request and user data local to each request.

### Login and popup flow

In the unreleased SDK, `await auth.getConnections()` and the same-origin `GET /auth/connections` expose only the configured application's public `{ id, label }` entries. Use the returned IDs for shortcuts. The host checks the current list again before translating `method` to `seer_method`. The issuer decides eligibility. The example below assumes GitHub is listed. Older issuers returning 404 retain the explicit GitHub hint. Use the browser SDK for a popup instead of a native full-page form.

中文 · 使用 `auth.getConnections()` 读取当前应用的连接，表单传入 `method`，后端复核后再设置 `seer_method`。只在列表中有 GitHub 时展示示例中的 GitHub 按钮。浏览器不得指定客户端或签发方地址。

```html
<form method="post" action="/auth/login">
  <input type="hidden" name="returnTo" value="/drafts" />
  <button>Sign in</button>
  <button name="method" value="github">GitHub</button>
  <button name="method" value="passkey">Passkey</button>
</form>
```

All POSTs require an exact Origin and URL-encoded forms. Use `Referrer-Policy: same-origin` on the sign-in page. A page-wide `no-referrer` policy can make a form submit with a null Origin, which the server rejects. Only local return paths are accepted. The server uses `openid-client` 6.9.1, code flow, client_secret_basic, S256, state and nonce. Discovery must match the issuer and advertise same-origin endpoints, S256, RS256 and Basic authentication. The callback requires the exact [RFC 9207 issuer](https://www.rfc-editor.org/rfc/rfc9207.html) and a single code or error. The server enables [JWS signature checks](https://github.com/panva/openid-client/blob/v6.9.1/docs/functions/enableNonRepudiationChecks.md) and fetches UserInfo via GET with the verified subject.

The default redirect is a 303 to the validated return path. The browser SDK adds a random 32-character lower-hex `attempt` for a popup. Only the initiating browser can claim the result. The popup sends only `{type:"ready"}` on `seer.auth.<attempt>`. The original page can poll POST `/complete` with `attempt`. A 202 is pending. After a 200 re-read GET `/session`. A 403 review contains only the public reference. A replacement login or logout invalidates the pending flow. Expired or consumed attempts return `attempt_expired`.

Starting a login switches accounts immediately. The built-in store revokes the old session and starts the new flow in one compare-and-set operation. The old cookie can still bind that browser to the flow but grants no access. Review, denial, cancellation and timeout all leave the browser signed out. A different site session appearing during the flow prevents pickup.

POST `/cancel` with the same `attempt` even if `/complete` is in flight. Cancellation returns 204 and can revoke that attempt's new session after the browser has processed Set-Cookie. An unrelated attempt leaves the current session intact. With host-owned sessions, a cancellation already sent with only the login cookie can race a committed response. A 409 `already_committed` means the host cookie was unavailable to revoke. Recheck `/session` after completion settles and retry `/cancel` with the same attempt and current cookies.

POST `/logout` revokes the current site's session, clears cookies and cancels pending work. The central session and other applications remain independent. In the 0.5.0 public preview, SDK cookies are HttpOnly, SameSite=Lax, Path=/, host-only and Secure on HTTPS. Successful login rotates the session proof. Ordinary sessions have an absolute lifetime with no online provider revocation check.

### Embedded sign-in

Use the same browser and server SDK version with a frame-enabled identity provider for the following flow.

1. Register the parent page's exact origin as `SEER_APP_URL`, for example `https://blog.example.com`. Register its full callback separately, for example `https://blog.example.com/auth/callback`. The callback origin must match the parent. Repeat for each environment.
2. Configure the server option `frameOrigin` or its environment default `SEER_FRAME_ORIGIN` using one dedicated HTTPS origin. For a private app select the private frame and verify that the issuer lists it as a WebAuthn related origin over the private route. The public frame cannot prove private access, even behind a private proxy. Its host must be separate from the app, issuer and admission service. Omit paths, trailing slashes, wildcards, credentials, queries and fragments. Never accept it from browser input. Leave it unset when unused.
3. Serve the article and `/auth` on one secure origin. Check that browser and proxy policies allow the isolated frame and its return to the same-origin callback. Keep credentials and identity prompts in the provider frame.
4. The browser checks `/auth/connections` before mounting a frame. An external choice uses the popup flow above, with no embedded mode field. For a SEER account the browser posts `attempt`, `returnTo` and `mode=embedded` to `/auth/login` inside an empty iframe. The server returns a 303 to the configured frame service with the authorization request, state, nonce and PKCE challenge. Omit `prompt` and `method`. The usual callback checks still apply, including the issuer.
5. The host callback sends `seer:ready` with the attempt to its own origin. The parent checks origin, frame window and attempt. The browser calls `/auth/complete` for the backend to verify the one-time result. Confirm the same public user through `/auth/session` before resuming the interrupted action.

Use the CLI's offline frame check, then verify the provider binding and registration separately. Exercise missing registration, denial, cancellation, timeout, expired or repeated callbacks, and account switching. Keep the draft intact. Check protected routes after logout and revocation before claiming existing sessions have ended.

中文 · 父页面来源必须与回调来源一致。应用后端的 `SEER_FRAME_ORIGIN` 只填一个独立 HTTPS 来源。私网应用选私网登录框，并从私网核对 WebAuthn 关联来源。即便经私网代理，公网登录框也不能获得私网证明。只在本站会话确认后恢复操作，退出和撤权需通过受保护接口另行验证。

## Existing accounts and authorization

```js
const auth = createAuth({
  store,
  async resolveUser({ issuer, subject, user }) {
    const account = await accounts.findByIdentity(issuer, subject)
    if (!account) {
      const reference = await enrollments.register(issuer, subject)
      return { status: 'review', reference }
    }
    if (account.disabled) return null
    return { id: account.publicId, displayName: account.name || user.displayName }
  },
  async authorize({ issuer, subject, request }) {
    return permissions.canUseSite(issuer, subject, request)
  },
})
```

Use the pair `(issuer, subject)` to map a local identity. Supply a stable, non-sensitive public account ID. Mapping returns a public user, `null` for denial or a review with a public reference matching `[A-Za-z0-9_-]{1,128}`. Review registers an identity without issuing a session. Make enrollment idempotent. Authorization runs during sign-in, popup pickup and authenticated reads. Only explicit `true` permits access. Thrown dependency errors yield 503.

### Host-owned sessions

Supply all three hooks together for a host that already owns sessions. The SDK then stores only short-lived login state. The host must rotate opaque IDs, prevent fixation, enforce expiry, and revoke sessions server-side.

```js
const auth = createAuth({
  store,
  async readSession(request) {
    // Return the StoredSession plus a stable host sessionId, or null.
    return hostSessions.read(request)
  },
  async createSession({ request, session }) {
    const fresh = await hostSessions.create(request, session)
    return {
      setCookie: fresh.cookie,
      discard: () => hostSessions.revoke(fresh.id),
    }
  },
  async destroySession({ request, session }) {
    if (session) await hostSessions.revoke(session.sessionId)
    return hostSessions.expiredCookie(request)
  },
})
```

Persist the supplied `StoredSession` intact, including `clientId`, any `accessId` and the server-only `loginAttempt` for popup cancellation. Keep `expiresAt` stable. Return `sessionId` on reads to distinguish multiple sessions for the same principal. Reads may repeat and must be side-effect free. The host returns one Set-Cookie value or an array of values. Never send headers directly from hooks. The SDK calls `discard` if cancellation wins during preparation. On a switch the SDK calls `destroySession` before creating a login flow. Revoke the exact supplied session atomically in the host store and throw on failure. The SDK checks that no host session remains before redirecting. The host store and the SDK store have separate transactions. If login fails after revocation, the old session stays revoked. Use conditional writes for concurrent issuance, cancellation and logout.

## Enhanced admission

Install `@seeridia/authority-admission@0.5.0` for the mTLS adapter or implement `AdmissionAdapter`. Supply the entire adapter at startup via `createAuth({ store, admission })`. Keep its connection and credentials on the server.

| Hook       | Extra input beyond `issuer`, `subject`, `clientId` | Result                                       |
| ---------- | -------------------------------------------------- | -------------------------------------------- |
| `exchange` | Verified `idToken`                                 | `{ accessId, expiresAt }` or `null`          |
| `check`    | Stored `accessId`                                  | Same access ID and current expiry, or `null` |
| `release`  | Stored `accessId`                                  | `void`                                       |

Return `null` for an explicit denial. Throw for outages. Enforce timeouts in the adapter. Every authenticated read and popup pickup must pass a live check. Missing, expired and mismatched grants fail closed. Local policies run after admission. Standard and enhanced sessions are incompatible. Logout commits local invalidation before best-effort release. Abandoned results eventually expire, so the provider must enforce its own grant lifetime.

If `release` throws, the optional `onDiagnostic` hook receives only `{ code: 'release_failed' }`. No tokens, identifiers, requests or exception details are passed. Observer errors cannot undo revocation. Keep the hook fast and bound its own I/O.

## Shared storage

- **PostgreSQL** uses `createPostgresStore(pool)` with a node-postgres pool. Run `await store.setup()` once per schema to create `seer_auth` and its expiry index. Schedule `await store.prune()` to remove expired rows. Reads and compare-and-set operations already exclude expired rows.
- **Redis** uses `createRedisStore(client, { prefix: 'seer:auth:' })` with a connected node-redis client. Use Redis 6.2+ with GET, EVAL, DEL and SET PXAT, persistence, protected transport and a no-eviction policy. The application owns the connection. Use a primary for reads and writes.
- **Custom** stores implement `SessionStore`. Read opaque strings, return `null` if absent or expired, and compare and replace the exact live value atomically. A null expected value means absent. A null replacement deletes. Return `false` only for a confirmed conflict. Throw on unknown outcomes. Use absolute millisecond expiry and synchronized clocks.
- **Memory** is for single-process development. Production rejects missing and memory stores, even in host session mode.

Protect the store like a credential database. It holds temporary PKCE material and site session records. The SDK stores digests of cookie proofs and discards provider tokens after verification and exchange.

## Package checks

Run `npm test` and `npm run typecheck` in the package. Tests generate synthetic RSA keys and use an isolated PostgreSQL cluster. The Redis test starts a disposable server on loopback when `redis-server` is on PATH or `SEER_TEST_REDIS_SERVER` points to its executable.

中文 · 服务端要求 Node.js 24 及以上版本。正式环境请配置 HTTPS、持久化存储和固定回调。弹窗只通知进度，原页面领取后重新读取本站会话。增强准入每次在线复核，依赖故障时拒绝访问。
