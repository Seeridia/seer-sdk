import { createServer } from 'node:http'
import { once } from 'node:events'
import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import fastify from 'fastify'
import { Hono } from 'hono'
import * as node from '@seeridia/authority-server/node'
import { createAuth as expressAuth } from '@seeridia/authority-server/express'
import { createAuth as fastifyAuth } from '@seeridia/authority-server/fastify'
import { createAuth as honoAuth } from '@seeridia/authority-server/hono'
import { appUrl, cookies, provider, subject } from './fixture.mjs'

async function http(t, handler) {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const origin = 'http://127.0.0.1:' + server.address().port
  return (path, init) => fetch(origin + path, init)
}

const targets = {
  node(t, options) {
    const auth = node.createAuth(options)
    const handler = auth.handler()
    return http(t, async (req, res) => {
      if (!req.url.startsWith('/api')) return handler(req, res)
      const session = await auth.guard(node.toRequest(req, auth.appUrl), () => req.url !== '/api/denied')
      return node.sendResponse(
        res,
        session instanceof Response ? session : Response.json({ id: session.user.id }),
      )
    })
  },
  express(t, options) {
    const auth = expressAuth(options)
    const app = express()
    app.use(auth.basePath, auth.router())
    app.get('/api', auth.requireSession(), (req, res) => res.json({ id: req.auth.user.id }))
    app.get(
      '/api/denied',
      auth.requireSession(() => false),
      (_req, res) => res.sendStatus(200),
    )
    return http(t, app)
  },
  async fastify(t, options) {
    const app = fastify()
    t.after(() => app.close())
    const auth = fastifyAuth(options)
    await app.register(auth.plugin())
    app.get('/api', { preHandler: auth.requireSession() }, (req) => ({ id: req.auth.user.id }))
    app.get('/api/denied', { preHandler: auth.requireSession(() => false) }, () => ({}))
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    return (path, init) => fetch(origin + path, init)
  },
  hono(t, options) {
    const app = new Hono()
    const auth = honoAuth(options)
    app.all(auth.basePath + '/*', auth.handler())
    app.get('/api', auth.requireSession(), (c) => c.json({ id: c.get('auth').user.id }))
    app.get(
      '/api/denied',
      auth.requireSession(() => false),
      (c) => c.json({}),
    )
    return (path, init) => app.request(appUrl + path, init)
  },
}

for (const [name, create] of Object.entries(targets))
  test(name + ' signs in, guards and signs out with distinct cookies', async (t) => {
    const { options, callback } = provider()
    const basePath = '/account/auth'
    const transport = await create(t, { ...options, basePath })
    const get = (path, cookie = '') => transport(path, { redirect: 'manual', headers: { cookie } })
    const post = (route, cookie = '', origin = appUrl) =>
      transport(basePath + '/' + route, {
        method: 'POST',
        body: new URLSearchParams(),
        redirect: 'manual',
        headers: { cookie, origin, 'x-forwarded-host': 'invalid.test' },
      })
    assert.equal((await get('/api')).status, 401)
    assert.equal((await post('login', '', 'https://invalid.test')).status, 403)
    const login = await post('login')
    assert.equal(login.status, 303)
    const url = callback(login.headers.get('location'))
    assert.equal(url.origin, appUrl)
    const signed = await get(url.pathname + url.search, cookies(login))
    assert.equal(signed.status, 303)
    assert.equal(signed.headers.getSetCookie().length, 2)
    const session = cookies(signed)
    const result = await get('/api', session)
    assert.equal(result.status, 200)
    const { id } = await result.json()
    assert.ok(id && id !== subject)
    const denied = await get('/api/denied', session)
    assert.equal(denied.status, 403)
    assert.deepEqual(await denied.json(), { error: 'access_denied' })
    assert.equal((await post('logout', session)).status, 204)
    assert.equal((await get('/api', session)).status, 401)
  })

test('Hono guard cannot mistake a native Response for a session after the server replaces globals', async (t) => {
  const NativeResponse = globalThis.Response
  t.after(() => {
    globalThis.Response = NativeResponse
  })
  // @hono/node-server may install a facade whose inherited static json() returns the original Response.
  globalThis.Response = class extends NativeResponse {}
  const auth = honoAuth(provider().options)
  let ran = false
  const result = await auth.requireSession()(
    {
      req: { raw: new Request(appUrl + '/api') },
      set() {
        ran = true
      },
    },
    async () => {
      ran = true
    },
  )
  assert.equal(ran, false)
  assert.equal(result.status, 401)
})
