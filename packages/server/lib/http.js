import { randomBytes } from 'node:crypto'

export class AuthUnavailableError extends Error {
  constructor() {
    super('Unable to verify the session')
    this.name = 'AuthUnavailableError'
    this.code = 'verification_unavailable'
  }
}

export class Failure extends Error {
  constructor(code, status) {
    super(code)
    this.code = code
    this.status = status
  }
}

export const denied = () => new Failure('access_denied', 403)
export const expired = () => new Failure('attempt_expired', 404)
export const invalid = () => new Failure('invalid_request', 400)
export const unavailable = () => new Failure('verification_unavailable', 503)
export const problem = (error) => (error instanceof Failure ? error : unavailable())

const reserved = new Set([
  'passkey', 'password', 'credential', 'email', 'qq', 'factor', 'connections',
  'sign-in', 'sign-up', 'clear-preference', 'complete-login', 'change-password',
  'inspect-email', 'change-email', 'cancel-change', 'confirm-change', 'forgot-password',
  'reset-password', 'verify-email',
])
export const connectionId = (id) => typeof id === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(id) && !reserved.has(id)

const headers = {
  'cache-control': 'private, no-store',
  pragma: 'no-cache',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy':
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
}

export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...headers, 'content-type': 'application/json' },
  })
export const failure = (error) => json({ error: error.code }, error.status)
export const empty = () => new Response(null, { status: 204, headers })
export const redirect = (location) => new Response(null, { status: 303, headers: { ...headers, location } })

export function callbackPage(result) {
  const { attempt, embedded } = result
  const nonce = randomBytes(24).toString('base64url')
  // Only the validated lower-hex attempt is interpolated. The channel is a wake-up signal.
  let script = 'history.replaceState(null, "", location.pathname);'
  if (embedded && !attempt) {
    // Navigate from the host's own document, keeping the query out of the HTML and messages.
    script = 'const callback = location.href;' + script + 'location.replace(callback)'
  } else if (embedded) {
    script += `window.parent.postMessage({type:"seer:ready",attempt:"${attempt}"},location.origin)`
  } else if (attempt) {
    script += `
    try {
      const channel = new BroadcastChannel("seer.auth.${attempt}")
      channel.postMessage({type:"ready"})
      channel.close()
    } catch {}
    window.close()`
  }
  const message = embedded
    ? '正在确认登录…'
    : attempt
      ? 'Return to the original window to continue.'
      : result.status === 'review'
        ? 'Registration pending review. Reference: ' + result.reference
        : 'Sign-in failed. Please try again. (' + result.error + ')'
  return new Response(
    `<!doctype html><html lang="${embedded ? 'zh-CN' : 'en'}"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Sign-in</title><p role="status">${message}</p>
    <script nonce="${nonce}">${script}</script></html>`,
    {
      status: embedded || attempt ? 200 : result.status === 'review' ? 403 : result.httpStatus,
      headers: {
        ...headers,
        'content-type': 'text/html; charset=utf-8',
        'x-frame-options': embedded ? 'SAMEORIGIN' : 'DENY',
        'content-security-policy':
          headers['content-security-policy'].replace(
            "frame-ancestors 'none'",
            embedded ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
          ) +
          "; script-src 'nonce-" +
          nonce +
          "'",
      },
    },
  )
}

function unique(params, keys) {
  const seen = new Set()
  for (const name of params.keys()) {
    if (!keys.includes(name) || seen.has(name)) return false
    seen.add(name)
  }
  return true
}

export function validateCallback(url, config) {
  const p = url.searchParams
  const error = p.get('error')
  const keys = p.has('error')
    ? ['state', 'iss', 'error', 'error_description', 'error_uri']
    : ['state', 'iss', 'code']
  if (
    url.origin + url.pathname !== config.callback ||
    url.hash ||
    url.username ||
    url.password ||
    !unique(p, keys) ||
    p.get('iss') !== config.issuer ||
    !p.get('state') ||
    !(p.has('error') ? error : p.get('code')) ||
    url.href.length > 8192
  )
    throw new Failure('callback_mismatch', 400)
}

export const maxBody = 8192
async function readBody(request) {
  if (Number(request.headers.get('content-length')) > maxBody) throw invalid()
  if (!request.body) return ''
  const data = []
  let size = 0
  for await (const chunk of request.body) {
    if ((size += chunk.byteLength) > maxBody) throw invalid()
    data.push(chunk)
  }
  return Buffer.concat(data).toString()
}

function safePath(path, origin) {
  if (!path.startsWith('/') || path.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(path)) throw invalid()
  const url = new URL(path, origin)
  if (url.origin !== origin || /^\/(?:\/|%2f|%5c)/i.test(url.pathname)) throw invalid()
  return url.pathname + url.search + url.hash
}

export async function form(request, route, origin) {
  if (request.headers.get('origin') !== origin) throw new Failure('invalid_origin', 403)
  const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (type !== 'application/x-www-form-urlencoded' && !(route === 'logout' && !type && !request.body))
    throw new Failure('invalid_content_type', 415)
  const params = new URLSearchParams(await readBody(request))
  const fields =
    route === 'login' ? ['attempt', 'method', 'returnTo', 'mode'] : route === 'logout' ? [] : ['attempt']
  if (!unique(params, fields)) throw invalid()
  const attempt = params.get('attempt')
  const method = params.get('method')
  if ((attempt !== null || route === 'cancel' || route === 'complete') && !/^[a-f0-9]{32}$/.test(attempt))
    throw invalid()
  if (method !== null && method !== 'passkey' && !connectionId(method)) throw invalid()
  const mode = params.get('mode')
  if (mode !== null && (mode !== 'embedded' || !attempt || method !== null)) throw invalid()
  return {
    embedded: mode === 'embedded',
    attempt,
    method,
    returnTo: safePath(params.get('returnTo') ?? '/', origin),
  }
}

export function readCookie(request, name) {
  const matches = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((pair) => pair.trim())
    .filter((pair) => pair.startsWith(name + '='))
  if (matches.length !== 1) return null
  const value = matches[0].slice(name.length + 1)
  if (!/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/.test(value)) return null
  const [id, proof] = value.split('.')
  return { id, proof }
}

export function setCookie(response, name, secure, value = '', lifetime = 0) {
  const seconds = Math.max(0, Math.ceil(lifetime / 1000))
  response.headers.append(
    'set-cookie',
    `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`,
  )
}

export function hostCookies(response, cookies) {
  const values = Array.isArray(cookies) ? cookies : [cookies]
  if (!values.length) throw unavailable()
  for (const value of values) {
    if (typeof value !== 'string' || !value.includes('=')) throw unavailable()
    response.headers.append('set-cookie', value)
  }
}
