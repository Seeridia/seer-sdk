# @seeridia/authority-react

Public preview 0.3.0 · [React + Express](https://authority-docs.seeridia.top/en/quickstarts/?pair=react-express&version=0.3.0) · [React + FastAPI](https://authority-docs.seeridia.top/en/quickstarts/?pair=react-fastapi&version=0.3.0) · [登录按钮](https://authority-docs.seeridia.top/components/?frontend=react&version=0.3.0)

Use React 18 or 19 with a SEER-compatible same-origin backend. Install matching versions of `@seeridia/authority` and `@seeridia/authority-react`. Load the optional brand stylesheet after the base styles.

```tsx
import { SignInButton, UserMenu, useSession } from '@seeridia/authority-react'
import '@seeridia/authority/style.css'
import '@seeridia/authority/brand/button.css'

export default function Account() {
  const session = useSession()
  if (session.status === 'loading') return <span>Loading…</span>
  return session.user ? <UserMenu /> : <SignInButton mode="popup" />
}
```

Use `AuthProvider` for an `initialSession`, custom `basePath` or a caller-owned client. For SSR, pass only the public session snapshot. Protect business routes on the server. The default mode is redirect.

The React adapter accepts the `embedded` mode on `SignInButton`. Use matching SDK versions and configure `SEER_FRAME_ORIGIN` on the backend. Keep the draft outside the conditional account controls. Wait for `useSession()` to report an authenticated site session.

中文 · 组件默认读取同源 `/auth/session`，可使用 `locale="zh-CN"`。可选择同页、整页或弹窗登录。
