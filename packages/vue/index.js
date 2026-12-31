import { h, inject, shallowRef, readonly, onMounted, onUnmounted } from 'vue'
import { createAuth, getDefaultAuth, loginLabel } from '@seeridia/authority'
const key = Symbol('seer.auth')
export const SeerAuth = {
  install(app, options = {}) {
    const client = options.client ?? createAuth(options)
    app.provide(key, client)
    if (!options.client) app.onUnmount?.(() => client.dispose())
  },
}
export function useAuth() {
  return inject(key, getDefaultAuth, true)
}
export function useSession() {
  const auth = useAuth()
  const state = shallowRef(auth.getSnapshot())
  let stop
  onMounted(() => {
    stop = auth.subscribe((value) => {
      state.value = value
    })
    state.value = auth.getSnapshot()
    if (state.value.status === 'loading') void auth.getSession()
  })
  onUnmounted(() => stop?.())
  return readonly(state)
}
const props = {
  mode: { type: String, default: 'redirect' },
  container: Object,
  layout: String,
  theme: String,
  locale: String,
  method: String,
  returnTo: String,
  fallback: { type: Boolean, default: undefined },
}
export const SignInButton = {
  name: 'SignInButton',
  props,
  setup(p, { slots }) {
    const auth = useAuth(),
      s = useSession()
    onUnmounted(() => {
      if (p.mode === 'embedded' && auth.getSnapshot().phase === 'waiting') void auth.cancel()
    })
    const submit = (e) => {
      e.preventDefault()
      if (s.value.phase === 'waiting') return void auth.cancel()
      if (s.value.phase === 'unconfirmed') return void auth.getSession()
      auth.signIn({ ...p, mode: s.value.phase === 'blocked' && p.mode !== 'embedded' ? 'redirect' : p.mode })
    }
    return () =>
      h(
        'form',
        { class: 'seer-inline', 'data-seer-layout': p.layout, 'data-seer-theme': p.theme, action: auth.basePath + '/login', method: 'post', onSubmit: submit },
        [
          p.returnTo && h('input', { type: 'hidden', name: 'returnTo', value: p.returnTo }),
          p.method && h('input', { type: 'hidden', name: 'method', value: p.method }),
          h(
            'button',
            {
              type: 'submit',
              class: 'seer-button',
              'data-seer-plain': ['waiting', 'unconfirmed'].includes(s.value.phase) ? '' : undefined,
              disabled: ['checking', 'cancelling', 'redirecting', 'signing-out'].includes(s.value.phase),
            },
            s.value.phase === 'waiting'
              ? p.locale?.startsWith('zh')
                ? '取消登录'
                : 'Cancel sign-in'
              : (slots.default?.() ??
                  loginLabel(
                    ['blocked', 'unconfirmed'].includes(s.value.phase) ? s.value : { phase: 'idle' },
                    p.locale,
                    p.mode,
                  )),
          ),
          h(
            'span',
            { role: 'status' },
            s.value.phase === 'idle'
              ? ''
              : [loginLabel(s.value, p.locale, p.mode), s.value.reference].filter(Boolean).join(' · '),
          ),
        ],
      )
  },
}
export const SignInCard = {
  name: 'SignInCard',
  props,
  setup(p, { slots }) {
    return () =>
      h('section', { class: 'seer-card', 'data-seer-layout': p.layout, 'data-seer-theme': p.theme }, [slots.header?.(), h(SignInButton, p, slots), slots.footer?.()])
  },
}
export const UserMenu = {
  name: 'UserMenu',
  props: { locale: String },
  setup(p, { slots }) {
    const auth = useAuth(),
      s = useSession()
    return () =>
      s.value.user
        ? h('div', { class: 'seer-inline' }, [
            slots.default?.({ user: s.value.user }) ?? s.value.user.displayName,
            h(
              'button',
              { type: 'button', class: 'seer-button seer-secondary', onClick: () => auth.signOut() },
              p.locale?.startsWith('zh') ? '退出此应用' : 'Sign out of this app',
            ),
          ])
        : null
  },
}
export { createAuth }
