import { createAdmission } from '@seeridia/authority-admission'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'node:https'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('mutual TLS verifies online, denies invalid admission and acks after cleanup', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'seer-admission-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-nodes',
      '-newkey',
      'rsa:2048',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      'key',
      '-out',
      'cert',
    ],
    { cwd, stdio: 'ignore' },
  )
  const cert = readFileSync(join(cwd, 'cert')),
    key = readFileSync(join(cwd, 'key')),
    accessId = 'acc_example001'
  const serviceKey = randomUUID()
  const log = []
  let mode = 'normal'
  const server = createServer(
    { cert, key, ca: cert, requestCert: true, rejectUnauthorized: true },
    async (req, res) => {
      assert.ok(req.socket.authorized && req.headers.authorization === 'Bearer ' + serviceKey)
      let input = ''
      for await (const chunk of req) input += chunk
      const body = JSON.parse(input)
      const action = body.action || req.url.split('/').at(-1)
      log.push(action)
      if (mode === 'denied') return res.writeHead(403).end()
      if (mode === 'offline') return res.writeHead(503).end()
      if (action === 'release' || action === 'ack') return res.writeHead(204).end()
      res.writeHead(action === 'exchange' ? 201 : 200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify(
          action === 'claim'
            ? { items: [{ id: randomUUID(), lease: randomUUID(), accessId }] }
            : {
                accessId: mode === 'mismatch' ? accessId + 'x' : accessId,
                expiresAt: new Date(Date.now() + 30000).toISOString(),
                maxAgeSeconds: 0,
              },
        ),
      )
    },
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const admission = createAdmission({
    serviceOrigin: 'https://127.0.0.1:' + server.address().port,
    cert,
    key,
    ca: cert,
    serviceKey,
  })
  const grant = await admission.exchange({ idToken: randomUUID() })
  assert.equal(grant.accessId, accessId)
  assert.ok(await admission.check(grant))
  assert.equal(
    await admission.drainNotices(async (id) => {
      assert.equal(id, accessId)
      log.push('done')
    }),
    1,
  )
  await assert.rejects(
    admission.drainNotices(async () => {
      throw Error('busy')
    }),
  )
  await admission.release(grant)
  assert.deepEqual(log, ['exchange', 'check', 'claim', 'done', 'ack', 'claim', 'release'])
  mode = 'denied'
  assert.equal(await admission.check(grant), null)
  for (mode of ['mismatch', 'offline'])
    await assert.rejects(admission.check(grant), /verification_unavailable/)
})
