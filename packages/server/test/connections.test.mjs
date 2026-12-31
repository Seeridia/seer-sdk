import assert from 'node:assert/strict'
import test from 'node:test'
import { attempt, setup } from './fixture.mjs'

const connections = [
  { id: 'github', label: 'GitHub' },
  { id: 'google', label: 'Google' },
  { id: 'campus', label: 'Campus SSO' },
  { id: 'a' + '-1'.repeat(15) + '0', label: 'School' },
]

test('connections use the configured client, project public fields and recheck each shortcut', async () => {
  const { auth, send, settings, login, failures } = setup()
  settings.connections = () =>
    Response.json({
      connections: connections.map((row) => ({ ...row, providerId: 'private' })),
      secret: 'private',
    })
  const response = await send('connections', undefined, 'unrelated=cookie')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await response.json(), { connections })
  assert.deepEqual(await auth.getConnections(), connections)
  assert.equal((await send('connections?client_id=other')).status, 400)
  assert.equal((await send('connections', {})).status, 405)
  for (const { id } of connections) {
    const job = await login({ method: id })
    assert.deepEqual(job.params.getAll('seer_method'), [id])
    assert.equal((await job.callback()).status, 303)
  }
  settings.connections = () => Response.json({ connections: [] })
  for (const method of ['github', 'campus', 'other']) {
    const rejected = await send('login', { method })
    assert.equal(rejected.status, 400)
    assert.equal(rejected.headers.has('set-cookie'), false)
  }
  assert.deepEqual(failures, [])
})

test('only the legacy 404 allows GitHub without discovery and preserves the original frame', async () => {
  const { send, login, settings } = setup({ frameOrigin: 'https://frame.example' })
  assert.deepEqual(await (await send('connections')).json(), { connections: [] })
  assert.equal((await login({ method: 'github' })).params.get('seer_method'), 'github')
  assert.equal((await send('login', { method: 'google' })).status, 400)
  settings.connections = () => new Response('private', { status: 403 })
  assert.equal((await send('connections')).status, 403)
  assert.equal((await send('login', { method: 'github' })).status, 403)
  assert.equal((await login({ method: 'passkey' })).params.get('seer_method'), 'passkey')
  assert.equal((await login({ mode: 'embedded', attempt })).params.has('seer_method'), false)
  assert.equal((await send('login', { mode: 'embedded', attempt, method: 'google' })).status, 400)
})

test('invalid shortcuts, redirects and malformed or duplicate entries never become choices', async () => {
  const { send, settings, calls } = setup()
  for (const method of ['', 'qq', 'email', 'password', '9a', 'Google', 'a\n', 'a'.repeat(33), 'a/b']) {
    assert.equal((await send('login', { method })).status, 400)
  }
  for (const reply of [
    () => Response.redirect('https://other.example'),
    () => new Response('private', { status: 500 }),
    ...[
      null,
      [null],
      [connections[1], connections[1]],
      [{ id: 'passkey', label: 'fake' }],
      [{ id: 'campus', label: ' ' }],
      [{ id: 'a/b', label: 'fake' }],
    ].map((items) => () => Response.json({ connections: items })),
  ]) {
    settings.connections = reply
    for (const response of [await send('connections'), await send('login', { method: 'campus' })]) {
      assert.equal(response.status, 503)
      assert.deepEqual(await response.json(), { error: 'verification_unavailable' })
    }
  }
  assert.equal(calls.discovery, 0)
})
