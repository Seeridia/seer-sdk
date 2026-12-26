# @seeridia/create-authority

Node.js 24+ · [SDK setup](https://authority-docs.seeridia.top/en/sdk/?version=0.2.0) · [Choose a stack](https://authority-docs.seeridia.top/en/quickstarts/?version=0.2.0) · [排查问题](https://authority-docs.seeridia.top/troubleshooting/)

## Public preview 0.2.0

Run in the application directory. Review the preview before repeating `init` with `--write`.

```sh
npm install -D --save-exact @seeridia/create-authority@0.2.0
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
| `fastapi`     | `authority.example.env` only                           | Follow the [FastAPI guide](https://authority-docs.seeridia.top/en/quickstarts/?pair=vue-fastapi&version=0.2.0) to configure storage and mount the routes. |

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

For same-page sign-in, use matching SDK versions and a frame-enabled provider. Register the exact parent origin and callback. Set `SEER_FRAME_ORIGIN` on the server to the dedicated HTTPS origin supplied by the provider. Leave out paths, trailing slashes, credentials, wildcards, queries and fragments. Its hostname must differ from both the app and the issuer.

## Diagnostics

`doctor --offline` checks local settings. The CLI also checks `SEER_FRAME_ORIGIN` whenever present. Add `--embedded` to require it. A failed check prints the field name and exits with status 1. Without `--offline`, the CLI also checks public discovery metadata and the anonymous `/auth/session` response. It does not contact the frame service or test an account.

Confirm registration in the identity center. Use a test account to verify sign-in, denial, cancellation, logout and access revocation. After sign-in, check [the site session](https://authority-docs.seeridia.top/en/reference/) and request a protected resource.

中文 · 公开版 `init` 默认只预览后端文件，`--write` 才会写入。使用 `--frontend` 生成登录组件，添加 `--embedded` 启用同页登录。服务端配置好独立的 HTTPS 来源后，使用 CLI 的 `doctor --offline --embedded` 检查。登记结果、浏览器支持和真实登录需分别验证。
