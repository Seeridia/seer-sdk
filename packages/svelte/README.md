# @seeridia/authority-svelte

Public preview 0.4.1 · [Svelte + Fastify](https://authority-docs.seeridia.top/en/quickstarts/?pair=svelte-fastify&version=0.4.1) · [Session API](https://authority-docs.seeridia.top/en/reference/) · [登录按钮](https://authority-docs.seeridia.top/components/?frontend=svelte&version=0.4.1)

Use Svelte 5, matching versions of `@seeridia/authority` and `@seeridia/authority-svelte`, and a compatible same-origin backend. Use the default browser client or supply the same client to the readable store and components.

```svelte
<script>
  import { useSession, SignInButton, UserMenu } from '@seeridia/authority-svelte'
  import '@seeridia/authority/style.css'
  import '@seeridia/authority/brand/button.css'
  const session = useSession()
</script>

{#if $session.user}
  <UserMenu />
{:else}
  <SignInButton mode="popup" />
{/if}
```

The `embedded` button mode requires matching SDK versions and server-side `SEER_FRAME_ORIGIN`. Keep drafts outside the conditional block and resume only when `$session.status` is `authenticated`. Enforce permissions on the backend.

中文 · 默认使用同源 `/auth`。支持整页、弹窗和同页登录。用户菜单退出仅结束本应用会话。
