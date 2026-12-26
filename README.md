# SEER SDKs

[中文](README.zh-CN.md) · [Documentation](https://authority-docs.seeridia.top/en/) · [Identity provider](https://github.com/Seeridia/seer-authority-oss) · [Releases](https://github.com/Seeridia/seer-sdk/releases)

**Public preview 0.2.0** supports redirect, popup and embedded sign-in through a central OpenID Connect provider. Your backend owns the site session and enforces access to each resource. Keep client secrets and provider tokens there. Only the identity provider collects credentials.

New in 0.2.0 · [Same-page sign-in](#same-page-sign-in), frontend generation in the [CLI](packages/cli) and [eight visual pairs](packages/browser#visuals).

[Choose a stack](https://authority-docs.seeridia.top/en/quickstarts/?version=0.2.0) · [Sign-in components](https://authority-docs.seeridia.top/en/components/?version=0.2.0) · [Session API](https://authority-docs.seeridia.top/en/reference/?version=0.2.0) · [Troubleshooting](https://authority-docs.seeridia.top/en/troubleshooting/)

## Start with a running example

For two disposable applications and a local issuer, follow the [Blog + Notes demo](https://authority-docs.seeridia.top/en/start/). For an existing app, follow the [React + Express guide](https://authority-docs.seeridia.top/en/quickstarts/?pair=react-express&version=0.2.0) or choose another pair. The guide lists which checks ran for that combination.

Register separate development and production clients. Match the exact HTTPS callback, e.g. `https://blog.example.com/auth/callback`. Request `openid` and, only if needed, `profile` or `email`. Set `SEER_ISSUER` (including its path), `SEER_APP_URL` (site origin), `SEER_CLIENT_ID` and `SEER_CLIENT_SECRET` on the server. Keep the secret in server-side secret storage.

```sh
npm install @seeridia/authority-server@0.2.0 express@5 pg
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

Use the [CLI](packages/cli#frontend-examples) with the matching browser, backend and identity provider. Choose HTML, React, Vue or Svelte with `--frontend`, select the backend with `--framework` and opt in with `--embedded`. Run the CLI's `doctor --offline --embedded` to check the server environment.

The sign-in control opens an isolated frame so the article and draft stay mounted. Leave method selection to the provider. If GitHub is unavailable in the frame, offer [help with the existing account](https://authority-docs.seeridia.top/en/identity/#availability).

Register the exact parent origin and callback. Configure the provider's dedicated HTTPS origin via `SEER_FRAME_ORIGIN` on the server. See the [server checklist](packages/server#embedded-sign-in). Accept success only after the site returns `authenticated` from `/auth/session`.

Test allow, deny, cancel, account switching, logout and revocation separately in each environment. Check protected routes before and after each change. Blocking new sign-ins alone does not confirm termination of existing sessions.

## Pick your integration

| Surface                             | Package                                                                   | Example                                                                |
| ----------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Native JS, custom element, headless | [@seeridia/authority](packages/browser)                                   | [Blog](examples/blog)                                                  |
| React, Vue, Svelte                  | [React](packages/react) · [Vue](packages/vue) · [Svelte](packages/svelte) | [UI samples](examples)                                                 |
| Node, Fetch, Express, Fastify, Hono | [@seeridia/authority-server](packages/server)                             | [Backends](packages/server/examples)                                   |
| Next.js App Router, Nuxt and Nitro  | [Next](packages/next) · [Nuxt](packages/nuxt)                             | [Next](examples/next) · [Nuxt](examples/nuxt)                          |
| Enhanced server admission           | [@seeridia/authority-admission](packages/admission)                       | [mTLS contract test](tests/admission.test.mjs)                         |
| Python 3.11+, Starlette and FastAPI | [seer-authority](python)                                                  | [FastAPI](examples/fastapi)                                            |
| Setup and diagnostics               | [@seeridia/create-authority](packages/cli)                                | [SDK guide](https://authority-docs.seeridia.top/en/sdk/?version=0.2.0) |

All nine packages are on npm. Pin `0.2.0` or use the preview tag `next`. You can also [install verified tarballs](docs/release.md). For Python use `pip install 'seer-authority[fastapi]==0.2.0'` or the release wheel. The official public preview uses [host protocol v1](contracts/host.md), [architecture decisions](docs/decisions.md) and [these support boundaries](CHANGELOG.md). No certification is claimed.

## Verify from source

Use Node 24, npm 11, OpenSSL, redis-server, Python 3.11+ and a non-root account. The PostgreSQL tests start their own temporary cluster. No cloud credentials needed.

```sh
npm ci --ignore-scripts
npx --no-install playwright install chromium
npm run verify
python -m pip install './python[fastapi]' pytest pytest-asyncio uvicorn
python -m pytest -c python/pyproject.toml python/tests examples/fastapi
PYTHON=python node --test tests/interop/vue-fastapi.test.mjs
```

[Contribute](CONTRIBUTING.md) · [Security](SECURITY.md) · [Apache-2.0](LICENSE)
