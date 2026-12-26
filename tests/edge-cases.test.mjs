import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createApp, defineEventHandler, readBody, toNodeListener } from 'h3'
import { createAuth } from '@seeridia/authority-nuxt/server'
import { createAuth as client } from '@seeridia/authority-nuxt/client'
import { provider } from '../packages/server/test/fixture.mjs'

test('Nuxt guard leaves the handler request stream untouched', async (t) => {
  assert.equal(client().basePath, '/auth')
  const auth = createAuth(provider().options)
  const app = createApp()
  app.use(
    '/write',
    defineEventHandler(async (event) => {
      const session = await auth.getSession(event)
      const result = await auth.guard(event)
      await new Promise((done) => setTimeout(done, 20))
      return { session, status: result.status, body: await readBody(event) }
    }),
  )
  const server = createServer(toNodeListener(app))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const res = await fetch('http://127.0.0.1:' + server.address().port + '/write', {
    method: 'POST',
    body: JSON.stringify({ note: 'owned' }),
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(5000),
  })
  assert.deepEqual(await res.json(), { session: null, status: 401, body: { note: 'owned' } })
})
test('popup ignores a stale read and rejects a different account after completion', async (t) => {
  const initial = { status: 'anonymous' }
  const user = (id) => ({ status: 'authenticated', user: { id, displayName: id } })
  let finishOld,
    notify,
    reads = 0
  const original = new Map()
  const set = (name, value) => {
    original.set(name, globalThis[name])
    globalThis[name] = value
  }
  t.after(() => {
    for (const [k, v] of original) {
      if (v === undefined) delete globalThis[k]
      else globalThis[k] = v
    }
  })
  set('window', {
    isSecureContext: true,
    crypto: globalThis.crypto,
    open: () => ({
      closed: false,
      close() {},
      document: {
        createElement() {
          return { append() {}, submit() {}, remove() {} }
        },
        body: { append() {} },
      },
    }),
  })
  set('location', { origin: 'https://site.test', pathname: '/', search: '', hash: '' })
  set(
    'BroadcastChannel',
    class {
      set onmessage(fn) {
        notify = fn
      }
      close() {}
    },
  )
  set('fetch', async (url) => {
    if (url.pathname === '/auth/complete') return Response.json(user('expected'))
    reads++
    if (reads === 1)
      return new Promise((done) => {
        finishOld = () => done(Response.json(user('old')))
      })
    return Response.json(user('different'))
  })
  const auth = client({ initialSession: initial })
  const seen = []
  auth.subscribe((s) => seen.push(s.user?.id))
  auth.signIn({ mode: 'popup' })
  const pending = auth.getSession()
  notify({ data: { type: 'ready' } })
  await new Promise((done) => setTimeout(done, 30))
  finishOld()
  await pending
  assert.equal(reads, 2)
  assert.equal(auth.getSnapshot().phase, 'unconfirmed')
  assert.ok(seen.every((v) => !v))
  auth.dispose()
})
