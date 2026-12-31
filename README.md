# SEER SDKs

[中文](README.zh-CN.md) · [Documentation](https://authority-docs.seeridia.top/en/) · [Identity provider](https://github.com/Seeridia/seer-authority) · [Releases](https://github.com/Seeridia/seer-sdk/releases)

**SEER SDK 0.5.0** supports redirect, popup and embedded sign-in through a central OpenID Connect provider. Your backend owns the site session and enforces access to each resource. Keep client secrets and provider tokens there. Only the identity provider collects credentials.

The 0.5.0 management clients use the SEER Authority v0.2.0 contract. Upgrade the server first. Sign-in and session APIs are unchanged. [Management API, CLI and local MCP](#private-management). Install the preview from [npm](https://www.npmjs.com/package/@seeridia/authority/v/0.5.0) or [PyPI](https://pypi.org/project/seer-authority/0.5.0/). The npm preview uses the `next` tag. Pin `0.5.0` in automation.

[Choose a stack](https://authority-docs.seeridia.top/en/quickstarts/?version=0.5.0) · [Sign-in components](https://authority-docs.seeridia.top/en/components/?version=0.5.0) · [Session API](https://authority-docs.seeridia.top/en/reference/?version=0.5.0) · [Troubleshooting](https://authority-docs.seeridia.top/en/troubleshooting/)

## Start with a running example

For two disposable applications and a local issuer, follow the [Blog + Notes demo](https://authority-docs.seeridia.top/en/start/). For an existing app, follow the [React + Express guide](https://authority-docs.seeridia.top/en/quickstarts/?pair=react-express&version=0.5.0) or choose another pair. The guide lists which checks ran for that combination.

Register separate development and production clients. Match the exact HTTPS callback, e.g. `https://blog.example.com/auth/callback`. Request `openid` and, only if needed, `profile` or `email`. Set `SEER_ISSUER` (including its path), `SEER_APP_URL` (site origin), `SEER_CLIENT_ID` and `SEER_CLIENT_SECRET` on the server. Keep the secret in server-side secret storage.

```sh
npm install @seeridia/authority-server@0.5.0 express@5 pg
```

```js
import express from 'express'
import { Pool } from 'pg'
import { createAuth, createPostgresStore } from '@seeridia/authority-server/express'

const app = express()
const store = createPostgresStore(new Pool({ connectionString: process.env.DATABASE_URL }))
await store.setup() // Provision the site session table before serving traffic.
const auth = createAuth({ store, scopes: ['profile'] })
app.use('/auth', auth.router()) // mount before body parsers
app.get('/api/me', auth.requireSession(), (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(req.auth.user)
})
app.listen(4100, '127.0.0.1')
```

Serve your page and backend through one HTTPS origin. Preserve Origin, Host, path and separate Set-Cookie headers. Disable request query logging. A plain form works without client JavaScript.

```html
<form method="post" action="/auth/login"><button>Sign in with SEER</button></form>
```

Keep application checks on every protected resource. Identify accounts by issuer and subject. An email address can be absent or change. Never infer administrative permissions from login. `resolveUser` can record an identity and return a review reference without granting a session. For the optional mTLS admission adapter, outages deny access. No automatic fallback.

## Same-page sign-in

**Unreleased** · The [browser SDK](packages/browser#embedded-sign-in) can show a single chooser before opening the frame. External options such as GitHub, Google or a campus OIDC account open in an isolated popup on click. Use `client.getConnections()` for custom shortcuts. See the [host protocol](contracts/host.md#application-connections) for Node.js, Python and older hosts.

Use the [CLI](packages/cli#frontend-examples) with the matching browser, backend and identity provider. Choose HTML, React, Vue or Svelte with `--frontend`, select the backend with `--framework` and opt in with `--embedded`. Run the CLI's `doctor --offline --embedded` to check the server environment.

Keep the article and draft mounted. SEER credentials stay in the isolated frame. If a shortcut is unavailable, offer [help with the existing account](https://authority-docs.seeridia.top/en/identity/#availability). Restore focus after cancellation and retry in place if a popup was blocked.

Register the exact parent origin and callback. Set `SEER_FRAME_ORIGIN` on the app backend to one dedicated HTTPS origin. Use the private frame for a private app. The public frame cannot prove private access. See the [server checklist](packages/server#embedded-sign-in). Accept success only after the site returns `authenticated` from `/auth/session`.

Test allow, deny, cancel, account switching, logout and revocation separately in each environment. Check protected routes before and after each change. Blocking new sign-ins alone does not confirm termination of existing sessions.

## Private management

**Management API compatibility.** The new management clients target SEER Authority v0.2.0 or later. If you use the legacy hosted management API, keep your existing SDK, CLI and MCP versions pinned until the server is upgraded. This change does not affect browser or backend sign-in calls.

Install the CLI in your project with `npm install -D --save-exact @seeridia/create-authority@0.5.0`. On the private network, store a dedicated personal access token in the local secret store as `SEER_TOKEN`. Set `SEER_URL` to the trusted origin, e.g. `https://authority.private.example`. Start with the smallest read scopes. Keep these settings out of all browser bundles.

```sh
npx create-authority management get-identity
npx create-authority management get-permissions
npx create-authority management list-apps --limit 10
npx create-authority mcp config
```

Start the [local MCP server](https://authority-docs.seeridia.top/en/management/mcp/) with `npx -y @seeridia/authority-mcp@0.5.0`. The CLI prints placeholders for the origin and token. Replace them through the host's secure settings.

**Self-hosted private ingress** requires mutual TLS by default. All four clients read the same local PEM file settings at startup. Set `SEER_CLIENT_CERT_FILE` (client certificate chain) and `SEER_CLIENT_KEY_FILE` (matching private key) together. Set `SEER_CA_FILE` only for a custom server CA bundle. It can also be used with one-way HTTPS. Leave all three unset for regular HTTPS with the default trust store. TLS settings require HTTPS even on loopback. They never disable hostname verification or replace the bearer token. Keep paths and PEMs out of logs, arguments and shared configuration.

Register one exact HTTPS callback per application. Creation accepts optional `scopes`, `environment` and `policy`. You can update `policy` later. The SDK submits the supplied fields once. See the [application contract](packages/management#application-contract).

The [TypeScript client](packages/management), [Python client](python#private-management), [CLI](packages/cli#private-management) and [stdio MCP server](packages/mcp) support all 35 management operations. The CLI and MCP default to preview for changes. Programmatic clients require an explicit preview flag for a dry run. Pending approvals need owner confirmation and a separate status check. See the [management quick start](https://authority-docs.seeridia.top/en/management/) and [API reference](https://authority-docs.seeridia.top/en/management/api/).

## Pick your integration

| Surface                             | Package                                                                   | Example                                                                |
| ----------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Native JS, custom element, headless | [@seeridia/authority](packages/browser)                                   | [Blog](examples/blog)                                                  |
| React, Vue, Svelte                  | [React](packages/react) · [Vue](packages/vue) · [Svelte](packages/svelte) | [UI samples](examples)                                                 |
| Node, Fetch, Express, Fastify, Hono | [@seeridia/authority-server](packages/server)                             | [Backends](packages/server/examples)                                   |
| Next.js App Router, Nuxt and Nitro  | [Next](packages/next) · [Nuxt](packages/nuxt)                             | [Next](examples/next) · [Nuxt](examples/nuxt)                          |
| Enhanced server admission           | [@seeridia/authority-admission](packages/admission)                       | [mTLS contract test](tests/admission.test.mjs)                         |
| Python 3.11+, Starlette and FastAPI | [seer-authority](python)                                                  | [FastAPI](examples/fastapi)                                            |
| Setup and diagnostics               | [@seeridia/create-authority](packages/cli)                                | [SDK guide](https://authority-docs.seeridia.top/en/sdk/?version=0.5.0) |
| Private API management              | [@seeridia/authority-management](packages/management)                      | [API, CLI and MCP tests](tests/management.test.mjs)                     |
| Local stdio MCP                     | [@seeridia/authority-mcp](packages/mcp)                                    | [Client setup](packages/mcp#configure-a-client)                          |

For local testing, [install the verified archives](docs/release.md). [Version 0.5.0](https://github.com/Seeridia/seer-sdk/releases/tag/v0.5.0) includes 11 npm packages and one Python distribution. The official public preview uses [host protocol v1](contracts/host.md), [architecture decisions](docs/decisions.md) and [these support boundaries](CHANGELOG.md). No certification is claimed.

## Verify from source

Use Node 24, npm 11, OpenSSL, redis-server, Python 3.11+ and a non-root account. The PostgreSQL tests start their own temporary cluster. No cloud credentials needed.

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm run verify
python -m pip install './python[fastapi]' pytest pytest-asyncio uvicorn
python -m pytest -c python/pyproject.toml python/tests examples/fastapi
PYTHON=python node --test tests/interop/vue-fastapi.test.mjs tests/management.test.mjs
```

[Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE)
