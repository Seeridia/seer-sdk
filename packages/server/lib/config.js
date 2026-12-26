import { createHash } from 'node:crypto'
import { createMemoryStore } from './store.js'

function required(value, field) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError('Missing or invalid ' + field)
  return value
}

function checkedUrl(value, field, production) {
  let url
  try {
    url = new URL(required(value, field))
  } catch {
    throw new TypeError('Invalid ' + field)
  }
  const local =
    !production && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (
    (!local && url.protocol !== 'https:') ||
    url.username ||
    url.password ||
    value.includes('?') ||
    value.includes('#') ||
    (value !== url.href && value !== url.origin)
  )
    throw new TypeError('Invalid ' + field)
  return url
}

function ttl(value, field) {
  if (!Number.isSafeInteger(value) || value < 1 || !Number.isSafeInteger(Date.now() + value))
    throw new TypeError('Invalid ' + field)
  return value
}

function hooks(object, names) {
  if (!names.every((name) => typeof object?.[name] === 'function'))
    throw new TypeError('Required hooks: ' + names.join(', '))
  return Object.fromEntries(names.map((name) => [name, object[name].bind(object)]))
}

export const digest = (value) => createHash('sha256').update(value).digest('base64url')

export function configure(options) {
  const production = process.env.NODE_ENV === 'production'
  const {
    frameOrigin = process.env.SEER_FRAME_ORIGIN,
    appUrl = process.env.SEER_APP_URL,
    issuer = process.env.SEER_ISSUER,
    clientId = process.env.SEER_CLIENT_ID,
    clientSecret = process.env.SEER_CLIENT_SECRET,
    basePath = '/auth',
    scopes = [],
    publicIdSecret = clientSecret,
    sessionTtlMs = 8 * 3600_000,
    transactionTtlMs = 600_000,
    store = createMemoryStore(),
    resolveUser,
    authorize,
    onDiagnostic,
    fetch,
  } = options
  const app = checkedUrl(appUrl, 'SEER_APP_URL', production)
  const frame = frameOrigin === undefined ? null : checkedUrl(frameOrigin, 'SEER_FRAME_ORIGIN', production)
  const provider = checkedUrl(issuer, 'SEER_ISSUER', production)
  // Ports do not isolate cookies. The frame needs its own host.
  if (
    frame &&
    (frame.origin !== frameOrigin ||
      frame.hostname.includes('*') ||
      frame.hostname === app.hostname ||
      frame.hostname === provider.hostname)
  )
    throw new TypeError('Invalid SEER_FRAME_ORIGIN')
  if (app.pathname !== '/' || issuer.includes('/.well-known/'))
    throw new TypeError('Expected an application origin and an issuer URL')
  required(clientId, 'SEER_CLIENT_ID')
  required(clientSecret, 'SEER_CLIENT_SECRET')
  required(publicIdSecret, 'publicIdSecret')
  if (typeof basePath !== 'string' || !/^\/[\w-]+(?:\/[\w-]+)*$/.test(basePath))
    throw new TypeError('Invalid basePath')
  if (!Array.isArray(scopes) || !scopes.every((scope) => ['openid', 'profile', 'email'].includes(scope)))
    throw new TypeError('Invalid scopes')
  if (production && store?.persistent !== true)
    throw new TypeError(
      'Production requires a persistent store. Configure createPostgresStore or createRedisStore.',
    )
  for (const [field, hook] of Object.entries({ resolveUser, authorize, onDiagnostic, fetch })) {
    if (hook !== undefined && typeof hook !== 'function') throw new TypeError('Invalid ' + field)
  }
  const admission =
    options.admission === undefined ? null : hooks(options.admission, ['exchange', 'check', 'release'])
  const sessionHooks = ['createSession', 'readSession', 'destroySession']
  const bridge = sessionHooks.some((name) => options[name] !== undefined)
    ? hooks(options, sessionHooks)
    : null
  const namespace = digest(JSON.stringify([app.origin, basePath, issuer, clientId]))
  const secure = app.protocol === 'https:'
  const cookiePrefix = (secure ? '__Host-' : '') + 'seer.' + namespace.slice(0, 12)
  return {
    issuer,
    provider,
    frameOrigin: frame?.origin,
    clientId,
    clientSecret,
    publicIdSecret,
    fetch,
    appUrl: app.origin,
    basePath,
    callback: app.origin + basePath + '/callback',
    secure,
    flowCookie: cookiePrefix + '.login',
    sessionCookie: cookiePrefix + '.session',
    namespace,
    sessionTtlMs: ttl(sessionTtlMs, 'sessionTtlMs'),
    transactionTtlMs: ttl(transactionTtlMs, 'transactionTtlMs'),
    scopes: [...new Set(['openid', ...scopes])],
    store: hooks(store, ['read', 'compareAndSet']),
    admission,
    bridge,
    resolveUser,
    authorize,
    onDiagnostic,
  }
}
