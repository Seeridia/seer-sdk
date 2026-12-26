import { defineNuxtModule, addComponent, addImports } from '@nuxt/kit'
export default defineNuxtModule({
  meta: { name: '@seeridia/authority-nuxt', configKey: 'seerAuthority', compatibility: { nuxt: '>=4.0.0' } },
  setup() {
    const from = '@seeridia/authority-nuxt/client'
    for (const name of ['SignInButton', 'SignInCard', 'UserMenu'])
      addComponent({ name: 'Seer' + name, export: name, filePath: from })
    for (const name of ['useAuth', 'useSession'])
      addImports({ name, as: name === 'useAuth' ? 'useSeerAuth' : 'useSeerSession', from })
  },
})
