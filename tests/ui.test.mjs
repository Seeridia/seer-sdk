import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { text } from 'node:stream/consumers'
import { createHash, X509Certificate } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { once } from 'node:events'
import { chromium, expect } from '@playwright/test'
import express from 'express'
import fastify from 'fastify'
import { Hono } from 'hono'
import { createAuth as expressAuth } from '@seeridia/authority-server/express'
import { createAuth as honoAuth } from '@seeridia/authority-server/hono'
import { createAuth as fastifyAuth } from '@seeridia/authority-server/fastify'
import { createAuth, toRequest, sendResponse } from '@seeridia/authority-server/node'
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
const cases = [true, false].flatMap((embedded) => entries.map(([ui, backend]) => [ui, backend, embedded]))
for (const [ui, backend, embedded] of cases) {
  const name = ui + ' × ' + backend + (embedded ? ' embedded' : ' popup')
  test(name + ', host access, logout and preserved draft', async (t) => {
    const js = await bundle(ui, embedded)
    // Hold the first redirect so the temporary Cancel action can be inspected.
    const authorize = Promise.withResolvers()
    const cancelResponse = Promise.withResolvers()
    let api
    const server = createServer((req, res) => {
      const endpoint = embedded ? '/api/v1/frame?' : '/path/oidc/authorize?'
      if (req.headers.host === new URL(authorityOrigin).host && req.url.startsWith(endpoint)) {
        const location = idp.callback(new URL(req.url, authorityOrigin)).href
        return authorize.promise.then(() => res.writeHead(302, { location }).end())
      }
      if (req.url === '/auth/cancel') return cancelResponse.promise.then(() => api(req, res))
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
    const authorityOrigin = 'http://localhost:' + server.address().port
    const idp = provider({ issuer: embedded ? 'https://[::1]/path/oidc' : authorityOrigin + '/path/oidc' })
    const chooser = embedded && ui !== 'html'
    if (chooser) idp.settings.connections = () =>
      Response.json({ connections: [{ id: 'campus', label: 'Campus' }] })
    let review = false
    const options = {
      ...idp.options,
      frameOrigin: embedded ? authorityOrigin : undefined,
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
    const logout = page.getByRole('button', { name: 'Sign out of this app', exact: true })
    await page.getByLabel('Draft').fill('A post')
    assert.equal(await status(), 401)
    const mask = (button) => button.evaluate((el) => getComputedStyle(el, '::before').maskImage)
    assert.equal(await mask(login), 'none')
    await page.addStyleTag({ url: appUrl + '/button.css' })
    assert.match(await mask(login), /\/seer\.svg/)
    assert.equal((await login.boundingBox()).height, 46)
    await login.focus()
    async function openLogin() {
      await login.press('Enter')
      if (!chooser) return
      const account = page.getByRole('button', { name: 'Use a SEER account' })
      await expect(account).toBeFocused()
      await expect(page.getByRole('dialog')).toHaveCount(1)
      await expect(page.locator('iframe')).toHaveCount(0)
      await account.press('Enter')
      await expect(page.locator('.seer-choices')).toHaveCount(0)
    }
    await Promise.all([
      embedded && page.waitForRequest((r) => new URL(r.url()).pathname === '/api/v1/frame'),
      openLogin(),
    ])
    if (embedded) {
      const dialog = page.getByRole('dialog')
      await dialog.waitFor()
      await expect(dialog).toHaveCount(1)
      await expect(dialog.locator('iframe')).toHaveCount(1)
      assert.equal(ctx.pages().length, 1)
      assert.equal(page.url(), appUrl + '/')
      await page.evaluate(() =>
        window.postMessage({ type: 'seer:ready', attempt: 'a'.repeat(32) }, location.origin),
      )
      assert.equal(await status(), 401)
      if (ui === 'vue') await page.keyboard.press('Escape')
      else await dialog.getByRole('button', { name: 'Cancel sign-in', exact: true }).click()
      await expect(dialog).toHaveCount(0)
      // The trigger remains disabled while cancellation is in flight.
      await expect(login).toBeDisabled()
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      cancelResponse.resolve()
      await expect(page.getByRole('status')).toHaveText('Sign-in cancelled')
      await expect(login).toBeFocused()
      assert.equal(await status(), 401)
      await openLogin()
      await dialog.waitFor()
    } else assert.equal(await mask(page.getByRole('button', { name: 'Cancel sign-in', exact: true })), 'none')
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
    await openLogin()
    await page.getByText(/pending-42/).waitFor()
    assert.equal(await status(), 401)
    if (ui === 'html' && !embedded) {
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
}

test('SSR embedded sign-in delegates WebAuthn get only to the exact HTTPS session origin', async (t) => {
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? undefined : 'chrome',
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const source = readFileSync(new URL(import.meta.resolve('@seeridia/authority')))
  let header,
    reads = 0
  await page.route('**/*', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/sdk.js') return route.fulfill({ contentType: 'text/javascript', body: source })
    if (path === '/auth/connections') return route.fulfill({ status: 404, body: 'Not Found' })
    if (path === '/auth/session') {
      reads++
      return route.fulfill({
        headers: header ? { 'Seer-Frame-Origin': header } : {},
        json: { status: 'anonymous', frameOrigin: 'https://ignored.example' },
      })
    }
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    return route.fulfill({ status: 204 })
  })
  await page.goto('https://app.example/')
  const trusted = 'https://auth.example:8443'
  for (header of [
    undefined,
    '*',
    'https://*.example',
    'http://auth.example',
    'https://app.example',
    'https://auth.example/callback',
    'https://user@auth.example',
    'https://auth.example; publickey-credentials-create *',
    'https://auth.example https://second.example',
    trusted,
  ]) {
    const before = reads
    const policy = await page.evaluate(async () => {
      const { createAuth } = await import('/sdk.js')
      const auth = createAuth({ initialSession: { status: 'anonymous' } })
      const mounted = new Promise((resolve) => {
        const observer = new MutationObserver(() => {
          observer.disconnect()
          resolve()
        })
        observer.observe(document.querySelector('main'), { childList: true })
      })
      auth.signIn({ mode: 'embedded', container: document.querySelector('main') })
      await auth.getSession()
      await mounted
      const allow = document.querySelector('iframe')?.allow
      auth.dispose()
      return allow
    })
    assert.equal(reads, before + 1)
    const origin = header === trusted ? trusted : "'none'"
    assert.equal(policy, `publickey-credentials-get ${origin}; publickey-credentials-create 'none'`)
  }
})

// A redirect-only fixture never commits a cross-site document in the frame.
// Use a loopback-only, ephemeral certificate and trust only its key in this browser.
function loopbackTLS() {
  const pem = execFileSync(
    'openssl',
    [
      'req',
      '-new',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:P-256',
      '-nodes',
      '-keyout',
      '-',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost,IP:127.0.0.1',
      '-addext',
      'basicConstraints=critical,CA:FALSE',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const key = new X509Certificate(pem).publicKey.export({ type: 'spki', format: 'der' })
  return { tls: { key: pem, cert: pem }, pin: createHash('sha256').update(key).digest('base64') }
}

async function fastapiServer(t, sitePort) {
  const child = spawn(process.env.PYTHON, ['-B', 'tests/embedded_server.py', String(sitePort)], {
    cwd: new URL('../python/', import.meta.url),
    env: { ...process.env, PYTHONPATH: 'src' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  t.after(() => child.kill())
  const port = await new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', () => reject(new Error('FastAPI exited before startup')))
    createInterface({ input: child.stdout }).once('line', (line) => resolve(Number(line)))
  })
  return (req, res) => {
    const upstream = request(
      {
        host: '127.0.0.1',
        port,
        method: req.method,
        path: req.url,
        headers: { ...req.headers, 'x-forwarded-proto': 'https' },
      },
      (response) => {
        res.writeHead(response.statusCode, response.headers)
        response.pipe(res)
      },
    )
    upstream.on('error', () => res.destroy())
    req.pipe(upstream)
  }
}

// As in tests/interop, set PYTHON to an environment with the FastAPI test dependencies.
for (const backend of process.env.PYTHON ? ['Node', 'FastAPI'] : ['Node']) {
  test(backend + ' HTTPS cross-site frame with third-party cookies blocked', (t) => crossSite(t, backend))
}

async function crossSite(t, backend) {
  const { tls, pin } = loopbackTLS()
  const js = await bundle('html', true)
  const callbacks = []
  let partitioned, unpartitioned, api
  let holdCompletion, holdSession
  const server = createSecureServer(tls, async (req, res) => {
    if (req.headers.host === new URL(frameOrigin).host && req.url.startsWith('/api/v1/frame?')) {
      const url = new URL(req.url, frameOrigin)
      if (url.searchParams.get('redirect_uri') !== appUrl + '/auth/callback') return res.writeHead(400).end()
      if (req.method === 'GET') {
        res.writeHead(200, {
          'content-type': 'text/html',
          'set-cookie': [
            '__Host-isolated=1; Path=/; Secure; HttpOnly; SameSite=None; Partitioned',
            '__Host-global=1; Path=/; Secure; HttpOnly; SameSite=None',
          ],
        })
        return res.end(
          '<form method="post"><button>Allow</button><button name="action" value="cancel">Cancel</button></form>',
        )
      }
      partitioned = !!req.headers.cookie?.includes('__Host-isolated=')
      unpartitioned = !!req.headers.cookie?.includes('__Host-global=')
      if ((await text(req)) === 'action=cancel') {
        const denied = new URL('/auth/callback', appUrl)
        denied.search = new URLSearchParams({
          error: 'access_denied',
          iss: idp.options.issuer,
          state: url.searchParams.get('state'),
        })
        return res.writeHead(303, { location: denied.href }).end()
      }
      if (backend === 'FastAPI') return api(req, res)
      const location = idp.callback(url).href
      return res.writeHead(303, { location }).end()
    }
    if (req.url === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(html)
    if (req.url === '/app.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(js)
    if (req.url === '/style.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(style)
    if (req.url.startsWith('/auth/callback?')) {
      callbacks.push({
        site: req.headers['sec-fetch-site'],
        dest: req.headers['sec-fetch-dest'],
        binding: /(?:\.login|-browser)=/.test(req.headers.cookie ?? ''),
      })
    }
    if (req.url === '/auth/complete' && holdCompletion)
      return holdCompletion.promise.then(() => api(req, res))
    if (req.url === '/auth/session' && holdSession) return holdSession.promise.then(() => api(req, res))
    return api(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const appUrl = 'https://127.0.0.1:' + server.address().port
  const frameOrigin = 'https://localhost:' + server.address().port
  // Only the fixture transport sees the issuer. Its host is separate from the iframe.
  const idp = provider({ issuer: 'https://[::1]/path/oidc' })
  api =
    backend === 'FastAPI'
      ? await fastapiServer(t, server.address().port)
      : createAuth({ ...idp.options, appUrl, frameOrigin }).handler()
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? undefined : 'chrome',
    args: ['--ignore-certificate-errors-spki-list=' + pin, '--test-third-party-cookie-phaseout'],
  })
  t.after(() => browser.close())
  const page = await browser.newPage({
    viewport: backend === 'Node' ? { width: 360, height: 740 } : { width: 1280, height: 820 },
  })
  page.setDefaultTimeout(10000)
  const cdp = await page.context().newCDPSession(page)
  await page.goto(appUrl)
  await cdp.send('Network.enable')
  await cdp.send('Network.setCookieControls', { enableThirdPartyCookieRestriction: true })
  await page.reload()
  const draft = page.getByLabel('Draft')
  const login = page.getByRole('button', { name: 'Sign in with SEER' })
  const session = () => page.evaluate(async () => (await (await fetch('/auth/session')).json()).status)
  await draft.fill('A post')
  await page.addStyleTag({ content: 'body { padding-block: 100vh; }' })
  await page.evaluate(() => scrollTo(0, innerHeight))
  const scroll = await page.evaluate(() => scrollY)
  assert.ok(scroll > 0)
  await login.click()
  const allow = page.frameLocator('iframe').getByRole('button', { name: 'Allow' })
  await allow.focus()
  await expect(page.locator('iframe')).toHaveAttribute(
    'allow',
    `publickey-credentials-get ${frameOrigin}; publickey-credentials-create 'none'`,
  )
  assert.deepEqual(
    await allow.evaluate(() => [
      document.featurePolicy.allowsFeature('publickey-credentials-get'),
      document.featurePolicy.allowsFeature('publickey-credentials-create'),
    ]),
    [true, false],
  )
  await page.keyboard.press('Shift+Tab')
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Cancel sign-in', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('status')).toHaveText('Sign-in cancelled')
  await expect(login).toBeFocused()
  assert.equal(await session(), 'anonymous')
  assert.equal(await page.evaluate(() => scrollY), scroll)
  await login.press('Enter')
  await allow.waitFor()
  holdSession = Promise.withResolvers()
  const callback = page.waitForResponse((r) => r.url().startsWith(appUrl + '/auth/callback?'))
  await allow.click()
  const first = await callback
  assert.equal(partitioned, true)
  assert.equal(unpartitioned, false)
  assert.equal(first.status(), 200)
  assert.equal(first.headers()['x-frame-options'], 'SAMEORIGIN')
  assert.equal(await first.headerValue('set-cookie'), null)
  await expect(page.getByRole('status')).toHaveText('Checking session…')
  await expect(page.getByRole('button', { name: 'Sign out of this app', exact: true })).toHaveCount(0)
  holdSession.resolve()
  await expect(page.getByRole('button', { name: 'Sign out of this app', exact: true })).toBeVisible()
  assert.deepEqual(callbacks, [
    { site: 'cross-site', dest: 'iframe', binding: false },
    { site: 'same-origin', dest: 'iframe', binding: true },
  ])
  assert.equal(await session(), 'authenticated')
  const sessionCookie = (await page.context().cookies(appUrl)).find((c) => /[.-]session$/.test(c.name))
  assert.ok(sessionCookie?.secure && sessionCookie.httpOnly && sessionCookie.sameSite === 'Lax')
  assert.equal(page.context().pages().length, 1)
  assert.equal(page.url(), appUrl + '/')
  assert.equal(await page.evaluate(() => scrollY), scroll)
  assert.equal(await draft.inputValue(), 'A post')
  if (backend === 'Node') assert.equal(idp.calls.token, 1)
  await page.getByRole('button', { name: 'Sign out of this app', exact: true }).click()
  await expect(login).toBeEnabled()
  assert.equal(await session(), 'anonymous')

  // SEER returns the standard access_denied for cancellation inside the frame.
  await login.click()
  await page.frameLocator('iframe').getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('status')).toHaveText('Access to this app was not granted.')
  await expect(login).toBeFocused()
  assert.equal(await session(), 'anonymous')

  // Expiry must win even while a completion poll is in flight.
  await page.clock.install()
  holdCompletion = Promise.withResolvers()
  const poll = page.waitForRequest(appUrl + '/auth/complete')
  await login.click()
  await allow.waitFor()
  await page.clock.fastForward(175000)
  await poll
  await page.clock.fastForward(5001)
  await expect(page.getByRole('status')).toHaveText('This sign-in request expired. Try again.')
  await expect(login).toBeFocused()
  const late = page.waitForResponse(appUrl + '/auth/complete')
  holdCompletion.resolve()
  const rejected = await late
  assert.equal(rejected.status(), 409)
  assert.deepEqual(await rejected.json(), { error: 'cancelled' })
  assert.equal(await rejected.headerValue('set-cookie'), null)
  assert.equal(await session(), 'anonymous')
  assert.equal(await draft.inputValue(), 'A post')
  assert.equal(await page.evaluate(() => scrollY), scroll)
}

test('embedded card layouts fit narrow screens and preserve the host content', async (t) => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<textarea>Draft</textarea><div id="mount"></div>')
  await page.addStyleTag({ content: style.toString() })
  const source = readFileSync(new URL('../packages/browser/index.js',import.meta.url),'utf8')
  for (const width of [360,1440]) {
    await page.setViewportSize({width,height:800})
    for (const layout of ['full','compact','borderless']) {
      const bounds = await page.evaluate(async ({source,layout}) => {
        const module = await import(URL.createObjectURL(new Blob([source],{type:'text/javascript'})))
        const host = document.querySelector('#mount')
        const widget = module.mountSignIn(host,{ layout, theme: 'dark', mode:'embedded',
          initialSession:{status:'anonymous'},locale:'zh-CN' })
        const card = host.firstElementChild
        const style = getComputedStyle(card)
        const values = [card.dataset.seerLayout,style.colorScheme,style.borderTopWidth,card.getBoundingClientRect().right <= innerWidth]
        widget.dispose()
        return values
      },{source,layout})
      assert.deepEqual(bounds,[layout,'dark',layout === 'borderless' ? '0px':'1px',true])
      assert.equal(await page.locator('textarea').inputValue(),'Draft')
    }
  }
})
