/**
 * Same-origin browser client. Never receives provider tokens or client credentials.
 * Importing this module on the server does not create a browser singleton.
 */
const initial = Object.freeze({ status: 'loading', user: null, phase: 'idle' })
const anonymous = { status: 'anonymous', user: null }
const reserved = new Set([
  'passkey', 'password', 'credential', 'email', 'qq', 'factor', 'connections',
  'sign-in', 'sign-up', 'clear-preference', 'complete-login', 'change-password',
  'inspect-email', 'change-email', 'cancel-change', 'confirm-change', 'forgot-password',
  'reset-password', 'verify-email',
])
const connectionId = (id) => typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id) && !reserved.has(id)
const safePath = (path) =>
  typeof path === 'string' &&
  /^\/(?![\\/])/.test(path) &&
  !/[\\\u0000-\u001f\u007f]/.test(path) &&
  !/^\/(?:%2f|%5c)/i.test(path)

// The iframe starts on about:blank and follows the host's login redirect.
// Delegate only to the configured frame origin, never to the current document or a wildcard.
function credentialOrigin(value) {
  if (!/^https:\/\/[a-z0-9.\[\]:-]+$/.test(value)) return "'none'"
  try {
    const url = new URL(value)
    if (url.origin === value && url.hostname !== location.hostname) return value
  } catch {}
  return "'none'"
}

function session(data) {
  if (data?.status === 'anonymous') return anonymous
  if (
    data?.status !== 'authenticated' ||
    !data.user ||
    typeof data.user.id !== 'string' ||
    !data.user.id ||
    typeof data.user.displayName !== 'string'
  )
    throw new Error('invalid_session')
  const { id, displayName, username, email, avatarUrl } = data.user
  return { status: 'authenticated', user: Object.freeze({ id, displayName, username, email, avatarUrl }) }
}
function locationPath(to) {
  const target = to ?? location.pathname + location.search + location.hash
  if (!safePath(target) || new URL(target, location.origin).origin !== location.origin)
    throw new Error('invalid_return_path')
  return target
}
function payload(options) {
  const result = { returnTo: locationPath(options.returnTo) }
  if (options.method !== undefined) {
    if (options.method !== 'passkey' && !connectionId(options.method)) throw new Error('invalid_login_method')
    result.method = options.method
  }
  return result
}
function submit(action, fields, doc) {
  const form = doc.createElement('form')
  form.method = 'post'
  form.action = action
  for (const [name, value] of Object.entries(fields)) {
    const field = doc.createElement('input')
    field.type = 'hidden'
    field.name = name
    field.value = value
    form.append(field)
  }
  doc.body.append(form)
  form.submit()
  form.remove()
}
export function createAuth(options = {}) {
  const basePath = options.basePath ?? '/auth'
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(basePath)) throw new TypeError('invalid_base_path')
  const listeners = new Set()
  const inflight = new Set()
  const timeout = options.timeoutMs ?? 180000
  if (!Number.isFinite(timeout) || timeout < 1 || timeout > 600000) throw new TypeError('invalid_timeout')
  let state = options.initialSession
    ? Object.freeze({ ...session(options.initialSession), phase: 'idle' })
    : initial
  const serverSnapshot = state
  let disposed = false,
    current,
    sequence = 0
  function set(patch) {
    if (disposed) return
    state = Object.freeze({ ...state, ...patch })
    for (const fn of [...listeners]) fn(state)
  }
  async function request(path, fields, keepalive = false) {
    const controller = new AbortController()
    inflight.add(controller)
    const timer = setTimeout(() => controller.abort(), 10000)
    try {
      const res = await fetch(new URL(basePath + '/' + path, location.origin), {
        method: fields ? 'POST' : 'GET',
        body: fields ? new URLSearchParams(fields) : undefined,
        mode: 'same-origin',
        credentials: 'same-origin',
        cache: 'no-store',
        redirect: 'error',
        headers: { accept: 'application/json' },
        signal: controller.signal,
        keepalive,
      })
      if (res.status === 204 || (path === 'connections' && res.status === 404)) return { res, data: null }
      if (!res.headers.get('content-type')?.toLowerCase().includes('application/json'))
        throw Error('invalid_response')
      return { res, data: await res.json() }
    } finally {
      clearTimeout(timer)
      inflight.delete(controller)
    }
  }
  async function getConnections() {
    if (disposed) throw Error('disposed')
    const { res, data } = await request('connections')
    if (res.status === 404) return []
    if (res.status !== 200 || !Array.isArray(data?.connections)) throw Error('connections_unavailable')
    const seen = new Set()
    return data.connections.map((entry) => {
      const { id, label } = entry ?? {}
      if (
        !connectionId(id) || seen.has(id) ||
        typeof label !== 'string' || !label.trim() || label.length > 64 || /[\p{Cc}\p{Cf}]/u.test(label)
      )
        throw Error('invalid_connections')
      seen.add(id)
      return Object.freeze({ id, label })
    })
  }
  let read, frameOrigin
  function refresh(expected) {
    if (!expected && read?.seq === sequence) return read.promise
    const promise = loadSession(expected)
    const pending = { seq: sequence, promise }
    read = pending
    const clearRead = () => {
      if (read === pending) read = undefined
    }
    promise.then(clearRead, clearRead)
    return promise
  }
  async function loadSession(expected) {
    if (disposed) return state
    const seq = ++sequence
    const phase = state.phase
    try {
      const { res, data } = await request('session')
      if (!res.ok) throw Error('session_unavailable')
      const result = session(data)
      if (seq === sequence) {
        frameOrigin = credentialOrigin(res.headers.get('Seer-Frame-Origin'))
        if (expected && (result.status !== 'authenticated' || result.user.id !== expected)) {
          set({ status: 'unavailable', user: null, phase: 'unconfirmed' })
        } else
          set({
            ...result,
            // A chooser can be cancelled while the first session read is still in flight.
            ...(current || state.phase !== phase ? {} : { phase: expected ? 'signed-in' : 'idle', reference: undefined }),
          })
      }
    } catch {
      if (seq === sequence)
        set({ status: 'unavailable', user: null, ...(state.phase === phase ? { phase: 'unavailable' } : {}) })
    }
    return state
  }
  function restoreFocus(item) {
    if (!item.trigger) return
    // Let framework subscribers re-enable the trigger. Don't steal focus if
    // the user has already continued editing while the request was pending.
    requestAnimationFrame(() => {
      if (!disposed && !current && item.trigger.isConnected && document.activeElement === document.body)
        item.trigger.focus({ preventScroll: true })
    })
  }
  function clear(item, restore = true) {
    if (item !== current) return
    current = undefined
    clearTimeout(item.timer)
    clearTimeout(item.deadline)
    item.channel?.close()
    if (item.onMessage) window.removeEventListener('message', item.onMessage)
    item.dialog?.close()
    item.dialog?.remove()
    item.choices?.remove()
    item.frame?.remove()
    try {
      item.popup?.close()
    } catch {}
    if (restore) restoreFocus(item)
  }
  async function cancel(phase = 'cancelled') {
    if (!current) return state
    const item = current
    clear(item, false)
    // Choosing a method does not issue a transaction or change the site session.
    if (!item.id) {
      set({ phase })
      restoreFocus(item)
      return state
    }
    const seq = ++sequence
    set({ phase: 'cancelling' })
    try {
      const { res } = await request('cancel', { attempt: item.id }, true)
      if (!res.ok) throw Error('cancel_unconfirmed')
      if (seq === sequence) set({ ...anonymous, phase })
    } catch {
      if (seq === sequence) set({ phase: 'unconfirmed', user: null, status: 'unavailable' })
    }
    if (seq === sequence) restoreFocus(item)
    return state
  }
  async function check(item) {
    if (item !== current || item.busy) return
    clearTimeout(item.timer)
    if (Date.now() >= item.expires) return cancel('expired')
    item.busy = true
    try {
      const { res, data } = await request('complete', { attempt: item.id })
      if (current !== item) return
      if (Date.now() >= item.expires) return cancel('expired')
      if (res.status === 202 || (res.status === 404 && Date.now() - item.created < 4000)) {
        if (item.popup?.closed && Date.now() - item.created > 2000 && ++item.closed >= 3) return cancel()
        return
      }
      clear(item)
      sequence++
      if (res.status === 200 && data?.status === 'authenticated') {
        // Only our own host session proves completion, regardless of the notification.
        set({ phase: 'checking', status: 'loading', user: null })
        if (typeof data.user?.id !== 'string' || !data.user.id) {
          set({ phase: 'unconfirmed', status: 'unavailable', user: null })
          return
        }
        await refresh(data.user.id)
        restoreFocus(item)
      } else if (
        res.status === 403 &&
        data?.status === 'review' &&
        typeof data.reference === 'string' &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(data.reference)
      ) {
        set({ ...anonymous, phase: 'review', reference: data.reference })
      } else {
        const phase = { access_denied: 'denied', attempt_expired: 'expired', cancelled: 'cancelled' }[
          data?.error
        ]
        set({ ...anonymous, phase: typeof phase === 'string' ? phase : 'unavailable' })
      }
    } catch {
      if (item === current) {
        clear(item)
        set({ status: 'unavailable', user: null, phase: 'unconfirmed' })
      }
    } finally {
      item.busy = false
      if (item === current)
        item.timer = setTimeout(
          () => check(item),
          Math.min((item.delay = Math.round(item.delay * 1.35)), 2300),
        )
    }
  }
  function waitForResult(item, delay) {
    sequence++
    item.created = Date.now()
    item.expires = item.created + timeout
    clearTimeout(item.deadline)
    item.deadline = setTimeout(() => {
      if (item === current) void cancel('expired')
    }, timeout)
    item.timer = setTimeout(() => check(item), delay)
    set({ phase: 'waiting', reference: undefined })
  }
  function popup(action, fields, trigger, fallback) {
    let child
    const item = { trigger, delay: 350, closed: 0 }
    current = item
    try {
      if (!window.isSecureContext) throw Error('popup_unavailable')
      const id = window.crypto.randomUUID().replaceAll('-', '')
      child = window.open('about:blank', '_blank', 'popup,width=520,height=720')
      if (!child || child.closed) throw Error('popup_blocked')
      item.popup = child
      child.opener = null
      item.id = id
      if (typeof BroadcastChannel === 'function') {
        try {
          item.channel = new BroadcastChannel('seer.auth.' + id)
          item.channel.onmessage = (event) => {
            if (event.data?.type === 'ready') void check(item)
          }
        } catch {}
      }
      submit(action, { ...fields, attempt: id }, child.document)
      waitForResult(item, 600)
    } catch {
      clear(item)
      if (fallback) fallback()
      else set({ phase: 'blocked', reference: undefined })
    }
  }
  async function embedded(opts, action, fields, trigger) {
    const item = { trigger, delay: 450 }
    current = item
    const zh = (opts.locale || document.documentElement.lang).toLowerCase().startsWith('zh')
    const title = zh ? '使用 SEER 登录' : 'Sign in with SEER'
    function show(content) {
      if (opts.container) return opts.container.append(content)
      if (item.dialog) return item.dialog.append(content)
      const dialog = document.createElement('dialog')
      item.dialog = dialog
      dialog.className = 'seer-dialog'
      if (opts.theme) dialog.dataset.seerTheme = opts.theme
      if (opts.layout) dialog.dataset.seerLayout = opts.layout
      dialog.setAttribute('aria-label', title)
      const close = document.createElement('button')
      close.type = 'button'
      close.className = 'seer-dismiss'
      close.textContent = zh ? '取消登录' : 'Cancel sign-in'
      close.onclick = () => void cancel()
      dialog.oncancel = (e) => {
        e.preventDefault()
        void cancel()
      }
      dialog.append(close, content)
      document.body.append(dialog)
      dialog.showModal()
    }
    function fail() {
      if (current !== item) return
      clear(item)
      set({ phase: 'unavailable' })
    }
    function openFrame() {
      if (current !== item || item.id) return
      try {
        item.choices?.remove()
        const id = window.crypto.randomUUID().replaceAll('-', '')
        const frame = document.createElement('iframe')
        item.id = id
        item.frame = frame
        frame.className = 'seer-frame'
        frame.title = title
        frame.allow = `publickey-credentials-get ${frameOrigin}; publickey-credentials-create 'none'`
        frame.width = '100%'
        frame.height = '560'
        show(frame)
        item.onMessage = (event) => {
          if (
            event.origin === location.origin &&
            event.source === frame.contentWindow &&
            event.data?.type === 'seer:ready' &&
            event.data.attempt === id
          )
            void check(item)
        }
        window.addEventListener('message', item.onMessage)
        submit(action, { ...fields, mode: 'embedded', attempt: id }, frame.contentDocument)
        waitForResult(item, 1000)
      } catch {
        fail()
      }
    }
    try {
      if (fields.method || !window.isSecureContext) throw Error('embedded_unavailable')
      item.deadline = setTimeout(() => {
        if (item === current) void cancel('expired')
      }, timeout)
      set({ phase: 'waiting', reference: undefined })
      // SSR may have supplied a session without the exact frame origin header.
      const [connections] = await Promise.all([getConnections(), frameOrigin === undefined && refresh()])
      if (current !== item) return
      if (frameOrigin === undefined) return fail()
      if (!connections.length) return openFrame()
      const choices = document.createElement('div')
      item.choices = choices
      choices.className = 'seer-card seer-choices'
      if (opts.theme) choices.dataset.seerTheme = opts.theme
      if (opts.layout) choices.dataset.seerLayout = opts.layout
      const heading = document.createElement('strong')
      heading.textContent = zh ? '选择登录方式' : 'Choose how to sign in'
      choices.append(heading)
      const account = document.createElement('button')
      account.type = 'button'
      account.className = 'seer-button'
      account.textContent = zh ? '使用 SEER 账户' : 'Use a SEER account'
      account.onclick = openFrame
      choices.append(account)
      for (const { id, label } of connections) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'seer-button seer-secondary'
        button.dataset.seerConnection = id
        button.textContent = zh ? `使用 ${label} 继续` : `Continue with ${label}`
        button.onclick = () => {
          if (current !== item || item.id) return
          // Keep user activation. No iframe or transaction has started yet.
          clear(item, false)
          popup(action, { ...fields, method: id }, trigger)
        }
        choices.append(button)
      }
      show(choices)
      account.focus({ preventScroll: true })
    } catch {
      fail()
    }
  }
  function signIn(config = {}) {
    if (disposed || current || ['checking', 'cancelling', 'redirecting', 'signing-out'].includes(state.phase))
      return
    const opts = { ...options, ...config }
    const fields = payload(opts)
    const action = new URL(basePath + '/login', location.origin).href
    const trigger = globalThis.document?.activeElement
    if (opts.mode === 'embedded' && !connectionId(fields.method)) {
      void embedded(opts, action, fields, trigger)
      return
    }
    const redirect = () => {
      sequence++
      set({ phase: 'redirecting', reference: undefined })
      submit(action, fields, document)
    }
    if (opts.mode !== 'popup' && opts.mode !== 'embedded') return redirect()
    const allowRedirect = opts.mode === 'popup' && (opts.fallback ?? !connectionId(fields.method))
    popup(action, fields, trigger, allowRedirect ? redirect : undefined)
  }
  async function signOut() {
    if (disposed) return state
    if (current) await cancel()
    const seq = ++sequence
    set({ phase: 'signing-out', user: null, status: 'loading', reference: undefined })
    try {
      const { res } = await request('logout', {})
      if (!res.ok) throw Error('logout_failed')
      if (seq === sequence) set({ ...anonymous, phase: 'idle' })
    } catch {
      if (seq === sequence) set({ status: 'unavailable', user: null, phase: 'unconfirmed' })
    }
    return state
  }
  function subscribe(fn) {
    if (disposed) throw Error('disposed')
    listeners.add(fn)
    return () => {
      listeners.delete(fn)
    }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    sequence++
    for (const req of inflight) req.abort()
    listeners.clear()
    if (current) void cancel()
  }
  return {
    basePath,
    signIn,
    signOut,
    cancel: () => cancel(),
    getSession: () => refresh(),
    getConnections,
    getSnapshot: () => state,
    getServerSnapshot: () => serverSnapshot,
    subscribe,
    dispose,
  }
}

let browserInstance
export function getDefaultAuth() {
  if (typeof window === 'undefined') return createAuth()
  return (browserInstance ??= createAuth())
}
export function loginLabel(state, locale = 'en', mode) {
  const zh = locale.toLowerCase().startsWith('zh')
  const labels = {
    idle: ['Sign in with SEER', '使用 SEER 登录'],
    waiting: ['Waiting for sign-in…', '等待登录…'],
    checking: ['Checking session…', '正在确认会话…'],
    cancelled: ['Sign-in cancelled', '已取消登录'],
    cancelling: ['Cancelling…', '正在取消…'],
    redirecting: ['Opening SEER…', '正在打开 SEER…'],
    blocked: mode === 'embedded'
      ? ['Popup blocked. Try again.', '弹窗被拦截，请重试']
      : ['Continue in this window', '改在当前窗口登录'],
    expired: ['This sign-in request expired. Try again.', '登录请求已过期，请重试。'],
    unavailable: ['Sign-in unavailable. Try again.', '登录暂时不可用，请重试'],
    unconfirmed: ['Recheck sign-in status', '重新检查登录状态'],
    denied: ['Access to this app was not granted.', '未获准访问此应用。'],
    review: ['Identity recorded. App access is pending review.', '身份已登记，访问此应用还需审核。'],
    'signing-out': ['Signing out…', '正在退出…'],
    'signed-in': ['Signed in', '登录成功'],
  }
  return (labels[state.phase] ?? labels.idle)[zh ? 1 : 0]
}
export function mountSignIn(host, opts = {}) {
  const client = opts.client ?? createAuth(opts)
  const zh = opts.locale?.toLowerCase().startsWith('zh')
  const doc = host.ownerDocument
  const wrapper = doc.createElement('div')
  wrapper.className = opts.card || opts.layout ? 'seer-card' : 'seer-inline'
  if (opts.layout) wrapper.dataset.seerLayout = opts.layout
  if (opts.theme) wrapper.dataset.seerTheme = opts.theme
  const button = doc.createElement('button')
  const secondary = doc.createElement('button')
  const status = doc.createElement('span')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  for (const el of [button, secondary]) {
    el.type = 'button'
    el.className = 'seer-button'
  }
  secondary.classList.add('seer-secondary')
  wrapper.append(button, secondary, status)
  host.append(wrapper)
  const draw = (state) => {
    const auth = state.status === 'authenticated'
    const waiting = state.phase === 'waiting'
    const busy = ['checking', 'cancelling', 'redirecting', 'signing-out'].includes(state.phase)
    button.textContent = auth
      ? zh
        ? '退出此应用'
        : 'Sign out of this app'
      : (opts.label ?? loginLabel({ phase: 'idle' }, opts.locale))
    button.disabled = busy || waiting || state.status === 'loading'
    button.toggleAttribute('data-seer-plain', auth || state.phase === 'unconfirmed')
    if (state.phase === 'blocked' || state.phase === 'unconfirmed')
      button.textContent = loginLabel(state, opts.locale, opts.mode)
    secondary.hidden = !waiting
    secondary.textContent = zh ? '取消登录' : 'Cancel sign-in'
    status.textContent =
      state.phase === 'idle' || state.phase === 'signed-in'
        ? auth
          ? state.user.displayName
          : ''
        : [loginLabel(state, opts.locale, opts.mode), state.reference].filter(Boolean).join(' · ')
    opts.onChange?.(state)
  }
  button.onclick = () => {
    const state = client.getSnapshot()
    if (state.phase === 'unconfirmed') return void client.getSession()
    if (state.status === 'authenticated') return void client.signOut()
    client.signIn({ ...opts, mode: state.phase === 'blocked' && opts.mode !== 'embedded' ? 'redirect' : opts.mode })
  }
  secondary.onclick = () => void client.cancel()
  const stop = client.subscribe(draw)
  draw(client.getSnapshot())
  if (client.getSnapshot().status === 'loading') void client.getSession()
  return {
    client,
    dispose() {
      stop()
      if (opts.client && opts.mode === 'embedded' && client.getSnapshot().phase === 'waiting') void client.cancel()
      if (!opts.client) client.dispose()
      wrapper.remove()
    },
  }
}
export function defineSignIn(tag = 'seer-sign-in') {
  if (typeof customElements === 'undefined' || customElements.get(tag)) return
  customElements.define(
    tag,
    class extends HTMLElement {
      connectedCallback() {
        if (!this.widget)
          this.widget = mountSignIn(this, {
            mode: ['popup','embedded'].includes(this.getAttribute('mode')) ? this.getAttribute('mode') : 'redirect',
            method: this.getAttribute('method') ?? undefined,
            layout: this.getAttribute('layout') || undefined,
            theme: this.getAttribute('theme') || undefined,
            locale: this.lang || this.ownerDocument.documentElement.lang,
            returnTo: this.getAttribute('return-to') || undefined,
            basePath: this.getAttribute('base-path') || undefined,
          })
      }
      disconnectedCallback() {
        this.widget?.dispose()
        this.widget = undefined
      }
    },
  )
}
