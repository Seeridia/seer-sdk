# @seeridia/authority-management

Node.js 24+ · ESM with TypeScript declarations · [Management quick start](https://authority-docs.seeridia.top/en/management/) · [API reference](https://authority-docs.seeridia.top/en/management/api/) · [中文](https://authority-docs.seeridia.top/management/)

Use this package in a trusted server process on the private network. Create a dedicated personal access token in the console. Start with read scopes and the smallest application set. Keep the token in the local secret store. Never send it to a browser, put it in a URL, pass it on the command line or paste it into chat.

**Management API compatibility.** The new management clients target SEER Authority v0.2.0 or later. If you use the legacy hosted management API, keep your existing SDK, CLI and MCP versions pinned until the server is upgraded. This change does not affect browser or backend sign-in calls.

## Read the current identity and one page

Install the matching preview with `npm install --save-exact @seeridia/authority-management@0.5.0`. From the source workspace run `npm ci --ignore-scripts`. For an interactive Bash session, use a hidden prompt.

```bash
export SEER_URL=https://authority.private.example
read -rsp 'SEER token: ' SEER_TOKEN
export SEER_TOKEN
```

```ts
import { createManagement } from '@seeridia/authority-management'

const api = createManagement() // or { url, token, timeoutMs: 10000 } from trusted configuration
const identity = await api.getIdentity()
const { restrictions } = await api.getPermissions()
const { items, nextCursor } = await api.listApps({ limit: 10 })
if (nextCursor) await api.listApps({ limit: 10, cursor: nextCursor })
```

The client appends `/api/management/v1` to an exact origin. HTTPS is required except on localhost, 127.0.0.1 or [::1]. Requests never follow redirects. Use the client ID as an application ID. Pages default to 25 entries, accept 1–100 and end at `nextCursor: null`. A null `identity.apps` means no app filter. The server still enforces scopes, network restrictions and approvals. A token scoped to specific apps cannot administer global resources.

## Private ingress and mTLS

Use the origin of your own private management listener, including its port when needed. The self-hosted private listener requires mutual TLS by default. Configure the trusted local process before calling `createManagement()`.

| Environment variable | Local PEM file |
| --- | --- |
| `SEER_CLIENT_CERT_FILE` | Client certificate, followed by any intermediate certificates |
| `SEER_CLIENT_KEY_FILE` | Matching private key readable by this process without an interactive prompt |
| `SEER_CA_FILE` | Optional CA bundle for verifying the server |

Set the client pair together. The server CA can also be configured on its own. For ordinary HTTPS using the default trust store, unset all three variables. Supplying a TLS file requires HTTPS, even on loopback. The client verifies the server name and certificate chain, enforces TLS 1.2 or later, and still sends the bearer token. After rotation create a new client. Never pass file paths or PEM data as tool arguments, paste them into chat or log them.

## Application contract

All 35 methods follow the [SEER Authority management OpenAPI document](https://github.com/Seeridia/seer-authority/blob/main/docs/contracts/management.openapi.json). The client sends only the fields supplied and never retries a rejected write.

| Operation | Fields |
| --- | --- |
| `createApp` | Supply `application`, `name` and `redirectUris` with one exact HTTPS callback. `scopes`, `environment` and `policy` are optional. |
| `updateApp` | Supply `id`, `version` and at least one of `name`, `redirectUris`, `scopes`, `enabled` or `policy`. A replacement callback must also be a single URL. |
| `getApp` | Returns `environment` and a `purpose` of `reader` or `admin`. |

When specifying scopes, include `openid`. For a `reader` policy set `group` to `null`. An `admin` policy requires a group key.

App-limited tokens can use `sessions:read` and `sessions:revoke` only for the selected apps. Global user sessions require a token without an app filter. Regression test `expected` values are `allow`, `deny` and `verify`. Simulation and explanation can also report `unknown`. Each success response is validated by operation and HTTP status. Missing or mistyped fields cause `invalid_response`.

## Preview and check changes

```ts
const snapshot = await api.getPolicies()
const decision = await api.explainAccess({
  clientId: 'blog', userId: 'u1', network: 'private', proof: 'verified',
})
const preview = await api.publishPolicies({
  version: snapshot.version, book: snapshot.book, testVersion: snapshot.testVersion, preview: true,
})
```

Programmatic writes **request execution by default**. Pass `preview: true` to validate without applying. After authorization, submit the reviewed payload with the same resource version. Creates omit `version`. Membership and user device revocation use the user's version. For `updateTests`, pass `version: snapshot.testVersion`. Publishing the book requires both versions. `If-Match` is quoted automatically.

### Application changes

Use `policies:read` to get the current policy and test versions. Changing embedded origins requires `apps:write`. Only origins matching registered callbacks qualify. The server runs regression checks before applying the change.

```ts
const id = 'blog'
const { version, testVersion } = await api.getPolicies()
await api.updateAppOrigins({ id, origins: ['https://blog.example'], version, testVersion, preview: true })
const app = await api.getApp({ id })
await api.rotateAppSecret({ id, version: app.version, preview: true })
const sessions = await api.listAppSessions({ id, limit: 10 })
const session = sessions.items[0]
if (session) {
  await api.revokeAppSession({ id, sessionId: session.id, version: session.version, preview: true })
}
```

Rotation requires the independent `apps:rotate` grant and owner confirmation, including in automatic mode. After approval, `delivery: "pending"` means credential delivery is queued separately. Creation can also queue delivery. The API never returns a client secret. Use `sessions:read` and `sessions:revoke` for application sessions. Each row carries its own reference and version.

Each write generates a fresh UUID. Supply a stable `idempotencyKey` of 16–128 letters, digits, underscores or hyphens if you must reconcile a lost response. Reserve it for one logical write. There is no automatic retry. If the server returns `state: "pending"`, ask the owner to review the request in the console. Read `await api.getOperation({ id: result.operationId })` with the same token. A pending approval, pending credential delivery and `applicationLogout: "unconfirmed"` have distinct meanings. None confirms application logout.

`ManagementError` provides a safe `code`, HTTP `status` (0 without a response), optional `requestId` and `retryable`. On 401 check expiry or revocation, on 403 check private access and grants, on 409/412 read the current state again, and on 429 pause before trying another request. Do not log request or response bodies. Authorized results can contain personal information.

## Operations

| Area | Methods |
| --- | --- |
| Identity | `getIdentity`, `getPermissions` |
| Applications | `listApps`, `getApp`, `createApp`, `updateApp`, `updateAppOrigins`, `rotateAppSecret`, `deleteApp` |
| Users | `listUsers`, `getUser`, `updateUser`, `updateRole`, `replaceGroups` |
| Groups | `listGroups`, `getGroup`, `createGroup`, `updateGroup`, `listMembers`, `addMember`, `removeMember` |
| Access | `getPolicies`, `simulateAccess`, `explainAccess`, `updateTests`, `publishPolicies` |
| Sessions | `listAppSessions`, `revokeAppSession`, `listSessions`, `revokeSession`, `revokeSessions` |
| Oversight | `listAuditEvents`, `getOperation`, `getSettings`, `updateSettings` |

The exported `managementOperations` includes the input schema and required scopes for each operation. The [CLI](https://github.com/Seeridia/seer-sdk/tree/main/packages/cli) and [local MCP server](https://github.com/Seeridia/seer-sdk/tree/main/packages/mcp) use the same list. Neither can issue tokens or retrieve client secrets.

中文 · 在私网服务端配置 `SEER_URL` 与 `SEER_TOKEN`。先用 `getIdentity()` 和 `getPermissions()` 核对权限，再用 `listApps({ limit: 10 })` 查看可访问应用。SDK 写操作默认申请执行，预览需传 `preview: true`。修改前读取版本，审批中用同一令牌查询 `getOperation`。不要把用户资料或审计数据写入日志。

自托管私网默认需要双向 TLS。将 `SEER_CLIENT_CERT_FILE` 与 `SEER_CLIENT_KEY_FILE` 成对设为本机 PEM 文件路径，使用私有 CA 时另设 `SEER_CA_FILE`。配置 TLS 文件必须使用 HTTPS，不要将路径或 PEM 内容放入工具参数或日志。创建应用时登记一个精确的 HTTPS 回调地址，可选填 `scopes`、`environment` 和 `policy`。更新时可修改 `policy`。
