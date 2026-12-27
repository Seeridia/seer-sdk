import test from 'node:test'
import assert from 'node:assert/strict'
import { createAuth, AuthUnavailableError, createMemoryStore } from '@seeridia/authority-server'
import {
  issuer,
  appUrl,
  subject,
  clientSecret,
  attempt,
  cookies,
  setup,
  request,
  provider,
} from './fixture.mjs'

test('lazy discovery, S256, signed ID token, GET UserInfo and private projection', async () => {
  const { auth, send, login, calls, failures } = setup({ scopes: ['profile', 'email'] })
  assert.equal(calls.discovery, 0)
  const anon = await send('session')
  assert.deepEqual(await anon.json(), { status: 'anonymous' })
  assert.equal(anon.headers.get('cache-control'), 'private, no-store')
  assert.equal((await auth.guard(request('/api'))).status, 401)
  assert.equal(calls.discovery, 0)
  const first = await login({ method: 'github', returnTo: '/post?q=1#draft' })
  assert.equal(first.params.get('response_type'), 'code')
  assert.equal(first.params.get('scope'), 'openid profile email')
  assert.equal(first.params.get('seer_method'), 'github')
  assert.equal(first.params.get('code_challenge_method'), 'S256')
  assert.ok(first.params.get('nonce'))
  assert.ok(first.params.get('state'))
  assert.equal(first.params.get('redirect_uri'), appUrl + '/auth/callback')
  assert.doesNotMatch(first.params.toString(), /code_verifier|client_secret/)
  const result = await first.callback()
  assert.deepEqual(failures, [])
  assert.equal(result.status, 303)
  assert.equal(result.headers.get('location'), '/post?q=1#draft')
  assert.deepEqual(calls, { discovery: 1, token: 1, jwks: 1, userinfo: 1 })
  const cookie = cookies(result)
  assert.match(cookie, /^__Host-/)
  assert.match(result.headers.getSetCookie()[0], /Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure/)
  const session = await auth.getSession(request('/', undefined, cookie))
  assert.equal(session.subject, subject)
  assert.equal(session.issuer, issuer)
  assert.ok(session.expiresAt > Date.now())
  assert.deepEqual(session.user, {
    id: session.user.id,
    displayName: 'Reader',
    username: 'reader',
    email: 'user@example.test',
    avatarUrl: 'https://site.test/icon.png',
  })
  assert.notEqual(session.user.id, subject)
  const publicData = await (await send('session', undefined, cookie)).json()
  assert.deepEqual(publicData, { status: 'authenticated', user: session.user })
  for (const secret of [subject, issuer, clientSecret, 'private-access-token', 'groups'])
    assert.ok(!JSON.stringify(publicData).includes(secret))
  assert.equal((await auth.guard(request('/api', undefined, cookie), () => false)).status, 403)
  const second = await login({ method: 'passkey' }, cookie)
  assert.equal(second.params.get('seer_method'), 'passkey')
  for (const key of ['state', 'nonce', 'code_challenge'])
    assert.notEqual(first.params.get(key), second.params.get(key))
  const next = cookies(await second.callback())
  assert.notEqual(next, cookie)
  assert.equal(await auth.getSession(request('/', undefined, cookie)), null)
  assert.equal((await auth.getSession(request('/', undefined, next))).user.id, session.user.id)
  assert.equal((await send('logout', {}, next)).status, 204)
  assert.equal(await auth.getSession(request('/', undefined, next)), null)
  assert.equal(calls.discovery, 1)
})

test('production fails closed, environment defaults, lazy discovery retries and store faults', async () => {
  const { options, settings, calls } = provider()
  const env = { ...process.env }
  try {
    process.env.NODE_ENV = 'production'
    assert.throws(() => createAuth(options), /persistent/)
    assert.throws(() => createAuth({ ...options, store: undefined }), /persistent/)
    assert.throws(() => createAuth({ ...options, appUrl: 'http://localhost:3000' }), /SEER_APP_URL/)
    process.env.NODE_ENV = 'test'
    Object.assign(process.env, {
      SEER_ISSUER: issuer,
      SEER_APP_URL: appUrl,
      SEER_CLIENT_ID: options.clientId,
      SEER_CLIENT_SECRET: clientSecret,
    })
    const envAuth = createAuth({ fetch: options.fetch, basePath: '/prefix/auth' })
    assert.equal((await envAuth.handle(request('/prefix/auth/session'))).status, 200)
  } finally {
    for (const key of ['NODE_ENV', 'SEER_ISSUER', 'SEER_APP_URL', 'SEER_CLIENT_ID', 'SEER_CLIENT_SECRET']) {
      if (env[key] === undefined) delete process.env[key]
      else process.env[key] = env[key]
    }
  }
  for (const bad of [
    { basePath: '//wrong' },
    { issuer: issuer + '?query' },
    { appUrl: appUrl + '/path' },
    { admission: {} },
    { createSession() {} },
    { scopes: ['offline_access'] },
    { sessionTtlMs: 0 },
  ])
    assert.throws(() => createAuth({ ...options, ...bad }))
  const auth = createAuth(options)
  for (const [key, bad] of [
    ['issuer', issuer + '/other'],
    ['token_endpoint', 'https://another.test/token'],
    ['code_challenge_methods_supported', ['plain']],
    ['token_endpoint_auth_methods_supported', ['none']],
    ['id_token_signing_alg_values_supported', ['none']],
  ]) {
    const before = settings.metadata[key]
    settings.metadata[key] = bad
    assert.equal((await auth.handle(request('/auth/login', {}))).status, 503)
    settings.metadata[key] = before
  }
  assert.equal((await auth.handle(request('/auth/login', {}))).status, 303)
  assert.equal(calls.discovery, 6)
  const ok = setup()
  const cookie = cookies(await (await ok.login()).callback())
  const broken = createAuth({
    ...options,
    store: {
      ...createMemoryStore(),
      read() {
        throw Error('internal detail')
      },
    },
  })
  const req = request('/auth/session', undefined, cookie)
  await assert.rejects(
    broken.getSession(req),
    (error) => error instanceof AuthUnavailableError && error.code === 'verification_unavailable',
  )
  for (const response of [await broken.guard(req), await broken.handle(req)]) {
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { error: 'verification_unavailable' })
  }
})

test('only exact origins, constrained forms, and local redirects are accepted', async () => {
  const { auth, send, calls } = setup()
  for (const route of ['login', 'complete', 'cancel', 'logout']) {
    for (const origin of ['null', appUrl + '/', appUrl + '.other.test', ''])
      assert.equal((await send(route, {}, '', { origin })).status, 403)
    assert.equal((await send(route)).status, 405)
  }
  for (const returnTo of [
    '//evil.test',
    '/\\evil',
    '/%2Fhost',
    '/x/..//other',
    'https://evil.test',
    '/\nfoo',
    'x',
  ])
    assert.equal((await send('login', { returnTo })).status, 400)
  for (const fields of [
    { attempt: 'wrong' },
    { method: 'unknown' },
    { extra: 'value' },
    [
      ['attempt', attempt],
      ['attempt', attempt],
    ],
    { returnTo: '/' + 'a'.repeat(8192) },
  ])
    assert.equal((await send('login', fields)).status, 400)
  assert.equal((await send('login', {}, '', { 'content-type': 'application/json' })).status, 415)
  assert.equal((await auth.handle(request('https://other.test/auth/login', {}))).status, 400)
  assert.equal(calls.discovery, 0)
})

test('strict callback, browser proof and atomic callback consumption', async () => {
  const { login, auth, calls } = setup()
  const { url, cookie, callback } = await login()
  const probe = (target, proof = cookie) => auth.handle(request(target, undefined, proof))
  assert.equal((await probe(url, '')).status, 404)
  for (const edit of [
    (u) => u.searchParams.delete('iss'),
    (u) => u.searchParams.set('iss', issuer + '/'),
    (u) => u.searchParams.set('state', 'bad'),
    (u) => u.searchParams.append('state', 'other'),
    (u) => u.searchParams.set('error', 'access_denied'),
    (u) => u.searchParams.set('extra', 'secret'),
    (u) => u.searchParams.delete('code'),
    (u) => (u.hostname = 'other.test'),
    (u) => (u.hash = 'hash'),
  ]) {
    const other = new URL(url)
    edit(other)
    const response = await probe(other)
    assert.ok(response.status >= 400)
    assert.ok(!(await response.text()).includes(url.searchParams.get('code')))
  }
  assert.equal(calls.token, 0)
  const results = await Promise.all([callback(), callback(), callback()])
  assert.deepEqual(results.map((r) => r.status).sort(), [303, 404, 404])
  assert.equal(calls.token, 1)
})

test('wrong signing key, claims and UserInfo cannot issue a session', async () => {
  const { settings, login, failures } = setup()
  for (const claims of [
    { iss: 'https://other.test' },
    { aud: 'wrong' },
    { azp: 'wrong' },
    { aud: ['reader', 'other'] },
    { nonce: 'replayed' },
    { exp: 1 },
    { iat: 9999999999 },
    { sub: '' },
    { sub: 'different-user' },
    { badSignature: true },
  ]) {
    settings.claims = claims
    settings.badSignature = !!claims.badSignature
    const response = await (await login()).callback()
    assert.ok(response.status >= 400)
    assert.equal(cookies(response), '')
    assert.doesNotMatch(await response.text(), /private-|eyJ/)
  }
  assert.deepEqual(failures, [])
})

test('default scopes redact profile fields and an unverified email is never projected', async () => {
  for (const scopes of [[], ['email']]) {
    const { login, settings, auth } = setup({ scopes })
    settings.user.email_verified = false
    const job = await login()
    assert.equal(job.params.get('scope'), ['openid', ...scopes].join(' '))
    const session = await auth.getSession(request('/', undefined, cookies(await job.callback())))
    assert.deepEqual(Object.keys(session.user).sort(), ['displayName', 'id'])
    assert.notEqual(session.user.id, subject)
  }
})

test('a narrower grant omits unapproved profile fields even with extra UserInfo claims', async () => {
  const { send, login, settings } = setup({ scopes: ['profile', 'email'] })
  settings.grantedScope = 'openid email'
  const response = await (await login()).callback()
  assert.equal(response.status, 303)
  const { user } = await (await send('session', undefined, cookies(response))).json()
  assert.deepEqual(user, { id: user.id, displayName: 'SEER user', email: 'user@example.test' })
})
