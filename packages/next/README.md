# @seeridia/authority-next

Public preview 0.4.0 · [React + Next.js](https://authority-docs.seeridia.top/en/quickstarts/?pair=react-next&version=0.4.0) · [App Router example](https://github.com/Seeridia/seer-sdk/tree/main/examples/next) · [会话 API](https://authority-docs.seeridia.top/reference/)

Use the App Router on Node.js 24+. Create one server instance in `lib/auth.ts` with `createAuth(() => ({ store }))` from `@seeridia/authority-next/server`. Configure `SEER_ISSUER`, `SEER_CLIENT_ID`, `SEER_CLIENT_SECRET`, `SEER_APP_URL` and a persistent store. Call `setup()` on PostgreSQL storage during provisioning.

In `app/auth/[...seer]/route.ts`, export `const { GET, POST } = auth.handlers` and set `runtime` to `nodejs`. In a server component, await `auth.getSession()`. Use `auth.guard(request, policy)` inside protected route handlers. Never cache a personalized response or pass internal session fields to a client component.

In a client component, import `SignInButton`, `UserMenu` and `useSession` from `@seeridia/authority-next/client`. Load `@seeridia/authority/style.css` before `@seeridia/authority/brand/button.css`. Public modes are redirect and popup.

The React button also supports `embedded` with a matching server SDK. Set `SEER_FRAME_ORIGIN` on the server, outside `NEXT_PUBLIC_*`. Confirm the site session and refresh personalized server data after sign-in.

中文 · 仅服务端导入 `/server`。客户端从 `/client` 引入登录组件。默认回调 `/auth/callback`，受保护资源仍需在服务端鉴权。
