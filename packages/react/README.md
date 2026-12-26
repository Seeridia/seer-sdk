# @seeridia/authority-react

Use React 18+ with a SEER-compatible same-origin backend. Add the optional stylesheet from @seeridia/authority/style.css or customize the classes in your app.

```tsx
import {SignInButton,UserMenu,useSession} from '@seeridia/authority-react'
function Account(){
  const session = useSession()
  if (session.status === 'loading') return <span>Loading…</span>
  return session.user ? <UserMenu/> : <SignInButton mode="popup"/>
}
```

Use AuthProvider for an initialSession, custom basePath or a caller-owned client. For SSR, pass only the public session snapshot. Protect business routes on the server. 中文 · 组件默认读取同源 /auth/session，可使用 locale="zh-CN"。
