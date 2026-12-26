import assert from 'node:assert/strict'
import test from 'node:test'
import {
  admission,
  attempt,
  cookies,
  issuer,
  request,
  setup,
  subject,
} from '../packages/server/test/fixture.mjs'

// Synthetic host policy. Only an explicit issuer/subject binding can grant access.
// A group's name, a matching email or a separate recovery cookie is insufficient.
for (const bound of [false, true]) {
  test('enrollment-only never issues a community administrator session (bound=' + bound + ')', async () => {
    const identities = new Set()
    const grant = admission()
    let issued = 0
    const { login, send, auth } = setup({
      admission: grant.adapter,
      resolveUser(identity) {
        identities.add(JSON.stringify([identity.issuer, identity.subject]))
        return { status: 'review', reference: 'pending-host-review' }
      },
      authorize: () => bound,
      readSession: () => null,
      destroySession: () => {},
      createSession: () => {
        issued++
        throw Error('Unexpected host issuance')
      },
    })
    const job = await login({ attempt }, 'recovery=separate')
    await job.callback()
    const result = await send('complete', { attempt }, job.cookie)
    assert.equal(result.status, 403)
    assert.deepEqual(await result.json(), {
      status: 'review',
      reference: 'pending-host-review',
    })
    assert.deepEqual([...identities], [JSON.stringify([issuer, subject])])
    assert.equal(issued, 0)
    assert.equal((await auth.guard(request('/admin', undefined, job.cookie))).status, 401)
    assert.deepEqual(
      grant.calls.map(([action]) => action),
      ['exchange', 'release'],
    )
  })
}

test('an explicit test binding can be revoked without waiting for a cookie to expire', async () => {
  const grant = admission()
  let enabled = false
  const { login, auth } = setup({
    admission: grant.adapter,
    authorize: (s) => enabled && s.issuer === issuer && s.subject === subject,
  })
  assert.equal((await (await login()).callback()).status, 403)
  enabled = true
  const req = request('/admin', undefined, cookies(await (await login()).callback()))
  assert.equal((await auth.guard(req)).subject, subject)
  enabled = false
  assert.equal((await auth.guard(req)).status, 403)
  assert.equal(await auth.getSession(req), null)
  enabled = true
  // This object is read by the bound adapter on every request.
  grant.grant.expiresAt = Date.now() - 1
  assert.equal((await auth.guard(req)).status, 403)
  assert.equal((await auth.guard(req)).status, 401)
})
