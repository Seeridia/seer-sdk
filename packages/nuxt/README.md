# @seeridia/authority-nuxt

Public preview 0.4.1 · [Vue + Nuxt](https://authority-docs.seeridia.top/en/quickstarts/?pair=vue-nuxt&version=0.4.1) · [Nuxt example](https://github.com/Seeridia/seer-sdk/tree/main/examples/nuxt) · [会话 API](https://authority-docs.seeridia.top/reference/)

In Nuxt 4, add `@seeridia/authority-nuxt` to `modules` for `SeerSignInButton`, `SeerSignInCard`, `SeerUserMenu`, `useSeerSession` and `useSeerAuth`. You can also import the Vue components directly from `@seeridia/authority-nuxt/client`. Load `@seeridia/authority/style.css` before `@seeridia/authority/brand/button.css`.

On the server create one auth instance using `createAuth(() => ({ store }))` from `@seeridia/authority-nuxt/server`. Export `auth.handler` as the default in `server/routes/auth/[...seer].ts`. Set `SEER_ISSUER`, `SEER_CLIENT_ID`, `SEER_CLIENT_SECRET` and `SEER_APP_URL` on the server. Use persistent storage in production. Call `auth.guard(event)` and enforce resource permissions on each protected API.

The Vue button supports `embedded` with a matching server SDK. Configure `SEER_FRAME_ORIGIN` on the server. Keep the editor mounted and verify the site session before restoring the pending action.

中文 · 模块注册组件与组合函数。Nitro 路由通过服务端实例显式挂载。不要将服务端配置放入 `runtimeConfig.public`。
