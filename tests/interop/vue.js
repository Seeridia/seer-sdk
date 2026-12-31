import { createApp, h } from 'vue'
import { SeerAuth, SignInButton, UserMenu, useSession } from '@seeridia/authority-vue'

const mode = new URLSearchParams(location.search).get('mode')

createApp({
  setup() {
    const session = useSession()
    return () => {
      if (session.value.status === 'loading') return null
      if (session.value.user) return h(UserMenu)
      return h(SignInButton, {
        method: mode === 'embedded' ? undefined : 'github',
        mode,
        fallback: false,
        returnTo: '/vue?mode=redirect#profile',
      })
    }
  },
})
  .use(SeerAuth)
  .mount('#app')
