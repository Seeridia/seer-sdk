import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { Pool } from 'pg'
import { trackDisconnects } from '../packages/server/test/pool.mjs'
import EmbeddedPostgres from 'embedded-postgres'
import { createPostgresStore } from '@seeridia/authority-server'
import { appUrl, clientId, clientSecret, issuer, setup, cookies } from '../packages/server/test/fixture.mjs'
import assert from 'node:assert/strict'

export async function fixture(port) {
  const dir = await mkdtemp(join(tmpdir(), 'seer-ssr-'))
  const password = randomUUID()
  const db = new EmbeddedPostgres({
    autoRehydrateSymlinks: true,
    databaseDir: join(dir, 'cluster'),
    port,
    user: 'app',
    password,
    persistent: false,
    postgresFlags: ['-h', '127.0.0.1'],
    onLog() {},
    onError() {},
  })
  const connectionString = 'postgres://app:' + password + '@127.0.0.1:' + port + '/postgres'
  const pool = new Pool({ connectionString })
  const closePool = trackDisconnects(pool)
  let active = false
  async function close() {
    await closePool()
    if (active) await db.stop()
    await rm(dir, { recursive: true, force: true })
  }
  try {
    await db.initialise()
    await db.start()
    active = true
    const store = createPostgresStore(pool)
    await store.setup()
    async function sign(name) {
      const f = setup({ store, scopes: ['profile'] })
      f.settings.user.name = name
      f.settings.claims.sub = f.settings.user.sub = randomUUID()
      const flow = await f.login()
      const result = await flow.callback()
      assert.equal(result.status, 303)
      assert.ok(result.headers.getSetCookie().length >= 2)
      return cookies(result)
    }
    const a = await sign('Reader Alpha'),
      b = await sign('Reader Beta')
    async function verify(url, ssr) {
      for (const [cookie, name, other] of [
        [a, 'Reader Alpha', 'Reader Beta'],
        [b, 'Reader Beta', 'Reader Alpha'],
      ]) {
        const headers = { cookie }
        const user = await fetch(url + '/api/me', { headers })
        assert.equal(user.status, 200)
        assert.equal((await user.json()).displayName, name)
        assert.equal((await (await fetch(url + '/auth/session', { headers })).json()).user.displayName, name)
        if (ssr) {
          const html = await (await fetch(url, { headers })).text()
          assert.ok(html.includes(name) && !html.includes(other))
        }
      }
      const ended = await fetch(url + '/auth/logout', {
        method: 'POST',
        body: new URLSearchParams(),
        headers: { cookie: a, origin: appUrl },
      })
      assert.equal(ended.status, 204)
      assert.equal((await fetch(url + '/api/me', { headers: { cookie: a } })).status, 401)
      assert.equal((await fetch(url + '/api/me', { headers: { cookie: b } })).status, 200)
    }
    return {
      env: {
        SEER_APP_URL: appUrl,
        SEER_ISSUER: issuer,
        SEER_CLIENT_ID: clientId,
        SEER_CLIENT_SECRET: clientSecret,
        DATABASE_URL: connectionString,
      },
      close,
      verify,
    }
  } catch (error) {
    await close()
    throw error
  }
}
