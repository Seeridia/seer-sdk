# @seeridia/authority-vue

Vue 3. Install SeerAuth with app.use(SeerAuth, {basePath:'/auth'}) or use default routes. The useSession composable returns a readonly ref. Custom clients may be passed via the plugin.

```vue
<script setup>
import {useSession,UserMenu,SignInButton} from '@seeridia/authority-vue'
const session=useSession()
</script>
<template><UserMenu v-if="session.user"/><SignInButton v-else mode="popup"/></template>
```

中文 · 依赖本站后端，前端状态不能代替权限检查。
