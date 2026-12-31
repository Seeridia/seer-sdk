import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { after, before, test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { build } from 'esbuild'

let server, origin, browser

before(
  async () => {
    const { outputFiles } = await build({
      absWorkingDir: import.meta.dirname,
      entryPoints: ['vue.js'],
      bundle: true,
      write: false,
      define: { 'process.env.NODE_ENV': '"production"' },
    })
    server = spawn(process.env.PYTHON || 'python3', ['-B', 'fastapi_server.py'], {
      cwd: import.meta.dirname,
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    origin = await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.stdin.once('error', reject)
      server.once('exit', () => reject(new Error('FastAPI exited before startup')))
      createInterface({ input: server.stdout }).once('line', resolve)
      server.stdin.end(outputFiles[0].contents)
    })
    browser = await chromium.launch(process.platform === 'darwin' ? { channel: 'chrome' } : {})
  },
  { timeout: 30000 },
)

after(async () => {
  server?.kill()
  await browser?.close()
})

const button = (page, name) => page.getByRole('button', { name, exact: true })
const response = (page, path, status) =>
  page.waitForResponse((r) => r.url() === origin + path && r.status() === status)

async function get(page, path, status) {
  const res = await page.request.get(path, { maxRedirects: 0 })
  assert.equal(res.status(), status)
  assert.equal(res.headers()['cache-control'], 'private, no-store')
  return res.json()
}

async function anonymous(page) {
  assert.deepEqual(await get(page, '/auth/session', 200), { status: 'anonymous' })
  assert.deepEqual(await get(page, '/api/me', 401), { error: 'unauthorized' })
}

async function retryPickup(page, attempt) {
  return page.evaluate(async (attempt) => {
    const res = await fetch('/auth/complete', {
      method: 'POST',
      body: new URLSearchParams({ attempt }),
    })
    return [res.status, await res.json()]
  }, attempt)
}

async function signedIn(page) {
  await expect(button(page, 'Sign out of this app')).toBeVisible()
  await expect(page.getByRole('main')).toContainText('Test User')
  const session = await get(page, '/auth/session', 200)
  assert.equal(session.status, 'authenticated')
  assert.equal(session.user.username, 'test-user')
  assert.equal(session.user.displayName, 'Test User')
  assert.ok(!('email' in session.user))
  assert.ok(session.user.id && session.user.id !== 'private-subject')
  assert.deepEqual(await get(page, '/api/me', 200), {
    id: session.user.id,
    displayName: session.user.displayName,
  })
  return session
}

async function openApp(t, mode) {
  const context = await browser.newContext({ baseURL: origin })
  t.after(() => context.close())
  context.setDefaultTimeout(10000)
  const page = await context.newPage()
  await page.goto('/vue?mode=' + mode)
  await expect(button(page, 'Sign in with SEER')).toBeVisible()
  await anonymous(page)
  return page
}

async function popupLogin(t) {
  const page = await openApp(t, 'popup')
  const [popup, pending] = await Promise.all([
    page.context().waitForEvent('page'),
    response(page, '/auth/complete', 202),
    button(page, 'Sign in with SEER').click(),
  ])
  await expect(button(popup, 'Allow')).toBeVisible()
  assert.equal(new URL(popup.url()).hostname, 'localhost')
  assert.deepEqual(await pending.json(), { status: 'pending' })
  const attempt = new URLSearchParams(pending.request().postData()).get('attempt')
  assert.match(attempt, /^[a-f0-9]{32}$/)
  return { page, popup, attempt }
}

test('Vue redirect signs in a GitHub user without email and logs out of FastAPI', async (t) => {
  const page = await openApp(t, 'redirect')
  await button(page, 'Sign in with SEER').click()
  await button(page, 'Allow').click()
  await expect(page).toHaveURL(origin + '/vue?mode=redirect#profile')
  await signedIn(page)
  await Promise.all([response(page, '/auth/logout', 204), button(page, 'Sign out of this app').click()])
  await expect(button(page, 'Sign in with SEER')).toBeVisible()
  await anonymous(page)
})

test('FastAPI popup signals ready only, then Vue claims the result and rereads the session', async (t) => {
  const { page, popup, attempt } = await popupLogin(t)
  await page.evaluate((id) => {
    window.notices = []
    const channel = new BroadcastChannel('seer.auth.' + id)
    channel.onmessage = ({ data }) => window.notices.push(data)
  }, attempt)
  const [complete, refresh] = await Promise.all([
    response(page, '/auth/complete', 200),
    response(page, '/auth/session', 200),
    popup.waitForEvent('close'),
    button(popup, 'Allow').click(),
  ])
  await expect.poll(() => page.evaluate(() => window.notices)).toEqual([{ type: 'ready' }])
  const session = await signedIn(page)
  assert.deepEqual(await complete.json(), session)
  assert.deepEqual(await refresh.json(), session)
  assert.deepEqual(await retryPickup(page, attempt), [404, { error: 'attempt_expired' }])
  await expect(page).toHaveURL(origin + '/vue?mode=popup')
})

test('Vue picks Google in the embedded chooser and FastAPI confirms the popup without a frame', async (t) => {
  const page = await openApp(t, 'embedded')
  await button(page, 'Sign in with SEER').click()
  const [popup] = await Promise.all([
    page.context().waitForEvent('page'),
    button(page, 'Continue with Google').click(),
  ])
  await expect(button(popup, 'Allow')).toBeVisible()
  assert.equal(new URL(popup.url()).searchParams.get('seer_method'), 'google')
  assert.equal(await page.locator('iframe,dialog').count(), 0)
  await Promise.all([
    response(page, '/auth/complete', 200),
    response(page, '/auth/session', 200),
    button(popup, 'Allow').click(),
  ])
  await signedIn(page)
  await expect(page).toHaveURL(origin + '/vue?mode=embedded')
})

test('issuer denial reaches Vue as access_denied and leaves the API protected', async (t) => {
  const { page, popup } = await popupLogin(t)
  const [denied] = await Promise.all([
    response(page, '/auth/complete', 403),
    button(popup, 'Deny').click(),
  ])
  assert.deepEqual(await denied.json(), { error: 'access_denied' })
  await expect(page.getByRole('status')).toHaveText('Access to this app was not granted.')
  await anonymous(page)
})

test('Vue cancellation invalidates even a late successful authorization', async (t) => {
  const { page, popup, attempt } = await popupLogin(t)
  const authorization = popup.url()
  await Promise.all([response(page, '/auth/cancel', 204), button(page, 'Cancel sign-in').click()])
  await expect(page.getByRole('status')).toHaveText('Sign-in cancelled')
  assert.deepEqual(await retryPickup(page, attempt), [409, { error: 'cancelled' }])

  // A cross-origin popup can outlive cancellation. Finish the same grant in this cookie jar.
  const late = await page.context().newPage()
  await late.goto(authorization)
  const [callback] = await Promise.all([
    late.waitForResponse((r) => r.url().startsWith(origin + '/auth/callback?')),
    button(late, 'Allow').click(),
  ])
  assert.equal(callback.status(), 404)
  await expect(late.getByRole('main')).toContainText('attempt_expired')
  await anonymous(page)
})
