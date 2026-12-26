import assert from 'node:assert/strict'
import test from 'node:test'
import { admission, attempt, cookies, request, setup } from './fixture.mjs'

function host() {
  const rows = new Map()
  let next = 0
  return {
    createSession({ session }) {
      const sessionId = String(++next)
      rows.set(sessionId, { ...session, sessionId })
      return { setCookie: 'host=' + sessionId, discard: () => rows.delete(sessionId) }
    },
    readSession(req) {
      return rows.get(req.headers.get('cookie')?.match(/host=(\d+)/)?.[1]) ?? null
    },
    destroySession({ session }) {
      if (session) rows.delete(session.sessionId)
      return 'host=; Path=/; Max-Age=0'
    },
  }
}

for (const mode of ['local', 'bridge']) {
  for (const outcome of ['review', 'denied']) {
    test(mode + ': switching invalidates the administrator before ' + outcome, async () => {
      const { adapter, calls } = admission()
      let switching = false
      const { login, send, auth } = setup({
        ...(mode === 'bridge' ? host() : {}),
        admission: adapter,
        resolveUser() {
          if (!switching) return { id: 'admin', displayName: 'Admin' }
          return outcome === 'review' ? { status: 'review', reference: 'pending' } : null
        },
      })
      const old = cookies(await (await login()).callback())
      const req = request('/private', undefined, old)
      assert.equal((await auth.guard(req)).user.id, 'admin')
      switching = true
      const popup = outcome === 'review'
      const job = await login(popup ? { attempt } : {}, old)
      assert.equal((await auth.guard(req)).status, 401)
      assert.equal(calls.filter(([action]) => action === 'release').length, 1)
      const page = await job.callback()
      const result = popup ? await send('complete', { attempt }, job.cookie) : page
      assert.equal(result.status, 403)
      if (popup) assert.deepEqual(await result.json(), { status: 'review', reference: 'pending' })
      assert.equal(await auth.getSession(req), null)
      assert.equal(calls.filter(([action]) => action === 'release').length, 2)
    })
  }

  test(mode + ': cancel after processing Set-Cookie revokes just the matching issuance', async () => {
    const { adapter, calls } = admission()
    const { login, send, auth } = setup({
      ...(mode === 'bridge' ? host() : {}),
      admission: adapter,
    })
    const job = await login({ attempt })
    await job.callback()
    const success = await send('complete', { attempt }, job.cookie)
    assert.equal(success.status, 200)
    const fresh = cookies(success)
    const req = request('/private', undefined, fresh)
    const other = cookies(await (await login()).callback())
    assert.equal((await send('cancel', { attempt }, other)).status, 204)
    assert.ok(await auth.getSession(request('/private', undefined, other)))
    assert.equal((await send('cancel', { attempt: 'f'.repeat(32) }, fresh)).status, 204)
    assert.ok(await auth.getSession(req))
    for (let i = 0; i < 2; i++) assert.equal((await send('cancel', { attempt }, fresh)).status, 204)
    assert.equal(await auth.getSession(req), null)
    assert.equal(calls.filter(([action]) => action === 'release').length, 1)
  })
}

test('release errors emit only a diagnostic code and a broken observer cannot undo logout', async () => {
  const { adapter } = admission()
  const events = []
  const { login, send, auth } = setup({
    admission: {
      ...adapter,
      release() {
        throw Error('private provider detail')
      },
    },
    async onDiagnostic(event) {
      events.push(event)
      throw Error('observer failed')
    },
  })
  const cookie = cookies(await (await login()).callback())
  assert.equal((await send('logout', {}, cookie)).status, 204)
  assert.equal(await auth.getSession(request('/private', undefined, cookie)), null)
  assert.deepEqual(events, [{ code: 'release_failed' }])
})

test('a bridge commit racing a flow-only cancel requests a session recheck', async () => {
  const { login, send } = setup(host())
  const job = await login({ attempt })
  await job.callback()
  const success = await send('complete', { attempt }, job.cookie)
  assert.equal(success.status, 200)
  const raced = await send('cancel', { attempt }, job.cookie)
  assert.equal(raced.status, 409)
  assert.deepEqual(await raced.json(), { error: 'already_committed' })
  assert.equal((await send('complete', { attempt }, job.cookie)).status, 404)
  assert.equal((await send('cancel', { attempt }, cookies(success))).status, 204)
  assert.deepEqual(await (await send('session', undefined, cookies(success))).json(), {
    status: 'anonymous',
  })
})

test('a host revocation failure prevents redirect and exchange', async () => {
  const bridge = host()
  const { login, send, calls } = setup({
    ...bridge,
    destroySession() {
      throw Error('private host error')
    },
  })
  const old = cookies(await (await login()).callback())
  const result = await send('login', { attempt }, old)
  assert.equal(result.status, 503)
  assert.deepEqual(await result.json(), { error: 'verification_unavailable' })
  assert.equal(result.headers.has('location'), false)
  assert.equal(cookies(result), '')
  assert.equal(calls.token, 1)
})
