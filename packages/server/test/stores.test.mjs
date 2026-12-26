import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import EmbeddedPostgres from 'embedded-postgres'
import { Pool } from 'pg'
import { createClient } from 'redis'
import {
  createAuth,
  createMemoryStore,
  createPostgresStore,
  createRedisStore,
} from '@seeridia/authority-server'
import { attempt, cookies, provider, request, subject } from './fixture.mjs'

async function contract(store, second = store) {
  const key = randomUUID()
  const future = Date.now() + 10000
  assert.equal(await store.read(key), null)
  const clients = [store, second, store, second]
  const race = (expected, value) =>
    Promise.all(clients.map((client) => client.compareAndSet(key, expected, value, future)))
  assert.equal((await race(null, 'open')).filter(Boolean).length, 1)
  assert.equal((await race('open', 'consumed')).filter(Boolean).length, 1)
  assert.equal(await second.read(key), 'consumed')
  assert.equal((await race('consumed', null)).filter(Boolean).length, 1)
  assert.equal(await store.compareAndSet(key, null, 'stale', Date.now() - 1000), true)
  assert.equal(await second.read(key), null)
  assert.equal(await second.compareAndSet(key, 'stale', 'bad', future), false)
  assert.equal(await second.compareAndSet(key, null, 'fresh', future), true)

  const { options, callback, calls } = provider()
  const a = createAuth({ ...options, store })
  const b = createAuth({ ...options, store: second })
  const start = await a.handle(request('/auth/login', { attempt }))
  const proof = cookies(start)
  const url = callback(start.headers.get('location'))
  const jobs = await Promise.all([a, b].map((auth) => auth.handle(request(url, undefined, proof))))
  assert.equal(jobs.filter((job) => job.status === 200).length, 1)
  assert.equal(calls.token, 1)
  const results = await Promise.all(
    [a, b].map((auth) => auth.handle(request('/auth/complete', { attempt }, proof))),
  )
  assert.equal(results.filter((r) => r.status === 200).length, 1)
  const cookie = cookies(results.find((r) => r.ok))
  const req = request('/private', undefined, cookie)
  assert.equal((await b.getSession(req)).subject, subject)
  assert.equal((await a.handle(request('/auth/logout', {}, cookie))).status, 204)
  assert.equal(await b.getSession(req), null)
}

test('memory CAS and two independent auth instances', () => contract(createMemoryStore()))

async function isolated(t) {
  const dir = await mkdtemp(join(tmpdir(), 'seer-store-'))
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  return { port, dir, cleanup: () => rm(dir, { recursive: true, force: true }) }
}

test('PostgreSQL CAS, TTL, pruning and two auth instances', async (t) => {
  const { dir, port, cleanup } = await isolated(t)
  const password = randomUUID()
  const db = new EmbeddedPostgres({
    autoRehydrateSymlinks: true,
    databaseDir: join(dir, 'data'),
    port,
    user: 'postgres',
    password,
    persistent: false,
    postgresFlags: ['-h', '127.0.0.1'],
    onLog() {},
    onError() {},
  })
  const pool = new Pool({
    host: '127.0.0.1',
    port,
    user: 'postgres',
    password,
    database: 'postgres',
    ssl: false,
  })
  // pg-pool can resolve end() after scheduling client.end(), before the
  // sockets have closed. Stopping Postgres then races the final disconnect.
  const disconnects = []
  pool.on('connect', (client) => {
    disconnects.push(new Promise((resolve) => client.once('end', resolve)))
  })
  let started = false
  try {
    await db.initialise()
    await db.start()
    started = true
    const store = createPostgresStore(pool)
    await store.setup()
    await store.setup()
    await contract(store, createPostgresStore(pool))
    await store.compareAndSet('expired', null, 'v', Date.now() - 1000)
    assert.equal(await store.prune(), 1)
  } finally {
    await pool.end()
    await Promise.all(disconnects)
    if (started) await db.stop()
    await cleanup()
  }
})

const binary = process.env.SEER_TEST_REDIS_SERVER || 'redis-server'
const redisAvailable = spawnSync(binary, ['--version'], { stdio: 'ignore' }).status === 0
test(
  'Redis CAS, TTL and two auth instances',
  { skip: !redisAvailable && 'Set SEER_TEST_REDIS_SERVER to an isolated redis-server executable' },
  async (t) => {
    const { dir, port, cleanup } = await isolated(t)
    const password = randomUUID()
    const child = spawn(
      binary,
      [
        '--bind',
        '127.0.0.1',
        '--port',
        String(port),
        '--dir',
        dir,
        '--requirepass',
        password,
        '--save',
        '',
        '--appendonly',
        'no',
      ],
      { stdio: 'ignore' },
    )
    const clients = [0, 1].map(() =>
      createClient({
        password,
        socket: { host: '127.0.0.1', port, reconnectStrategy: (retries) => (retries < 30 ? 40 : false) },
      }).on('error', () => {}),
    )
    try {
      await delay(50)
      await Promise.all(clients.map((client) => client.connect()))
      await contract(...clients.map((client) => createRedisStore(client)))
    } finally {
      for (const client of clients) if (client.isOpen) client.destroy()
      if (child.exitCode === null && child.signalCode === null) {
        const exit = once(child, 'exit')
        child.kill('SIGTERM')
        await exit
      }
      await cleanup()
    }
  },
)
