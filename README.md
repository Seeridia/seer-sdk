# SEER SDKs

[中文](README.zh-CN.md) · [Documentation](https://seeridia.github.io/seer-authority-oss/en/) · [Identity provider](https://github.com/Seeridia/seer-authority-oss) · [Releases](https://github.com/Seeridia/seer-sdk/releases)

**0.1 public preview.** Sign in through a central OpenID Connect provider. Keep your session, roles and resource authorization in your own application. Browser components talk only to your own backend. A popup or full-page redirect opens the identity provider. No client secret, provider token or password passes through a widget.

## Start with a running example

For two disposable applications and a local issuer, follow the [Blog + Notes demo](https://github.com/Seeridia/seer-authority-oss#local-demo). No production account needed. To integrate an existing app, register its exact HTTPS callback, e.g. `https://blog.example.com/auth/callback`. Request openid and, only if needed, profile or email. Set SEER_ISSUER (including /api/auth), SEER_APP_URL (site origin), SEER_CLIENT_ID and SEER_CLIENT_SECRET on the server. Never expose these via public runtime configuration.

```sh
npm install @seeridia/authority-server@0.1.0 express@5 pg
```

```js
import express from 'express'
import {Pool} from 'pg'
import {createAuth, createPostgresStore} from '@seeridia/authority-server/express'

const app = express()
const store = createPostgresStore(new Pool({connectionString: process.env.DATABASE_URL}))
await store.setup() // Provision the site session table before serving traffic.
const auth = createAuth({ store, scopes: ['profile'] })
app.use('/auth', auth.router()) // mount before body parsers
app.get('/api/me', auth.requireSession(), (req,res) => {
  res.set('Cache-Control','private, no-store').json(req.auth.user)
})
app.listen(4100, '127.0.0.1')
```

Serve your page and backend through one HTTPS origin. Preserve Origin, Host, path and separate Set-Cookie headers. Disable request query logging. A plain form works without client JavaScript.

```html
<form method="post" action="/auth/login"><button>Sign in with SEER</button></form>
```

Keep application checks on every protected resource. Identify accounts by issuer and subject. An email address can be absent or change. Never infer administrative permissions from login. `resolveUser` can record an identity and return a review reference without granting a session. For the optional mTLS admission adapter, outages deny access. No automatic fallback.

## Pick your integration

| Surface | Package | Example |
| --- | --- | --- |
| Native JS, custom element, headless | [@seeridia/authority](packages/browser) | [Blog](examples/blog) |
| React, Vue, Svelte | [React](packages/react) · [Vue](packages/vue) · [Svelte](packages/svelte) | [UI samples](examples) |
| Node, Fetch, Express, Fastify, Hono | [@seeridia/authority-server](packages/server) | [Backends](packages/server/examples) |
| Next.js App Router, Nuxt and Nitro | [Next](packages/next) · [Nuxt](packages/nuxt) | [Next](examples/next) · [Nuxt](examples/nuxt) |
| Enhanced server admission | [@seeridia/authority-admission](packages/admission) | [mTLS contract test](tests/admission.test.mjs) |
| Python 3.11+, Starlette and FastAPI | [seer-authority](python) | [FastAPI](examples/fastapi) |
| Setup and diagnostics | [@seeridia/create-authority](packages/cli) | [Installation](docs/release.md) |

Registry publishing is separate from GitHub archives. [Install verified tarballs](docs/release.md) if a registry package is pending. For Python use `pip install 'seer-authority[fastapi]==0.1.0'` or the release wheel. The official public preview uses [host protocol v1](contracts/host.md), [architecture decisions](docs/decisions.md) and [these support boundaries](CHANGELOG.md). No certification is claimed.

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
