# Browser ↔ host protocol v1

Root defaults to `/auth`. This API belongs to the integrating site, not to the OIDC issuer. POST forms are same-origin, application/x-www-form-urlencoded. Enforce Origin and bind a short-lived login to the browser and to its original site session. Never cache or log authorization query strings, body, cookies, or tokens. Only the host establishes the session.

| Method | Path | Contract |
|---|---|---|
| GET | /connections | No query. Return `{"connections":[{"id":"campus","label":"Campus"}]}` for this site, with private, no-store caching. Never forward cookies or credentials. |
| POST | /login | Optional site-relative returnTo and method (passkey or a permitted connection ID). Popup and embedded flows include attempt, 32 lower-case hex. Embedded requests send mode=embedded without method. 303 to the configured frame origin for embedded, otherwise to the issuer. |
| GET | /callback | Exact registered URL. Validate the transaction, issuer, PKCE and nonce, redeem once. Redirect to a clean site path, or prepare a short-lived popup or embedded result. |
| GET | /session | 200 with status anonymous or authenticated and user {id, displayName, username?, email?, avatarUrl?}. No internal identity tokens or grants. |
| POST | /complete | Browser-bound attempt. Pending 202, approved 200 with session cookie, review 403 with public reference only. After success re-read /session. |
| POST | /cancel | Cancel one browser-bound attempt. Idempotent 204. No late callback may grant a cancelled attempt. |
| POST | /logout | Invalidate the site session. 204. Other apps and the central session are independent. |

A same-origin BroadcastChannel named `seer.auth.<attempt>` may send only `{type:"ready"}`. Always verify the host session. Clients can poll completion with bounded retries if notification is lost. A server-side guard reads local session and applies business policy, returning 401 for anonymous, 403 for denied and 503 for unavailable. Identity mapping uses issuer plus subject. A review outcome does not grant access.

中文 · 前端组件只访问本站后端。弹窗只通知进度，站点会话和资源授权以服务端为准。


## Application connections

Use the configured issuer **origin** and server-side client ID for `GET /api/v1/identity/connections?client_id=<clientId>`. Do not follow redirects. Return only unique IDs and plain-text labels, in issuer order. IDs match `^[a-z][a-z0-9-]{0,31}$`. Reserved identity routes and QQ are excluded. Never treat a label, ID or browser parameter as a destination URL.

The host checks a shortcut against the current list before starting a transaction. Pass the ID as a single `seer_method` authorization hint. `passkey` remains a separate native hint. An empty list disables all external hints. An older issuer's 404 gives an empty public list but preserves explicit legacy `github` requests. Reject a denied lookup or a malformed response. A missing route on an older host (404) also hides shortcuts. Neither listing nor selecting a method grants access.

中文 · 本站后端用配置的客户端 ID 查询连接，浏览器只接收公开的名称和 ID。快捷入口用 `method`，后端复核后转换为 `seer_method`。旧版 404 隐藏快捷入口，已有 GitHub 和通行密钥提示仍可用。

## Same-page sign-in

When connections are available, show one chooser before starting a transaction. The SEER account option opens the credential frame. A user click on an external option opens an isolated popup synchronously and posts `attempt`, `method` and `returnTo` without `mode`. Never send the external hint into a frame. If the popup is blocked, keep the page and draft, restore focus and allow retry. Before a transaction exists cancellation is local. After it starts, cancel the matching attempt, including when the browser cannot close the external window. A successful pickup requires a fresh session with the same public user ID.

Serve the page and host endpoints on the same origin. Use `Referrer-Policy: same-origin` on the page initiating sign-in. A document-wide `no-referrer` policy can turn Origin into `null` on a form POST. Reject missing and opaque origins. Include both `'self'` and the exact HTTPS frame origin in the page's CSP `frame-src`. The parent cannot read credentials or tokens. A same-origin callback can signal `{type:"seer:ready",attempt}` to its parent. Match the sending window, origin and attempt, then check completion on the server. The signal grants no access.

When a frame origin is configured, the Node and Python adapters return it as `Seer-Frame-Origin` on a successful same-origin session read. This public origin excludes paths, credentials and wildcards. The browser delegates `publickey-credentials-get` only to this exact HTTPS origin and sets `publickey-credentials-create 'none'` on the iframe. Missing or invalid origins disable delegation. Existing CSP, sandbox and parent Permissions Policy restrictions still apply.
