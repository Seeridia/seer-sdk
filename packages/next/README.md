# @seeridia/authority-next

App Router on Node.js 24. Create a single server instance in lib/auth.ts with createAuth(() => ({store})) from @seeridia/authority-next/server. Configure SEER_ISSUER, SEER_CLIENT_ID, SEER_CLIENT_SECRET, SEER_APP_URL and a persistent store. Call setup() on PostgreSQL storage during provisioning.

In app/auth/[...seer]/route.ts export const {GET,POST} = auth.handlers. In a server component await auth.getSession(). Use SignInButton and UserMenu from @seeridia/authority-next/client. Use auth.guard(request, policy) inside route handlers. Never cache a personalized response or pass internal session fields to a client component. See the [example](https://github.com/Seeridia/seer-sdk/tree/main/examples/next).

中文 · 仅服务端导入 /server。客户端从 /client 引入登录组件。默认回调 /auth/callback，受保护资源仍需在服务端鉴权。
