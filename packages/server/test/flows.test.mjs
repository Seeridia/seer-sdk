import test from 'node:test'
import assert from 'node:assert/strict'
import { AuthUnavailableError, createAuth } from '@seeridia/authority-server'
import { admission, attempt, clientId, cookies, issuer, request, setup, subject } from './fixture.mjs'

test('popup callback is a signal only, completion is bound to this browser and is atomic', async () => {
  const { login, send, auth } = setup()
  const first = await login({ attempt })
  const complete = () => send('complete', { attempt }, first.cookie)
  assert.equal((await complete()).status, 202)
  const page = await first.callback()
  assert.equal(page.status, 200)
  assert.equal(page.headers.getSetCookie().length, 0)
  assert.match(page.headers.get('content-security-policy'), /script-src 'nonce-/)
  const html = await page.text()
  assert.ok(html.includes('new BroadcastChannel("seer.auth.' + attempt + '")'))
  assert.ok(html.includes('postMessage({type:"ready"})'))
  for (const secret of [
    subject,
    issuer,
    first.url.searchParams.get('code'),
    first.params.get('state'),
    'private-access-token',
  ])
    assert.ok(!html.includes(secret))
  assert.equal(await auth.getSession(request('/', undefined, first.cookie)), null)
  assert.equal((await send('complete', { attempt })).status, 404)
  assert.equal((await send('complete', { attempt: 'f'.repeat(32) }, first.cookie)).status, 404)
  const responses = await Promise.all(Array.from({ length: 12 }, complete))
  assert.equal(responses.filter((r) => r.status === 200).length, 1)
  const result = responses.find((r) => r.ok)
  const session = await auth.getSession(request('/', undefined, cookies(result)))
  assert.deepEqual(await result.json(), { status: 'authenticated', user: session.user })
  assert.equal((await complete()).status, 404)
  assert.equal((await first.callback()).status, 404)
})

test('popup denial, review, missing mapping and thrown hooks never create sessions', async () => {
  for (const mode of ['provider', 'review', 'mapping', 'policy', 'throw']) {
    const { calls, adapter } = admission()
    const { login, send } = setup({
      admission: adapter,
      resolveUser({ user }) {
        if (mode === 'throw') throw Error('private diagnostic')
        if (mode === 'mapping') return null
        if (mode === 'review') return { status: 'review', reference: 'review_0123', user }
        return user
      },
      authorize: () => mode !== 'policy',
    })
    const job = await login({ attempt })
    if (mode === 'provider') {
      job.url.searchParams.delete('code')
      job.url.searchParams.set('error', 'access_denied')
      job.url.searchParams.set('error_description', 'private diagnostic')
    }
    assert.equal((await job.callback()).status, 200)
    const response = await send('complete', { attempt }, job.cookie)
    assert.equal(response.status, mode === 'throw' ? 503 : 403)
    assert.equal(cookies(response), '')
    assert.deepEqual(
      await response.json(),
      mode === 'review'
        ? { status: 'review', reference: 'review_0123' }
        : { error: mode === 'throw' ? 'verification_unavailable' : 'access_denied' },
    )
    assert.deepEqual(
      calls.map(([name]) => name),
      mode === 'provider' ? [] : ['exchange', 'release'],
    )
  }
})

test('exchange receives the verified ID token, check runs on every read and release follows local logout', async () => {
  const { calls, adapter, grant } = admission()
  const { login, send, auth } = setup({
    admission: {
      ...adapter,
      async release(data) {
        await adapter.release(data)
        throw Error('unreachable')
      },
    },
  })
  const job = await login({ attempt })
  await job.callback()
  const signIn = await send('complete', { attempt }, job.cookie)
  const cookie = cookies(signIn)
  const req = request('/private', undefined, cookie)
  const data = await auth.getSession(req)
  assert.equal(data.expiresAt, grant.expiresAt)
  assert.ok(!('accessId' in data))
  assert.equal((await auth.guard(req)).subject, subject)
  assert.doesNotMatch(
    await (await send('session', undefined, cookie)).text(),
    /accessId|subject|private-|acc_fixture/,
  )
  const logout = await send('logout', {}, cookie)
  assert.equal(logout.status, 204)
  assert.equal(await auth.getSession(req), null)
  assert.deepEqual(
    calls.map(([name]) => name),
    ['exchange', 'check', 'check', 'check', 'check', 'release'],
  )
  const { idToken, ...context } = calls[0][1]
  assert.match(idToken, /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/)
  assert.deepEqual(context, { issuer, subject, clientId })
  for (const [, input] of calls.slice(1)) assert.deepEqual(input, { ...context, accessId: grant.accessId })
})

test('enhanced admission cannot downgrade on missing, denied, stale or unavailable grants', async () => {
  const { adapter, grant } = admission()
  let mapped = 0
  for (const result of [null, {}, { ...grant, expiresAt: 1 }, undefined]) {
    const { login } = setup({
      admission: { ...adapter, exchange: () => result },
      resolveUser: () => {
        mapped++
      },
    })
    assert.ok((await (await login()).callback()).status >= 400)
  }
  assert.equal(mapped, 0)
  let fault = true
  const { login, send, auth, options } = setup({
    admission: {
      ...adapter,
      check() {
        if (fault) throw Error('private diagnostic')
        return { ...grant, accessId: 'acc_wrong' }
      },
    },
  })
  const cookie = cookies(await (await login()).callback())
  const req = request('/api', undefined, cookie)
  await assert.rejects(auth.getSession(req), AuthUnavailableError)
  assert.equal((await auth.guard(req)).status, 503)
  assert.equal((await send('session', undefined, cookie)).status, 503)
  fault = false
  assert.equal((await auth.guard(req)).status, 403)
  assert.equal(await auth.getSession(req), null)
  const standard = createAuth(options)
  const standardCookie = cookies(await (await login()).callback())
  assert.equal(await standard.getSession(request('/', undefined, standardCookie)), null)
  const none = setup()
  const plain = cookies(await (await none.login()).callback())
  const enhanced = createAuth({ ...none.options, admission: adapter })
  assert.equal(await enhanced.getSession(request('/', undefined, plain)), null)
})

test('a later denial defeats an in-flight positive check', async () => {
  const { adapter, grant } = admission()
  const started = Promise.withResolvers()
  const paused = Promise.withResolvers()
  let first = true
  const { login, auth } = setup({
    admission: {
      ...adapter,
      async check() {
        if (!first) return null
        first = false
        started.resolve()
        return paused.promise
      },
    },
  })
  const cookie = cookies(await (await login()).callback())
  const req = request('/api', undefined, cookie)
  const positive = auth.getSession(req)
  await started.promise
  assert.equal(await auth.getSession(req), null)
  paused.resolve(grant)
  assert.equal(await positive, null)
})

test('cancel, replacement and logout win against a late callback and release pending admission', async () => {
  for (const action of ['cancel', 'logout', 'replace']) {
    const { adapter, grant, calls } = admission()
    const started = Promise.withResolvers()
    const paused = Promise.withResolvers()
    const { login, send } = setup({
      admission: {
        ...adapter,
        exchange() {
          started.resolve()
          return paused.promise
        },
      },
    })
    const job = await login({ attempt })
    const late = job.callback()
    await started.promise
    if (action === 'replace') await login({ attempt: 'e'.repeat(32) }, job.cookie)
    else assert.equal((await send(action, action === 'cancel' ? { attempt } : {}, job.cookie)).status, 204)
    paused.resolve(grant)
    assert.equal((await late).status, 404)
    assert.equal((await send('complete', { attempt }, job.cookie)).status, 404)
    assert.deepEqual(
      calls.map(([name]) => name),
      ['release'],
    )
  }
})

test('review on full-page flow is escaped, only registers and never grants a session', async () => {
  for (const reference of ['allow_0123', '<unsafe>']) {
    const { login } = setup({ resolveUser: () => ({ status: 'review', reference }) })
    const page = await (await login()).callback()
    assert.equal(page.status, 403)
    assert.equal(cookies(page), '')
    const html = await page.text()
    assert.doesNotMatch(html, /<unsafe>/)
    if (reference === 'allow_0123') assert.match(html, /allow_0123/)
  }
})

test('host bridge owns cookies and revocation and retains the admission binding', async () => {
  const { adapter, grant } = admission()
  const rows = new Map()
  const locate = (req) => req.headers.get('cookie')?.match(/host=([a-z]+)/)?.[1]
  let count = 0
  const { login, send, auth } = setup({
    admission: adapter,
    resolveUser: ({ issuer: iss, subject: sub }) => {
      assert.equal(iss, issuer)
      assert.equal(sub, subject)
      return { id: 'account', displayName: 'Local', privateRole: 'internal' }
    },
    createSession({ session }) {
      const id = ++count === 1 ? 'first' : 'second'
      rows.set(id, session)
      return {
        setCookie: 'host=' + id + '; HttpOnly; Secure; Path=/',
        discard: () => {
          rows.delete(id)
        },
      }
    },
    readSession(req) {
      return rows.get(locate(req)) ?? null
    },
    destroySession({ request: req }) {
      rows.delete(locate(req))
      return 'host=; Path=/; Max-Age=0'
    },
  })
  const cookie = cookies(await (await login()).callback())
  assert.equal(cookie, 'host=first')
  assert.equal(rows.get('first').accessId, grant.accessId)
  assert.deepEqual((await auth.getSession(request('/', undefined, cookie))).user, {
    id: 'account',
    displayName: 'Local',
  })
  const next = cookies(await (await login({}, cookie)).callback())
  assert.equal(next, 'host=second')
  assert.equal(rows.has('first'), false)
  const result = await send('logout', {}, next)
  assert.equal(result.status, 204)
  assert.equal(rows.size, 0)
})

test('cancellation during host issuance discards the uncommitted session', async () => {
  const created = Promise.withResolvers()
  const unblock = Promise.withResolvers()
  let discarded = false
  const { login, send } = setup({
    createSession: async () => {
      created.resolve()
      await unblock.promise
      return {
        setCookie: 'host=new',
        discard() {
          discarded = true
        },
      }
    },
    readSession: () => null,
    destroySession() {},
  })
  const job = await login({ attempt })
  await job.callback()
  const result = send('complete', { attempt }, job.cookie)
  await created.promise
  await send('cancel', { attempt }, job.cookie)
  unblock.resolve()
  const response = await result
  assert.equal(response.status, 404)
  assert.equal(cookies(response), '')
  assert.equal(discarded, true)
})

test('losing or substituting the original site session cannot transfer a login attempt', async () => {
  const { auth, login, send, calls } = setup()
  const old = cookies(await (await login()).callback())
  const other = cookies(await (await login()).callback())
  const job = await login({ attempt }, old)
  const proof = cookies(job.response)
  for (const cookie of [proof, proof + '; ' + other]) {
    assert.equal((await auth.handle(request(job.url, undefined, cookie))).status, 404)
  }
  assert.equal(calls.token, 2)
  assert.equal((await job.callback()).status, 200)
  assert.equal((await send('complete', { attempt }, proof + '; ' + other)).status, 404)
  assert.equal((await send('complete', { attempt }, job.cookie)).status, 200)
})

test('host session change while a popup is open prevents issuance for the wrong account', async () => {
  let stored = null
  let created = false
  const { login, send } = setup({
    readSession() {
      return stored
    },
    createSession() {
      created = true
    },
    destroySession() {
      stored = null
    },
  })
  const job = await login({ attempt })
  await job.callback()
  stored = {
    issuer,
    subject: 'other',
    clientId,
    user: { id: 'other', displayName: 'Different' },
    expiresAt: Date.now() + 10000,
  }
  assert.equal((await send('complete', { attempt }, job.cookie)).status, 404)
  assert.equal(created, false)
  assert.equal(stored.subject, 'other')
})

test('a replica without the enhanced adapter cannot complete an enhanced login', async () => {
  const { adapter } = admission()
  const { login, options, calls, send } = setup({ admission: adapter })
  const job = await login({ attempt })
  const standard = createAuth(options)
  assert.equal((await standard.handle(request(job.url, undefined, job.cookie))).status, 404)
  assert.equal(calls.token, 0)
  assert.equal((await job.callback()).status, 200)
  assert.equal((await standard.handle(request('/auth/complete', { attempt }, job.cookie))).status, 404)
  assert.equal((await send('complete', { attempt }, job.cookie)).status, 200)
})

test('a cancel or logout already sent with the flow cookie wins over a delayed Set-Cookie', async () => {
  for (const action of ['logout', 'cancel']) {
    const { login, send, auth } = setup()
    const job = await login({ attempt })
    await job.callback()
    const success = await send('complete', { attempt }, job.cookie)
    assert.equal(success.status, 200)
    // Simulate a second request sent before the successful HTTP response reached the browser.
    const result = await send(action, action === 'cancel' ? { attempt } : {}, job.cookie)
    assert.equal(result.status, 204)
    assert.equal(await auth.getSession(request('/', undefined, cookies(success))), null)
  }
})

test('ready results expire and session deadlines cannot slide forward', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const { login, send, auth } = setup({ transactionTtlMs: 500, sessionTtlMs: 2000 })
  const job = await login({ attempt })
  await job.callback()
  now += 500
  assert.equal((await send('complete', { attempt }, job.cookie)).status, 404)
  const cookie = cookies(await (await login()).callback())
  const req = request('/', undefined, cookie)
  assert.equal((await auth.getSession(req)).expiresAt, now + 2000)
  now += 1999
  assert.equal((await auth.getSession(req)).expiresAt, now + 1)
  now += 1
  assert.equal(await auth.getSession(req), null)
})

test('pending admission is released on a matching cancel only, and a failed pickup check cannot downgrade', async () => {
  for (const scenario of ['cancel', 'denied', 'unavailable']) {
    const { adapter, calls } = admission()
    const { login, send } = setup({
      admission: {
        ...adapter,
        check() {
          if (scenario === 'unavailable') throw Error('private network diagnostic')
          return null
        },
      },
    })
    const job = await login({ attempt })
    await job.callback()
    await send('cancel', { attempt: 'f'.repeat(32) }, job.cookie)
    assert.deepEqual(
      calls.map(([name]) => name),
      ['exchange'],
    )
    if (scenario === 'cancel') {
      await send('cancel', { attempt }, job.cookie)
      await send('cancel', { attempt }, job.cookie)
    }
    const response = await send('complete', { attempt }, job.cookie)
    assert.equal(response.status, { cancel: 404, denied: 403, unavailable: 503 }[scenario])
    assert.equal(cookies(response), '')
    assert.deepEqual(
      calls.map(([name]) => name),
      ['exchange', 'release'],
    )
  }
})

test('a cross-site iframe can return to the host without redeeming an unbound callback', async () => {
  const { auth, login, send, calls } = setup({ frameOrigin: 'https://frame.example.org' })
  const job = await login({ mode: 'embedded', attempt })
  const frame = { 'sec-fetch-dest': 'iframe', 'sec-fetch-site': 'cross-site' }
  const visit = (url, headers = frame, cookie = '') => auth.handle(request(url, undefined, cookie, headers))
  const page = await visit(job.url)
  assert.equal(page.status, 200)
  assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN')
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'self'/)
  assert.equal(page.headers.get('cache-control'), 'private, no-store')
  assert.equal(page.headers.getSetCookie().length, 0)
  const html = await page.text()
  assert.match(html, /location\.replace\(callback\)/)
  for (const value of ['postMessage', attempt, job.params.get('state'), job.url.searchParams.get('code')])
    assert.ok(!html.includes(value))

  const wrongIssuer = new URL(job.url)
  wrongIssuer.searchParams.set('iss', 'https://other.example.org')
  assert.equal((await visit(wrongIssuer)).status, 400)
  const other = await login({ attempt: 'a'.repeat(32) })
  assert.equal((await visit(other.url)).status, 404)
  assert.equal((await visit(job.url, frame, other.cookie)).status, 404)
  for (const headers of [
    { ...frame, 'sec-fetch-dest': 'document' },
    { ...frame, 'sec-fetch-site': 'same-origin' },
    {},
  ])
    assert.equal((await visit(job.url, headers)).status, 404)
  assert.equal((await send('complete', { attempt }, job.cookie)).status, 202)
  assert.equal((await send('cancel', { attempt }, job.cookie)).status, 204)
  assert.equal((await job.callback()).status, 404)
  assert.equal((await send('cancel', { attempt }, job.cookie)).status, 204)
  const late = await send('complete', { attempt }, job.cookie)
  assert.equal(late.status, 409)
  assert.deepEqual(await late.json(), { error: 'cancelled' })
  assert.equal((await send('complete', { attempt: 'b'.repeat(32) }, job.cookie)).status, 404)
  assert.equal(calls.token, 0)
})

test('embedded cancellation discards a ready grant once and permits a fresh sign-in', async () => {
  const { adapter, calls } = admission()
  const { auth, login, send } = setup({ frameOrigin: 'https://frame.example.org', admission: adapter })
  const first = await login({ mode: 'embedded', attempt })
  assert.equal((await first.callback()).status, 200)
  for (let i = 0; i < 2; i++) assert.equal((await send('cancel', { attempt }, first.cookie)).status, 204)
  assert.deepEqual(
    calls.map(([action]) => action),
    ['exchange', 'release'],
  )
  const late = await send('complete', { attempt }, first.cookie)
  assert.equal(late.status, 409)
  assert.equal(cookies(late), '')
  const next = 'a'.repeat(32)
  const fresh = await login({ mode: 'embedded', attempt: next }, first.cookie)
  // Browsers replace the previous login cookie on the second /login response.
  const cookie = cookies(fresh.response)
  assert.equal((await auth.handle(request(fresh.url, undefined, cookie))).status, 200)
  assert.equal((await send('complete', { attempt: next }, cookie)).status, 200)
})

test('embedded mode binds the registered frame to a single attempt and never sends an identity to the parent', async () => {
  const frameOrigin = 'https://embed.example.com'
  const { login, send } = setup({ frameOrigin })
  const first = await login({ mode: 'embedded', attempt })
  assert.equal(first.response.headers.get('location').split('?')[0], frameOrigin + '/api/v1/frame')
  assert.equal(first.params.get('code_challenge_method'), 'S256')
  const page = await first.callback()
  assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN')
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'self'/)
  const html = await page.text()
  assert.ok(
    html.includes('parent.postMessage({type:"seer:ready",attempt:"' + attempt + '"},location.origin)'),
  )
  assert.ok(!html.includes(subject) && !html.includes(first.params.get('state')))
  assert.equal((await send('complete', { attempt }, first.cookie)).status, 200)
  assert.equal((await send('complete', { attempt }, first.cookie)).status, 404)
  const second = await login({ mode: 'embedded', attempt })
  assert.equal((await send('cancel', { attempt }, second.cookie)).status, 204)
  assert.equal((await second.callback()).status, 404)
  for (const bad of [
    { mode: 'embedded' },
    { mode: 'embedded', attempt, method: 'github' },
    { mode: 'embedded', attempt, frameOrigin },
  ])
    assert.equal((await send('login', bad)).status, 400)
  assert.equal((await setup().send('login', { mode: 'embedded', attempt })).status, 400)
  for (const value of [
    'https://embed.example.com/foo',
    'http://embed.example.com',
    'https://u@embed.example.com',
    'https://*.example.com',
    'https://site.test:8443',
    'https://issuer.test:8443',
  ])
    assert.throws(() => setup({ frameOrigin: value }), /SEER_FRAME_ORIGIN/)
})
