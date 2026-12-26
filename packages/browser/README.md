# @seeridia/authority

Same-origin session client. Use a SEER SDK server or an existing backend implementing [the host contract](https://github.com/Seeridia/seer-sdk/blob/main/contracts/host.md). Never place OAuth credentials in the frontend.

```js
import { mountSignIn, defineSignIn } from '@seeridia/authority'
import '@seeridia/authority/style.css'
const widget = mountSignIn(document.getElementById('account'), {mode:'popup',locale:'zh-CN'})
// On unmount: widget.dispose()
defineSignIn() // <seer-sign-in mode="popup"></seer-sign-in>
```

For a custom UI, import `createAuth`. Use `client.subscribe(render)`, `client.getSession()`, `client.signIn({returnTo:'/drafts'})`, `client.cancel()`, `client.signOut()` and `client.dispose()`. Inspect `getSnapshot()` for status, phase and optional public review reference. Default flow is a full-page redirect. The popup falls back to a full page unless `fallback:false` is set. Only a verified host session sets the authenticated state. Server routes still enforce authorization.

中文 · 同源后端默认挂载于 `/auth`。使用 `locale: 'zh-CN'` 显示中文。可用 `--seer-accent`、`--seer-radius`、`--seer-accent-text` 自定义样式。登录回调必须由后端校验。
