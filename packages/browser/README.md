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

## SEER sign-in button · 登录按钮

The brand assets are optional. For SDK controls, load the base layout first, then the button stylesheet once in your app’s global CSS entry point.

```js
import '@seeridia/authority/style.css'
import '@seeridia/authority/brand/button.css'
```

The second import styles the existing `.seer-button` in `mountSignIn`, `<seer-sign-in>`, React / Next.js, Vue / Nuxt and Svelte. Keep the default class when customizing React’s `className`. Secondary actions and buttons with `data-seer-plain` keep their base style. No import is needed for the original appearance.

Set `data-seer-theme="white"` or `"dark"` on the button or its wrapper. Blue (`#1e53b0`) is the default. The standard minimum height is 46 px with a 22 px mark. Use `data-seer-size="compact"` for 36 px / 18 px. Labels can wrap. Use a visible, localized label and native `disabled` to prevent activation. The CSS mask is decorative and follows `currentColor`.

```jsx
<div data-seer-theme="dark" data-seer-size="compact">
  <SignInButton mode="popup" />
</div>
```

Plain HTML works without JavaScript. Serve `button.css` and `seer.svg` side by side on the same origin. Adjust the form action for your host’s configured base path.

```html
<link rel="stylesheet" href="/brand/button.css">
<form method="post" action="/auth/login">
  <button type="submit" class="seer-button" data-seer-theme="white">Sign in with SEER</button>
</form>
```

| Package export | Use |
| --- | --- |
| `@seeridia/authority/brand/seer.svg` | Original SEER artwork. [Figma button variants and design references](https://www.figma.com/design/n5cp8lPYDvexyu7kGwML3D/SEER-Authority?node-id=156-2194) require file access. |
| `@seeridia/authority/brand/button.css` | Optional CSS. Let your bundler resolve the relative SVG or copy both files unchanged. |
| `@seeridia/authority/brand/tokens.json` | Import into a DTCG-compatible design token tool. Colors use sRGB and sizes use px or rem. |
| `@seeridia/authority/brand/preview.html` | Preview the themes, copy a form and download the assets. No sign-in requests. |

Serve the directory over HTTP so the browser can load the SVG mask. From an installed app, run `python3 -m http.server 8000 --bind 127.0.0.1 --directory node_modules/@seeridia/authority/brand` and open [the local preview](http://127.0.0.1:8000/preview.html). From the SDK repository, use `--directory packages/browser/brand`.

中文 · 在基础样式之后全局引入 `@seeridia/authority/brand/button.css` 即可启用。将主题和尺寸属性放在组件外层，Nuxt 自动导入时使用 `<SeerSignInButton />`。普通 HTML 只需同目录提供 CSS 和原始 SVG，按示例提交到本站后端。请保留可见文字，用 `disabled` 禁用按钮。通过上面的本地 HTTP 地址预览、复制示例或下载设计资源，直接双击文件可能无法加载遮罩。
