# @seeridia/authority-vue

Public preview 0.4.1 · [Vue + FastAPI](https://authority-docs.seeridia.top/en/quickstarts/?pair=vue-fastapi&version=0.4.1) · [Vue + Express](https://authority-docs.seeridia.top/en/quickstarts/?pair=vue-express&version=0.4.1) · [登录按钮](https://authority-docs.seeridia.top/components/?frontend=vue&version=0.4.1)

Use Vue 3.4+ with matching versions of `@seeridia/authority` and `@seeridia/authority-vue`. Register `SeerAuth` once for a shared client or custom route prefix. The default client uses the same-origin `/auth` routes.

```js
import { createApp } from 'vue'
import { SeerAuth } from '@seeridia/authority-vue'
import '@seeridia/authority/style.css'
import '@seeridia/authority/brand/button.css'
import App from './App.vue'

createApp(App).use(SeerAuth, { basePath: '/auth' }).mount('#app')
```

In `App.vue`, `useSession()` returns a readonly ref. The template unwraps it automatically.

```vue
<script setup>
import { useSession, UserMenu, SignInButton } from '@seeridia/authority-vue'
const session = useSession()
</script>

<template>
  <UserMenu v-if="session.user" />
  <SignInButton v-else mode="popup" />
</template>
```

The `embedded` button mode requires matching SDK versions, a registered parent origin and server-side `SEER_FRAME_ORIGIN`. Keep the editor mounted and wait for `session.value.status` to become `authenticated` before resuming.

中文 · 默认整页登录，可选择弹窗或同页登录。确认本站会话后再恢复操作，业务权限由服务端检查。
