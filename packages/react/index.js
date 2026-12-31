'use client'
import {
  createContext,
  createElement as h,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react'
import { createAuth, getDefaultAuth, loginLabel } from '@seeridia/authority'
const Context = createContext(null)
const retained = new WeakMap()
export function AuthProvider({ client, initialSession, basePath, children }) {
  const instance = useMemo(
    () => client ?? createAuth({ initialSession, basePath }),
    [client, basePath, initialSession],
  )
  useEffect(() => {
    if (client) return
    const lease = Symbol()
    retained.set(instance, lease)
    return () =>
      queueMicrotask(() => {
        if (retained.get(instance) === lease) instance.dispose()
      })
  }, [instance, client])
  return h(Context.Provider, { value: instance }, children)
}
export function useAuth() {
  const provided = useContext(Context)
  return useMemo(() => provided ?? getDefaultAuth(), [provided])
}
export function useSession() {
  const auth = useAuth()
  const state = useSyncExternalStore(auth.subscribe, auth.getSnapshot, auth.getServerSnapshot)
  useEffect(() => {
    if (auth.getSnapshot().status === 'loading') void auth.getSession()
    const refresh = () => {
      if (document.visibilityState === 'visible' && auth.getSnapshot().phase === 'idle')
        void auth.getSession()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [auth])
  return state
}
export function SignInButton({
  mode = 'redirect',
  container,
  method,
  returnTo,
  fallback,
  locale,
  layout,
  theme,
  children,
  className = 'seer-button',
  disabled = false,
}) {
  const auth = useAuth()
  const state = useSession()
  const waiting = state.phase === 'waiting'
  const zh = locale?.toLowerCase().startsWith('zh')
  const busy = ['checking', 'cancelling', 'redirecting', 'signing-out'].includes(state.phase)
  useEffect(() => () => {
    if (mode === 'embedded' && auth.getSnapshot().phase === 'waiting') void auth.cancel()
  }, [auth,mode])
  const submit = (e) => {
    e.preventDefault()
    if (waiting) return void auth.cancel()
    if (state.phase === 'unconfirmed') return void auth.getSession()
    auth.signIn({ mode: state.phase === 'blocked' && mode !== 'embedded' ? 'redirect' : mode, returnTo, method, fallback, locale, container, layout, theme })
  }
  return h(
    'form',
    { action: auth.basePath + '/login', method: 'post', onSubmit: submit, className: 'seer-inline', 'data-seer-layout': layout, 'data-seer-theme': theme },
    returnTo && h('input', { type: 'hidden', name: 'returnTo', value: returnTo }),
    method && h('input', { type: 'hidden', name: 'method', value: method }),
    h(
      'button',
      {
        type: 'submit',
        className,
        disabled: disabled || busy,
        'data-seer-plain': waiting || state.phase === 'unconfirmed' ? '' : undefined,
      },
      waiting
        ? zh
          ? '取消登录'
          : 'Cancel sign-in'
        : (children ??
            loginLabel(['blocked', 'unconfirmed'].includes(state.phase) ? state : { phase: 'idle' }, locale, mode)),
    ),
    h(
      'span',
      { role: 'status' },
      state.phase !== 'idle' && [loginLabel(state, locale, mode), state.reference].filter(Boolean).join(' · '),
    ),
  )
}
export function SignInCard({ title, footer, ...props }) {
  return h(
    'section',
    { className: 'seer-card', 'data-seer-layout': props.layout, 'data-seer-theme': props.theme },
    title && h('strong', null, title),
    h(SignInButton, props),
    footer,
  )
}
export function UserMenu({ children, locale }) {
  const auth = useAuth(),
    state = useSession()
  if (!state.user) return null
  return h(
    'div',
    { className: 'seer-inline' },
    children ?? h('span', null, state.user.displayName),
    h(
      'button',
      { type: 'button', className: 'seer-button seer-secondary', onClick: () => auth.signOut() },
      locale?.startsWith('zh') ? '退出此应用' : 'Sign out of this app',
    ),
  )
}
export { createAuth }
