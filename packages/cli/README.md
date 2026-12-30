# @seeridia/create-authority

Node.js 24+ · [SDK setup](https://authority-docs.seeridia.top/en/sdk/?version=0.5.0) · [Choose a stack](https://authority-docs.seeridia.top/en/quickstarts/?version=0.5.0) · [排查问题](https://authority-docs.seeridia.top/troubleshooting/)

## Public preview 0.5.0

Run in the application directory. Review the preview before repeating `init` with `--write`.

```sh
npm install -D --save-exact @seeridia/create-authority@0.5.0
npx create-authority init --framework express
npx create-authority doctor --offline
```

Without `--framework`, the CLI checks dependencies for Next.js, Nuxt or Express, then looks for `pyproject.toml` and falls back to Node.js. It prints setup instructions without installing packages, registering a client or editing existing files. It checks all target files and refuses symlink directories below the project root before writing.

| `--framework` | Server files                                           | Finish in the application                                                                                                                                 |
| ------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node`        | `authority.mjs`                                        | Route the original auth requests to `handleAuth`.                                                                                                         |
| `express`     | `authority.mjs`                                        | Mount `app.use(auth.basePath, auth.router())` before body parsers.                                                                                        |
| `next`        | `app/auth/[...seer]/route.js` under the root or `src/` | Use the App Router with Node.js runtime.                                                                                                                  |
| `nuxt`        | `server/routes/auth/[...seer].js`                      | Use Nitro and keep secrets in server configuration.                                                                                                       |
| `fastapi`     | `authority.example.env` only                           | Follow the [FastAPI guide](https://authority-docs.seeridia.top/en/quickstarts/?pair=vue-fastapi&version=0.5.0) to configure storage and mount the routes. |

JavaScript backends also receive `.env.seer.example`. Register the exact `<SEER_APP_URL>/auth/callback`. Supply `SEER_APP_URL`, `SEER_ISSUER`, `SEER_CLIENT_ID` and `SEER_CLIENT_SECRET` through the server environment. The CLI reads exported variables, never the example file. Use separate clients per environment and persistent storage in production.

For a local demo, run `create-authority demo --dir path-to-trusted-authority-checkout` after installing that project's dependencies. This executes the checkout's own demo script.

## Frontend examples

Preview a React component and an Express adapter with `npx create-authority init --framework express --frontend react`. Omit both frontend and mode options to generate backend files only.

| `--frontend` | Example         | Integration                                                                 |
| ------------ | --------------- | --------------------------------------------------------------------------- |
| `html`       | `sign-in.html`  | Use a bundler that resolves npm modules and CSS in a module script.         |
| `react`      | `SignIn.jsx`    | Render `<SignIn />`. With Next.js it imports the client entry point.        |
| `vue`        | `SignIn.vue`    | Import the component into a page. With Nuxt it uses the client entry point. |
| `svelte`     | `SignIn.svelte` | Import the component in a Svelte 5 page.                                    |

Choose `--mode redirect` (default), `--mode popup` or `--mode embedded` (also `--embedded`). Selecting only a mode picks React for Next.js, Vue for Nuxt and HTML elsewhere. All examples use the browser styles and the same-origin `/auth` routes. The CLI generates starting files for an existing app. Check the guide for the test coverage of a particular pair.

For same-page sign-in, use matching SDK versions and a frame-enabled provider. Register the exact parent origin and callback. Set `SEER_FRAME_ORIGIN` on the app server to one dedicated HTTPS origin. Private apps require the private frame and its WebAuthn related origin. Leave out paths, trailing slashes, credentials, wildcards, queries and fragments. Its hostname must differ from both the app and the issuer.

## Diagnostics

`doctor --offline` checks local settings. The CLI also checks `SEER_FRAME_ORIGIN` whenever present. Add `--embedded` to require it. A failed check prints the field name and exits with status 1. Without `--offline`, the CLI also checks public discovery metadata and the anonymous `/auth/session` response. It does not contact the frame service or test an account.

Confirm registration in the identity center. Use a test account to verify sign-in, denial, cancellation, logout and access revocation. After sign-in, check [the site session](https://authority-docs.seeridia.top/en/reference/) and request a protected resource.

中文 · 公开版 `init` 默认只预览后端文件，`--write` 才会写入。使用 `--frontend` 生成登录组件，添加 `--embedded` 启用同页登录。应用后端只配置一个 `SEER_FRAME_ORIGIN`，私网应用使用私网登录框。配置好后，使用 CLI 的 `doctor --offline --embedded` 检查。登记结果、浏览器支持和真实登录需分别验证。

## Private management

**Management API compatibility.** The new management clients target SEER Authority v0.2.0 or later. If you use the legacy hosted management API, keep your existing SDK, CLI and MCP versions pinned until the server is upgraded. This change does not affect browser or backend sign-in calls.

Set `SEER_URL` to the private service origin and inject `SEER_TOKEN` from your local secret store. Use a dedicated token with limited grants. Run `create-authority management --help` to list all 35 commands. The command name is the kebab-case form of the [API operation ID](https://authority-docs.seeridia.top/en/management/api/).

```sh
npx create-authority management get-identity
npx create-authority management get-permissions
npx create-authority management list-apps --limit 10
npx create-authority management get-app --id blog
npx create-authority management update-app --id blog --version 3 --enabled false --preview
npx create-authority management get-policies
printf '%s' '{"id":"blog","origins":["https://blog.example"],"version":9,"testVersion":2}' | npx create-authority management update-app-origins --input - --preview
npx create-authority management rotate-app-secret --id blog --version 3 --preview
npx create-authority management list-app-sessions --id blog --limit 10
npx create-authority management revoke-app-session --id blog --session-id SESSION_REF --version 12 --preview
npx create-authority management explain-access --client-id blog --user-id u1 --network private --proof verified
printf '%s' '{"key":"staff","name":"Staff"}' | npx create-authority management create-group --input -
npx create-authority management publish-policies --input - --preview < reviewed-policy.json
npx create-authority management get-operation --id OPERATION_ID
```

Use JSON from stdin for arrays, objects or private filters. Use camelCase keys in JSON. Omit `preview` from stdin. Writes default to preview and require `--apply` to request execution. The CLI supplies a fresh idempotency key unless you pass `--idempotency-key`. A pending operation requires console confirmation. Do not retry an uncertain write with a new key. Use the operation ID to check the result.

For origins, use both versions from `get-policies`. Rotation uses the app version, needs `apps:rotate` and always requires owner confirmation. Delivery is separate and no secret is printed. App session revocation uses the session reference and version from `list-app-sessions`.

## MCP setup

Use `npx -y @seeridia/authority-mcp@0.5.0`. Both the origin and token in the template are placeholders. Set `SEER_URL` to your own private HTTPS origin. CLI and stdio MCP writes default to preview.

For private mTLS, configure `SEER_CLIENT_CERT_FILE` and `SEER_CLIENT_KEY_FILE` together in the local environment. Use `SEER_CA_FILE` for a custom server CA bundle. These variables hold local PEM file paths and require HTTPS. Keep paths and contents out of arguments and logs. Ordinary HTTPS with default trust needs none of these variables.

`npx create-authority mcp install` prints installation instructions. `npx create-authority mcp config` emits a [local stdio template](https://github.com/Seeridia/seer-sdk/tree/main/packages/mcp) with a placeholder. Both commands leave existing files untouched. Merge only the `seer-authority` entry and use the client's local secret support. Never pass a token as an argument.

中文 · 管理命令通过环境变量读取私网来源与令牌，写入默认预览。复杂参数使用 `--input -` 从标准输入读取 JSON，确认后才用 `--apply`。用 `mcp config` 输出占位模板，只合并同名服务，其他服务保持原样。

用 `npx -y @seeridia/authority-mcp@0.5.0`。自托管私网入口默认使用双向 TLS，成对配置 `SEER_CLIENT_CERT_FILE`、`SEER_CLIENT_KEY_FILE`，使用私有服务端 CA 时另设 `SEER_CA_FILE`。三项均为本机 PEM 文件路径，只能用于 HTTPS，不要写入命令参数或日志。
