import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
import { once } from 'node:events'
import { chromium } from '@playwright/test'
import express from 'express'
import fastify from 'fastify'
import { Hono } from 'hono'
import { createAuth as expressAuth } from '@seeridia/authority-server/express'
import { createAuth as honoAuth } from '@seeridia/authority-server/hono'
import { createAuth as fastifyAuth } from '@seeridia/authority-server/fastify'
import { toRequest, sendResponse } from '@seeridia/authority-server/node'
import { bundle, html } from '../scripts/bundle.mjs'
import { provider } from '../packages/server/test/fixture.mjs'
const style = readFileSync(new URL(import.meta.resolve('@seeridia/authority/style.css')))
const brand = readFileSync(new URL(import.meta.resolve('@seeridia/authority/brand/button.css')))
const logo = readFileSync(new URL(import.meta.resolve('@seeridia/authority/brand/seer.svg')))
const entries = [
  ['html', 'hono'],
  ['react', 'express'],
  ['vue', 'express'],
  ['svelte', 'fastify'],
]
for (const [ui, backend] of entries)
  test(ui + ' × ' + backend + ' popup, host access, logout and preserved draft', async (t) => {
    const js = await bundle(ui)
    // Hold the first redirect so the temporary Cancel action can be inspected.
    const authorize = Promise.withResolvers()
    let api
    const server = createServer((req, res) => {
      if (req.headers.host === new URL(issuer).host && req.url.startsWith('/path/oidc/authorize?')) {
        const location = idp.callback(new URL(req.url, issuer)).href
        return authorize.promise.then(() => res.writeHead(302, { location }).end())
      }
      if (req.url === '/app.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(js)
      if (req.url === '/style.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(style)
      if (req.url === '/button.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(brand)
      if (req.url === '/seer.svg') return res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(logo)
      if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html)
      return api(req, res)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => {
      server.closeAllConnections()
      server.close()
    })
    const appUrl = 'http://127.0.0.1:' + server.address().port
    // Serve the actual redirect chain on two different loopback origins.
    // Playwright routing may only see the first URL in a redirect chain.
    const issuer = 'http://localhost:' + server.address().port + '/path/oidc'
    const idp = provider({ issuer })
    let review = false
    const options = {
      ...idp.options,
      appUrl,
      scopes: ['profile'],
      resolveUser: ({ user }) => (review ? { status: 'review', reference: 'pending-42' } : user),
    }
    if (backend === 'express') {
      const app = express(),
        auth = expressAuth(options)
      app.use('/auth', auth.router())
      app.get('/api', auth.requireSession(), (req, res) => res.json({ name: req.auth.user.displayName }))
      api = app
    } else if (backend === 'fastify') {
      const app = fastify(),
        auth = fastifyAuth(options)
      await app.register(auth.plugin())
      app.get('/api', { preHandler: auth.requireSession() }, (req) => ({
        name: req.auth.user.displayName,
      }))
      await app.ready()
      api = (req, res) => app.routing(req, res)
      t.after(() => app.close())
    } else {
      const app = new Hono(),
        auth = honoAuth(options)
      app.all('/auth/*', auth.handler())
      app.get('/api', auth.requireSession(), (c) => c.json({ name: c.get('auth').user.displayName }))
      api = async (req, res) => sendResponse(res, await app.fetch(toRequest(req, appUrl)))
    }
    const browser = await chromium.launch({
      channel: existsSync(chromium.executablePath()) ? undefined : 'chrome',
    })
    t.after(() => browser.close())
    const ctx = await browser.newContext({
      viewport: ui === 'vue' || ui === 'html' ? { width: 360, height: 740 } : { width: 1280, height: 820 },
    })
    ctx.setDefaultTimeout(12000)
    const trace = []
    ctx.on('response', (response) => {
      const path = new URL(response.url()).pathname
      if (path.startsWith('/auth/') || path.endsWith('/authorize')) trace.push(path + ' ' + response.status())
    })
    ctx.on('requestfailed', (req) => {
      trace.push(new URL(req.url()).pathname + ' ' + req.failure()?.errorText)
    })
    t.after(() => {
      if (!t.passed) t.diagnostic(trace.slice(-18).join(', '))
    })
    const page = await ctx.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.name))
    await page.goto(appUrl)
    const status = () => page.evaluate(async () => (await fetch('/api')).status)
    const login = page.getByRole('button', { name: 'Sign in with SEER' })
    const logout = page.getByRole('button', { name: 'Sign out' })
    await page.getByLabel('Draft').fill('A post')
    assert.equal(await status(), 401)
    const mask = (button) => button.evaluate((el) => getComputedStyle(el, '::before').maskImage)
    assert.equal(await mask(login), 'none')
    await page.addStyleTag({ url: appUrl + '/button.css' })
    assert.match(await mask(login), /\/seer\.svg/)
    assert.equal((await login.boundingBox()).height, 46)
    await login.focus()
    await login.press('Enter')
    assert.equal(await mask(page.getByRole('button', { name: 'Cancel' })), 'none')
    authorize.resolve()
    await logout.waitFor()
    assert.equal(await mask(logout), 'none')
    assert.equal(await status(), 200)
    assert.equal(await page.getByLabel('Draft').inputValue(), 'A post')
    assert.ok(!(await page.content()).includes('private-oidc-subject'))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await logout.click()
    await login.waitFor()
    assert.match(await mask(login), /\/seer\.svg/)
    assert.equal(await status(), 401)
    review = true
    await login.click()
    await page.getByText(/pending-42/).waitFor()
    assert.equal(await status(), 401)
    if (ui === 'html') {
      review = false
      await page.evaluate(() => {
        window.open = () => null
      })
      await login.click()
      await logout.waitFor()
      assert.equal(await status(), 200)
    }
    assert.deepEqual(errors, [])
    assert.equal(idp.failures.length, 0)
  })
