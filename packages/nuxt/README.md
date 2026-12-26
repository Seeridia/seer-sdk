# @seeridia/authority-nuxt

Add @seeridia/authority-nuxt to modules for SeerSignInButton, SeerSignInCard, SeerUserMenu, useSeerSession and useSeerAuth. On the server create one auth instance using createAuth(() => ({store})) from @seeridia/authority-nuxt/server. Export auth.handler as the default in server/routes/auth/[...seer].ts. Keep all secrets server-only. Pass a verified event to auth.guard(event) and enforce local authorization in every API. Use a production store outside development.

中文 · 模块注册组件与组合函数。Nitro 路由通过服务端实例显式挂载。不要将客户端密钥放入 runtimeConfig.public。
