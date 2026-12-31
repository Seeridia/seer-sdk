import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import { createAuth } from '@seeridia/authority-server/node'
import { provider } from '../packages/server/test/fixture.mjs'

const asset = (suffix) => readFileSync(new URL(import.meta.resolve('@seeridia/authority' + suffix)))
const script = asset('')
const style = asset('/style.css')
const mark = asset('/brand/google.png')
const entries = [
  { id: 'github', label: 'GitHub' },
  { id: 'google', label: 'Google' },
  { id: 'campus', label: 'School <b>SSO</b>' },
]
const shell = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width">
  <link href="/style.css" rel="stylesheet"><textarea aria-label="Draft"></textarea>
  <main></main><aside></aside><button id="quick">Google</button><script type="module">
  import {mountSignIn} from '/sdk.js'
  const inline = location.search === '?inline'
  window.widget = mountSignIn(document.querySelector('main'), {
    mode:'embedded', layout:'borderless', theme:'dark', basePath:'/site/auth',
    container: inline ? document.querySelector('aside') : undefined
  })
  document.querySelector('#quick').onclick = () =>
    window.widget.client.signIn({ mode: inline ? 'embedded' : 'popup', method: 'google' })
  </script>`

test('one same-page surface, user-activated external popup and verified host session', async (t) => {
  let api, holdRead
  const server = createServer(async (req, res) => {
    if (req.url.startsWith('/path/oidc/authorize?')) {
      if (req.method === 'GET')
        return res
          .writeHead(200, { 'content-type': 'text/html' })
          .end('<form method="post"><button>Allow</button></form>')
      const location = idp.callback(new URL(req.url, idp.options.issuer)).href
      return res.writeHead(303, { location }).end()
    }
    if (req.url === '/sdk.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(script)
    if (req.url === '/brand/google.png') return res.writeHead(200, { 'content-type': 'image/png' }).end(mark)
    if (req.url === '/style.css') return res.writeHead(200, { 'content-type': 'text/css' }).end(style)
    if (req.url === '/' || req.url === '/?inline')
      return res.writeHead(200, { 'content-type': 'text/html' }).end(shell)
    if (req.url === '/site/auth/session' && holdRead) await holdRead.promise
    return api(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const appUrl = 'http://127.0.0.1:' + server.address().port
  const idp = provider({ issuer: 'http://localhost:' + server.address().port + '/path/oidc' })
  idp.settings.connections = () => Response.json({ connections: entries })
  api = createAuth({
    ...idp.options,
    appUrl,
    basePath: '/site/auth',
    frameOrigin: 'https://frame.example',
  }).handler()
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? undefined : 'chrome',
  })
  t.after(() => browser.close())
  const context = await browser.newContext()
  const page = await context.newPage()
  context.setDefaultTimeout(12000)
  const posts = []
  page.context().on('request', (r) => {
    if (r.url() === appUrl + '/site/auth/login') posts.push(new URLSearchParams(r.postData()))
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const draft = page.getByLabel('Draft')
  const login = button('Sign in with SEER')
  const choice = button('Continue with School <b>SSO</b>')
  const status = page.getByRole('status')
  const choices = page.locator('.seer-choices')
  const cancel = button('Cancel sign-in')
  for (const inline of [false, true]) {
    const url = appUrl + (inline ? '/?inline' : '/')
    await page.setViewportSize({ width: inline ? 1280 : 360, height: 680 })
    await page.goto(url)
    await draft.fill('Keep this draft')
    await expect(login).toBeEnabled()
    await login.press('Enter')
    await expect(choice).toBeVisible()
    const googleButton = button('Continue with Google')
    await expect(googleButton).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    assert.match(await googleButton.evaluate((el) => getComputedStyle(el, '::before').backgroundImage), /brand\/google\.png/)
    await page.evaluate(() => window.widget.client.signIn({ mode: 'embedded' }))
    await expect(choices).toHaveCount(1)
    await expect(page.getByRole('dialog')).toHaveCount(inline ? 0 : 1)
    await expect(page.locator('iframe, .seer-choices b, input[type=password]')).toHaveCount(0)
    assert.ok(
      await choices.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth,
      ),
    )
    const before = posts.length
    if (inline) await cancel.click()
    else await page.keyboard.press('Escape')
    await expect(login).toBeFocused()
    await expect(choices).toHaveCount(0)
    assert.equal(posts.length, before)
    await page.evaluate(() => {
      window.originalOpen = window.open
      window.open = () => null
    })
    await login.click()
    await button('Continue with Google').click()
    await expect(status).toHaveText('Popup blocked. Try again.')
    await expect(button('Popup blocked. Try again.')).toBeFocused()
    assert.equal(page.url(), url)
    assert.equal(posts.length, before)
    await page.evaluate(() => {
      window.open = window.originalOpen
    })
    await button('Popup blocked. Try again.').click()
    const open = async (trigger = choice, method = 'campus') => {
      const [popup] = await Promise.all([page.context().waitForEvent('page'), trigger.click()])
      await popup.getByRole('button', { name: 'Allow' }).waitFor()
      await expect(page.locator('iframe, dialog, .seer-choices')).toHaveCount(0)
      assert.equal(await popup.evaluate(() => window.opener === null), true)
      assert.deepEqual(new URL(popup.url()).searchParams.getAll('seer_method'), [method])
      assert.equal(posts.at(-1).get('method'), method)
      assert.equal(posts.at(-1).has('mode'), false)
      assert.match(posts.at(-1).get('attempt'), /^[a-f0-9]{32}$/)
      assert.equal(page.url(), url)
      return popup
    }
    const cancelled = await open()
    const lateGrant = cancelled.url()
    await cancel.click()
    await expect(status).toHaveText('Sign-in cancelled')
    await expect(login).toBeFocused()
    // Disowning the opener can also prevent the host from closing a cross-origin window.
    // Even a grant completed in the original cookie jar must no longer be usable.
    if (!cancelled.isClosed()) await cancelled.close()
    const late = await page.context().newPage()
    await late.goto(lateGrant)
    const [rejected] = await Promise.all([
      late.waitForResponse((res) => res.url().startsWith(appUrl + '/site/auth/callback?')),
      late.getByRole('button', { name: 'Allow' }).click(),
    ])
    assert.equal(rejected.status(), 404)
    await late.close()
    assert.equal((await page.evaluate(() => window.widget.client.getSession())).status, 'anonymous')
    await login.click()
    const popup = await open()
    assert.notEqual(posts.at(-1).get('attempt'), posts.at(-2).get('attempt'))
    holdRead = Promise.withResolvers()
    await popup.getByRole('button', { name: 'Allow' }).click()
    await expect(status).toHaveText('Checking session…')
    await expect(button('Sign out of this app')).toHaveCount(0)
    holdRead.resolve()
    holdRead = undefined
    await expect(button('Sign out of this app')).toBeVisible()
    assert.equal(page.url(), url)
    assert.equal(await draft.inputValue(), 'Keep this draft')
    assert.equal(posts.length, before + 2)
    await button('Sign out of this app').click()
    await expect(login).toBeEnabled()
    const quick = button('Google')
    const google = await open(quick, 'google')
    await cancel.click()
    await expect(status).toHaveText('Sign-in cancelled')
    await expect(quick).toBeFocused()
    if (!google.isClosed()) await google.close()
    assert.equal(await draft.inputValue(), 'Keep this draft')
  }
  assert.deepEqual(idp.failures, [])
})

test('cancel while loading, reject bad lists and render only same-origin public fields', async (t) => {
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? undefined : 'chrome',
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  let reply, pending
  const posts = []
  await page.route('**/*', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (route.request().method() === 'POST') posts.push(path)
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: shell })
    if (path === '/sdk.js') return route.fulfill({ contentType: 'text/javascript', body: script })
    if (path === '/brand/google.png') return route.fulfill({ contentType: 'image/png', body: mark })
    if (path === '/style.css') return route.fulfill({ contentType: 'text/css', body: style })
    if (path === '/site/auth/connections') {
      if (pending) await pending.promise
      return route.fulfill(reply)
    }
    if (path === '/site/auth/session') return route.fulfill({ json: { status: 'anonymous' } })
    return route.abort()
  })
  await page.goto('https://app.example/')
  const login = page.getByRole('button', { name: 'Sign in with SEER' })
  const status = page.getByRole('status')
  reply = { json: { connections: entries } }
  // A framework can start and cancel sign-in while its initial session read is in flight.
  const initial = await page.evaluate(async () => {
    const { createAuth } = await import('/sdk.js')
    const client = createAuth({ basePath: '/site/auth' })
    const reading = client.getSession()
    client.signIn({ mode: 'embedded' })
    await client.cancel()
    await reading
    client.dispose()
    return client.getSnapshot()
  })
  assert.deepEqual(initial, { status: 'anonymous', user: null, phase: 'cancelled', reference: undefined })
  await page.evaluate(() => {
    document.documentElement.lang = 'zh'
  })
  await login.click()
  const dialog = page.getByRole('dialog', { name: '使用 SEER 登录' })
  await expect(dialog.getByRole('button', { name: '使用 Google 继续', exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: '使用 SEER 账户', exact: true })).toBeFocused()
  await dialog.getByRole('button', { name: '取消登录' }).click()
  await expect(login).toBeFocused()
  pending = Promise.withResolvers()
  reply = { json: { connections: [{ ...entries[0], secret: 'private' }] } }
  const received = page.waitForRequest('**/site/auth/connections')
  await login.click()
  await received
  await page.getByRole('button', { name: 'Cancel sign-in' }).click()
  await expect(login).toBeFocused()
  const completed = page.waitForResponse('**/site/auth/connections')
  pending.resolve()
  pending = null
  await completed
  assert.deepEqual(await page.evaluate(() => window.widget.client.getConnections()), [entries[0]])
  await expect(status).toHaveText('Sign-in cancelled')
  for (reply of [
    { status: 403, json: { error: 'access_denied' } },
    { status: 503, json: { error: 'private' } },
    { json: { connections: [{ id: 'qq', label: 'QQ' }] } },
    { json: { connections: [entries[0], entries[0]] } },
    { json: { connections: [{ id: 'campus', label: '' }] } },
  ]) {
    const response = page.waitForResponse('**/site/auth/connections')
    await login.click()
    await response
    await expect(status).toHaveText('Sign-in unavailable. Try again.')
    await expect(login).toBeFocused()
  }
  await expect(page.locator('iframe, dialog, .seer-choices')).toHaveCount(0)
  assert.deepEqual(posts, [])
})
