# Browser ↔ host protocol v1

Root defaults to `/auth`. This API belongs to the integrating site, not to the OIDC issuer. POST forms are same-origin, application/x-www-form-urlencoded. Enforce Origin and bind a short-lived login to the browser and to its original site session. Never cache or log authorization query strings, body, cookies, or tokens. Only the host establishes the session.

| Method | Path | Contract |
|---|---|---|
| POST | /login | Optional site-relative returnTo and method (github, passkey). Popup adds attempt, 32 lower-case hex. 303 to the issuer. |
| GET | /callback | Exact registered URL. Validate the transaction, issuer, PKCE and nonce, redeem once. Redirect to a clean site path, or prepare a short-lived popup result. |
| GET | /session | 200 with status anonymous or authenticated and user {id, displayName, username?, email?, avatarUrl?}. No internal identity tokens or grants. |
| POST | /complete | Browser-bound attempt. Pending 202, approved 200 with session cookie, review 403 with public reference only. After success re-read /session. |
| POST | /cancel | Cancel one browser-bound attempt. Idempotent 204. No late callback may grant a cancelled attempt. |
| POST | /logout | Invalidate the site session. 204. Other apps and the central session are independent. |

A same-origin BroadcastChannel named `seer.auth.<attempt>` may send only `{type:"ready"}`. Always verify the host session. Clients can poll completion with bounded retries if notification is lost. A server-side guard reads local session and applies business policy, returning 401 for anonymous, 403 for denied and 503 for unavailable. Identity mapping uses issuer plus subject. A review outcome does not grant access.

中文 · 前端组件只访问本站后端。弹窗只通知进度，站点会话和资源授权以服务端为准。
