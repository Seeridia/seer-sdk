import { spawn } from 'node:child_process'
import { fixture } from './ssr-fixture.mjs'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { resolve, join } from 'node:path'
import { existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from '@playwright/test'
const root = resolve(process.argv[2] || '.')
const node = process.execPath
const port = async () => {
  const s = createServer()
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  const port = s.address().port
  await new Promise((r) => s.close(r))
  return port
}
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NUXT_TELEMETRY_DISABLED: '1', CI: '1' }
delete env.NODE_ENV
for (const group of ['next', 'nuxt']) {
  const cwd = join(root, 'examples', group)
  const tool = join(root, 'node_modules/.bin', group)
  const next = group === 'next'
  const log = []
  const capture = (chunk) => {
    log.push(chunk.toString())
    if (log.length > 20) log.shift()
  }
  const run = spawn(tool, ['build', ...(next ? ['--webpack'] : [])], { cwd, env })
  run.stdout.on('data', capture)
  run.stderr.on('data', capture)
  if ((await once(run, 'exit'))[0] !== 0) {
    console.error(log.join('').slice(-1750))
    throw Error(group + ' build failed')
  }
  console.log('PASS production build ' + group)
  const p = await port()
  const url = 'http://127.0.0.1:' + p
  const db = await fixture(await port())
  const app = spawn(
    next ? tool : node,
    next ? ['start', '--hostname', '127.0.0.1', '--port', String(p)] : ['.output/server/index.mjs'],
    {
      cwd,
      env: {
        ...env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(p),
        ...db.env,
      },
    },
  )
  app.stdout.on('data', capture)
  app.stderr.on('data', capture)
  try {
    let res
    for (let i = 0; i < 60; i++) {
      if (app.exitCode !== null) break
      try {
        res = await fetch(url + '/auth/session')
        break
      } catch {
        await wait(250)
      }
    }
    assert.equal(res?.status, 200)
    assert.deepEqual(await res.json(), { status: 'anonymous' })
    assert.match(res.headers.get('cache-control'), /no-store/)
    assert.equal((await fetch(url + '/api/me')).status, 401)
    assert.equal(
      (
        await fetch(url + '/auth/logout', {
          method: 'POST',
          headers: { origin: 'https://wrong.test' },
          body: new URLSearchParams(),
        })
      ).status,
      403,
    )
    assert.equal(
      (
        await fetch(url + '/auth/logout', {
          method: 'POST',
          headers: { origin: 'https://site.test' },
          body: new URLSearchParams(),
        })
      ).status,
      204,
    )
    await db.verify(url, next)
    const browser = await chromium.launch({
      channel: existsSync(chromium.executablePath()) ? undefined : 'chrome',
    })
    try {
      const page = await browser.newPage()
      const errors = []
      page.on('pageerror', (err) => errors.push(err.name))
      page.on('console', (msg) => {
        if (/hydration|mismatch/i.test(msg.text())) errors.push('hydration')
      })
      const session = page
        .waitForResponse((r) => r.url().endsWith('/auth/session'), { timeout: 9000 })
        .catch(() => null)
      const pageResponse = await page.goto(url)
      assert.ok((await pageResponse.text()).includes('Sign in with SEER'))
      await page.getByRole('button', { name: 'Sign in with SEER' }).waitFor({ timeout: 5000 })
      if (!next) assert.equal((await session)?.status(), 200)
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
    console.log('PASS production SSR, hydration and auth routes ' + group)
  } catch (error) {
    console.error(log.join('').slice(-1050))
    throw error
  } finally {
    // Shut down the framework's own database clients before the fixture.
    try {
      if (app.exitCode === null && app.signalCode === null) {
        const stopped = once(app, 'exit')
        const timer = setTimeout(() => app.kill('SIGKILL'), 10_000)
        try {
          app.kill('SIGTERM')
          await stopped
        } finally {
          clearTimeout(timer)
        }
      }
    } finally {
      await db.close()
    }
  }
}
