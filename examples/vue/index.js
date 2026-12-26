import { createApp, h } from 'vue'
import { SeerAuth, SignInButton, useSession, UserMenu } from '@seeridia/authority-vue'
const Blog = {
  setup() {
    const session = useSession()
    return () =>
      h('main', [
        h('h1', 'Blog'),
        h('textarea', { 'aria-label': 'Draft', placeholder: 'Write a reply…' }),
        session.value.user ? h(UserMenu) : h(SignInButton, { mode: 'popup' }),
      ])
  },
}
createApp(Blog).use(SeerAuth).mount('#app')
