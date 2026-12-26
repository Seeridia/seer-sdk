# @seeridia/authority-svelte

Svelte 5 with a compatible same-origin host backend. Use the default browser client or supply the same client to the readable store and components.

```svelte
<script>
  import { useSession, SignInButton, UserMenu } from '@seeridia/authority-svelte'
  const session = useSession()
</script>
{#if $session.user}<UserMenu/>{:else}<SignInButton mode="popup"/>{/if}
```

中文 · 默认使用同源 /auth。用户菜单退出仅结束本应用会话。
