import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { once } from 'node:events'
import { randomBytes } from 'node:crypto'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { createManagement, managementOperations, ManagementError } from '@seeridia/authority-management'

const token = 'seer_pat_' + randomBytes(32).toString('base64url')
const secret = randomBytes(24).toString('hex')
const tlsEnv = ['SEER_CLIENT_CERT_FILE', 'SEER_CLIENT_KEY_FILE', 'SEER_CA_FILE']
// This test worker must never read a developer's private TLS configuration.
for (const name of tlsEnv) delete process.env[name]
const scenario = { clientId: 'blog', userId: 'u1', network: 'private', proof: 'verified' }
const book = {
  rules: [{ id: 'read', name: 'Readers', effect: 'allow', include: ['set:team'], require: [], exclude: [] }],
  sets: [{ id: 'team', name: 'Team', members: ['group:staff'] }],
  apps: [
    {
      clientId: 'blog',
      minutes: 60,
      fallback: false,
      privateNetwork: true,
      mfa: true,
      order: ['read'],
      origins: ['https://blog.example'],
    },
  ],
}
const tests = [{ id: 'test1', name: 'Team access', ...scenario, expected: 'allow' }]
const app = {
  application: 'blog',
  name: 'Blog',
  redirectUris: ['https://blog.example/auth/callback'],
  scopes: ['openid'],
}
const search = { limit: 10, cursor: 'after_5', q: 'A & B' }
const key = 'sample_key_12345678'
const change = { preview: true, idempotencyKey: key, version: 4 }
const create = { preview: true, idempotencyKey: key }
const member = { key: 'staff', userId: 'u1' }
const audit = {
  ...search,
  actor: 'u1',
  target: 'blog',
  operationId: 'op1',
  action: 'client.create',
  decision: 'allowed',
  since: '2026-01-01T00:00:00Z',
  until: '2026-02-01T00:00:00Z',
}
// Expected wire requests are independent of the SDK's route declarations.
// [operation, method, path, path parameters, query or JSON body, write controls]
const cases = [
  ['getIdentity', 'GET', '/me'],
  ['getPermissions', 'GET', '/me/permissions'],
  ['listApps', 'GET', '/apps', {}, search],
  ['getApp', 'GET', '/apps/blog', { id: 'blog' }],
  ['createApp', 'POST', '/apps', {}, app, create],
  ['updateApp', 'PATCH', '/apps/blog', { id: 'blog' }, { enabled: false }, change],
  [
    'updateAppOrigins',
    'PUT',
    '/apps/blog/origins',
    { id: 'blog' },
    { origins: ['https://blog.example'], testVersion: 2 },
    { ...change, version: 9 },
  ],
  ['rotateAppSecret', 'POST', '/apps/blog/rotate-secret', { id: 'blog' }, undefined, change],
  ['listAppSessions', 'GET', '/apps/blog/sessions', { id: 'blog' }, { limit: 10, cursor: 'ref_1' }],
  [
    'revokeAppSession',
    'DELETE',
    '/apps/blog/sessions/ref_2',
    { id: 'blog', sessionId: 'ref_2' },
    undefined,
    { ...change, version: 12 },
  ],
  ['deleteApp', 'DELETE', '/apps/blog', { id: 'blog' }, undefined, change],
  [
    'listUsers',
    'GET',
    '/users',
    {},
    {
      ...search,
      status: 'active',
      group: 'staff',
      role: 'member',
      mfa: 'enabled',
      sessions: 'active',
      since: '2026-01-01T00:00:00Z',
    },
  ],
  ['getUser', 'GET', '/users/u1', { id: 'u1' }],
  [
    'updateUser',
    'PATCH',
    '/users/u1',
    { id: 'u1' },
    { status: 'disabled', reasonCode: 'security_review' },
    change,
  ],
  [
    'updateRole',
    'PATCH',
    '/users/u1/role',
    { id: 'u1' },
    { role: 'authority_admin', granted: false },
    change,
  ],
  ['replaceGroups', 'PUT', '/users/u1/groups', { id: 'u1' }, { groups: ['staff'] }, change],
  ['listGroups', 'GET', '/groups', {}, search],
  ['getGroup', 'GET', '/groups/staff', { key: 'staff' }],
  ['createGroup', 'POST', '/groups', {}, { key: 'staff', name: 'Staff' }, create],
  ['updateGroup', 'PATCH', '/groups/staff', { key: 'staff' }, { name: 'Editors' }, change],
  ['listMembers', 'GET', '/groups/staff/members', { key: 'staff' }, { limit: 25 }],
  ['addMember', 'PUT', '/groups/staff/members/u1', member, undefined, change],
  ['removeMember', 'DELETE', '/groups/staff/members/u1', member, undefined, change],
  ['listSessions', 'GET', '/users/u1/sessions', { id: 'u1' }, { cursor: 'dev_2' }],
  ['revokeSessions', 'DELETE', '/users/u1/sessions', { id: 'u1' }, undefined, change],
  ['revokeSession', 'DELETE', '/users/u1/sessions/dev_1', { id: 'u1', deviceId: 'dev_1' }, undefined, change],
  ['getPolicies', 'GET', '/policies'],
  ['publishPolicies', 'PUT', '/policies', {}, { book, testVersion: 2 }, change],
  ['updateTests', 'PUT', '/policies/tests', {}, { tests }, { ...change, version: 2 }],
  ['simulateAccess', 'POST', '/policies/simulate', {}, scenario],
  ['explainAccess', 'POST', '/policies/explain', {}, scenario],
  ['listAuditEvents', 'GET', '/audit-events', {}, audit],
  ['getSettings', 'GET', '/settings'],
  ['updateSettings', 'PATCH', '/settings', {}, { defaultMethod: 'securityKey' }, change],
  ['getOperation', 'GET', '/operations/op1', { id: 'op1' }],
]
const inputFor = ([, , , path, fields, control]) => ({ ...path, ...fields, ...control })
const snake = (name) => name.replace(/[A-Z]/g, (s) => '_' + s.toLowerCase())
const pending = { state: 'pending', operationId: 'op1', requestId: 'r1', expiresAt: '2026-01-01T00:10:00Z' }
const preview = { preview: true, action: 'sample', target: 'blog', version: 4, requiresConfirmation: true }
const at = '2026-01-01T00:00:00Z'
const until = pending.expiresAt
const identity = {
  id: 'u1',
  name: 'Admin',
  tokenId: 't1',
  scopes: ['apps:read', 'sessions:read', 'sessions:revoke'],
  apps: ['blog'],
  mode: 'confirm',
  expiresAt: null,
}
const restrictions = {
  privateNetwork: true,
  networks: ['office'],
  alwaysConfirm: ['apps:rotate', 'users:roles', 'settings:write'],
}
const summary = { id: 'blog', name: 'Blog', application: 'blog', enabled: true, version: 4 }
const detail = {
  ...summary,
  listed: true,
  private: false,
  group: null,
  purpose: 'reader',
  scopes: ['openid'],
  redirectUris: app.redirectUris,
  delivery: 'ready',
}
const session = { id: 'ref_2', userId: 'u1', version: 12, verified: false, at, until }
const user = {
  id: 'u1',
  name: 'Reader',
  status: 'active',
  version: 4,
  groups: ['staff'],
  admin: false,
  mfa: true,
  email: null,
  username: null,
  emailVerified: false,
  activeSessions: 1,
  lastLoginAt: null,
  createdAt: at,
}
const group = {
  key: 'staff',
  name: 'Staff',
  version: 4,
  members: 1,
  clients: [{ id: 'blog', name: 'Blog', enabled: true }],
}
const decision = {
  version: 4,
  verdict: 'unknown',
  reason: 'unknown',
  trace: [{ name: 'read', result: 'unknown' }],
}
const event = {
  id: 'a1',
  at,
  action: 'api.get-app',
  decision: 'allowed',
  reason: 'success',
  tokenId: 't1',
  source: 'MCP',
  requestId: 'r1',
  actor: 'u1',
  actorName: 'Admin',
  target: 'blog',
  targetName: 'Blog',
  resource: null,
  resourceName: null,
  operationId: null,
}
const policies = { book, version: 4, testVersion: 2, tests }
const operation = {
  operationId: 'op1',
  state: 'pending',
  action: 'client.rotate',
  target: 'blog',
  expiresAt: until,
  result: null,
}
const counted = (item) => ({ items: [item], total: 1, nextCursor: null })
const reads = {
  getIdentity: identity,
  getPermissions: { ...identity, restrictions },
  listApps: { items: [summary], nextCursor: null },
  getApp: { ...detail, environment: 'production' },
  listAppSessions: { items: [session], nextCursor: null },
  listUsers: counted(user),
  getUser: user,
  listGroups: counted(group),
  getGroup: group,
  listMembers: counted(user),
  listSessions: {
    ...counted({ id: 'dev_1', label: 'Browser', current: false, createdAt: at, expiresAt: until }),
    version: 4,
  },
  getPolicies: policies,
  simulateAccess: decision,
  explainAccess: decision,
  listAuditEvents: counted(event),
  getSettings: { version: 4, defaultMethod: 'otp', privateNetwork: true, allowPermanentTokens: false },
  getOperation: operation,
}
function expected(row) {
  if (!row[5]) return reads[row[0]]
  return { ...preview, action: row[0], version: row[5].version ?? null }
}

// Examples are independent of the generated schema. Each write can be previewed,
// await its owner or finish with a receipt specific to that action.
const completion = {
  createApp: [201, { clientId: 'blog', version: 1, enabled: false, delivery: 'pending' }],
  updateApp: [200, { version: 5, enabled: false }],
  updateAppOrigins: [200, { version: 10, affected: 1 }],
  rotateAppSecret: [202, { clientId: 'blog', version: 5, delivery: 'pending' }],
  revokeAppSession: [200, {}],
  deleteApp: [200, { id: 'blog', deleted: true }],
  updateUser: [200, { version: 5, status: 'disabled', applicationLogout: 'unconfirmed' }],
  updateRole: [200, { version: 5 }],
  replaceGroups: [200, { version: 5, groups: ['staff'] }],
  createGroup: [201, { key: 'staff', version: 1 }],
  updateGroup: [200, { key: 'staff', version: 5 }],
  addMember: [200, {}],
  removeMember: [200, {}],
  revokeSessions: [202, { version: 5, applicationLogout: 'unconfirmed' }],
  revokeSession: [202, { version: 5, applicationLogout: 'unconfirmed' }],
  publishPolicies: [200, { version: 5, affected: 1 }],
  updateTests: [200, { version: 5 }],
  updateSettings: [200, { version: 5, defaultMethod: 'securityKey' }],
}
function responseSamples() {
  const samples = []
  function add(name, input, status, body, field) {
    const missing = { ...body }
    delete missing[field]
    samples.push(
      { name, input, status, body, result: body },
      { name, input, status, body: missing, result: 'invalid_response' },
      { name, input, status, body: { ...body, [field]: { wrong: true } }, result: 'invalid_response' },
    )
  }
  for (const row of cases) {
    const [name] = row
    const input = inputFor(row)
    const body = expected(row)
    add(name, input, 200, body, row[5] ? 'requiresConfirmation' : Object.keys(body)[0])
    if (!row[5]) continue
    const apply = { ...input, preview: false }
    add(name, apply, 202, pending, 'expiresAt')
    const [status, fields] = completion[name]
    add(
      name,
      apply,
      status,
      { operationId: 'op1', requestId: 'r1', ...fields },
      Object.keys(fields).at(-1) ?? 'requestId',
    )
  }
  add('getApp', { id: 'blog' }, 200, { ...reads.getApp, scopes: null }, 'environment')
  add(
    'updateUser',
    { id: 'u1', version: 4, status: 'active', reasonCode: 'restored' },
    200,
    { operationId: 'op1', requestId: 'r1', status: 'active', version: 5 },
    'version',
  )
  for (const [name, input, status, body] of [
    ['listApps', {}, 200, { nextCursor: null }],
    ['listApps', {}, 200, { items: [{ ...summary, enabled: 1 }], nextCursor: null }],
    ['getPolicies', {}, 200, { book, tests, testVersion: 2 }],
    ['getPolicies', {}, 200, { ...policies, testVersion: true }],
    ['getPolicies', {}, 200, { ...policies, tests: [{ ...tests[0], expected: 'unknown' }] }],
    ['getApp', { id: 'blog' }, 200, { ...reads.getApp, purpose: 'unknown' }],
    ['getIdentity', {}, 201, identity],
    ['getIdentity', {}, 200, { ...identity, scopes: ['bad:scope'] }],
    ['getIdentity', {}, 200, { ...identity, apps: [42] }],
    ['rotateAppSecret', { id: 'blog', version: 4 }, 202, { ...pending, ...completion.rotateAppSecret[1] }],
    ['rotateAppSecret', { id: 'blog', version: 4, preview: true }, 202, pending],
    [
      'createApp',
      app,
      201,
      { ...completion.createApp[1], requestId: 'r1', operationId: 'op1', enabled: true },
    ],
    ['getOperation', { id: 'op1' }, 200, { ...operation, result: [] }],
  ])
    samples.push({ name, input, status, body, result: 'invalid_response' })
  return samples
}

for (const python of [false, true]) {
  test(
    (python ? 'Python management' : 'TypeScript management') +
      ' checks all read, preview, pending and completed response shapes',
    { skip: python && !process.env.PYTHON },
    async (t) => {
      const api = await fixture(t)
      const samples = responseSamples()
      let position = 0
      api.respond = (res) => {
        const { status, body } = samples[position++]
        res.writeHead(status).end(JSON.stringify(body))
      }
      if (python) {
        const results = await pythonCalls(
          api,
          samples.map(({ name, input }) => [name, input]),
        )
        samples.forEach(({ name, result }, i) => assert.deepEqual(results[i], result, name + ' sample ' + i))
      } else {
        for (const { name, input, result } of samples) {
          const call = api.sdk[name](input)
          if (result === 'invalid_response')
            await assert.rejects(call, { code: result }, name + ' sample ' + position)
          else assert.deepEqual(await call, result, name + ' sample ' + position)
        }
      }
      assert.equal(position, samples.length)
    },
  )
}
function clean(value) {
  const output = JSON.stringify(value)
  assert.ok(!output.includes(token) && !output.includes(secret), 'Sensitive data was exposed')
  assert.ok(
    !/seer-management-tls-|-----BEGIN [^-]*(CERTIFICATE|PRIVATE KEY)/.test(output),
    'TLS data was exposed',
  )
}

// Distinct server and client trust anchors, plus a valid but untrusted client.
function tlsFiles(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'seer-management-tls-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const file = (name) => join(cwd, name)
  for (const name of ['server', 'client', 'other']) {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-nodes',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-days',
        '1',
        '-subj',
        '/CN=' + name,
        '-addext',
        name === 'server' ? 'subjectAltName=IP:127.0.0.1' : 'extendedKeyUsage=clientAuth',
        '-keyout',
        name + '.key',
        '-out',
        name + '.pem',
      ],
      { cwd, stdio: 'ignore' },
    )
  }
  writeFileSync(file('invalid.pem'), 'invalid-test-material')
  const ca = { SEER_CA_FILE: file('server.pem') }
  const client = { SEER_CLIENT_CERT_FILE: file('client.pem'), SEER_CLIENT_KEY_FILE: file('client.key') }
  return {
    server: {
      key: readFileSync(file('server.key')),
      cert: readFileSync(ca.SEER_CA_FILE),
      ca: readFileSync(client.SEER_CLIENT_CERT_FILE),
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
    },
    files: { ...ca, ...client },
    ca,
    client,
    wrong: { ...ca, SEER_CLIENT_CERT_FILE: file('other.pem'), SEER_CLIENT_KEY_FILE: file('other.key') },
    invalid: [
      { SEER_CLIENT_CERT_FILE: client.SEER_CLIENT_CERT_FILE },
      { SEER_CLIENT_KEY_FILE: client.SEER_CLIENT_KEY_FILE },
      { ...client, SEER_CLIENT_KEY_FILE: file('other.key') },
      { ...client, SEER_CLIENT_CERT_FILE: file('missing.pem') },
      { ...client, SEER_CLIENT_KEY_FILE: file('invalid.pem') },
      { SEER_CA_FILE: file('invalid.pem') },
      { SEER_CA_FILE: '' },
    ],
  }
}

function tlsClient(url, files, timeoutMs) {
  Object.assign(process.env, files)
  try {
    return createManagement({ url, token, timeoutMs })
  } finally {
    for (const name of tlsEnv) delete process.env[name]
  }
}

async function fixture(t, tls) {
  const requests = []
  const api = { requests }
  const handle = async (req, res) => {
    if (tls?.requestCert) assert.equal(req.socket.authorized, true)
    let raw = ''
    for await (const chunk of req) raw += chunk
    const url = new URL(req.url, 'http://localhost')
    requests.push({
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: raw ? JSON.parse(raw) : undefined,
      json: req.headers['content-type'],
      key: req.headers['idempotency-key'],
      version: req.headers['if-match'],
      auth: req.headers.authorization === 'Bearer ' + token,
      client: req.headers['x-seer-client'],
    })
    res.setHeader('Content-Type', 'application/json')
    if (api.respond) return api.respond(res, req)
    const row = cases.find(
      ([, method, path]) => method === req.method && '/api/management/v1' + path === url.pathname,
    )
    const result =
      req.headers['idempotency-key'] && !url.searchParams.has('preview') ? pending : expected(row)
    if (result === pending) res.statusCode = 202
    res.end(
      JSON.stringify({
        ...result,
        token,
        clientSecret: secret,
        password: secret,
        raw: secret,
        ...(req.method === 'POST' && url.pathname.startsWith('/api/management/v1/apps')
          ? { key: secret, delivery: { key: secret } }
          : {}),
      }),
    )
  }
  const server = tls ? createHttpsServer(tls, handle) : createServer(handle)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  api.url = (tls ? 'https' : 'http') + '://127.0.0.1:' + server.address().port
  api.env = {
    SEER_TOKEN: token,
    SEER_URL: api.url,
    PATH: process.env.PATH,
    npm_config_offline: 'true',
    npm_config_userconfig: '/dev/null',
    npm_config_update_notifier: 'false',
    npm_config_audit: 'false',
  }
  api.sdk = createManagement({ url: api.url, token })
  return api
}

function assertWire(api, mcp = false) {
  clean(api.requests)
  assert.equal(api.requests.length, cases.length)
  for (const [index, [name, method, path, , fields, control]] of cases.entries()) {
    const query = control
      ? { preview: 'true' }
      : method === 'GET'
        ? Object.fromEntries(new URLSearchParams(fields))
        : {}
    const body = method === 'GET' ? undefined : fields
    assert.deepEqual(
      api.requests[index],
      {
        method,
        path: '/api/management/v1' + path,
        body,
        query,
        json: body ? 'application/json' : undefined,
        auth: true,
        client: mcp ? 'mcp' : undefined,
        key: control?.idempotencyKey,
        version: control?.version === undefined ? undefined : '"' + control.version + '"',
      },
      name,
    )
  }
}
function verifyResult(result, row) {
  clean(result)
  assert.deepEqual(result, expected(row), row[0])
}

test('management SDK sends all 35 fixed requests and projects safe responses', async (t) => {
  const api = await fixture(t)
  assert.deepEqual(Object.keys(api.sdk).sort(), cases.map(([name]) => name).sort())
  assert.equal(managementOperations.length, 35)
  for (const row of cases) verifyResult(await api.sdk[row[0]](inputFor(row)), row)
  assertWire(api)
  assert.deepEqual(await api.sdk.updateSettings({ version: 4, defaultMethod: 'otp' }), pending)
  assert.equal(api.requests.length, cases.length + 1)
  assert.match(api.requests.at(-1).key, /^[\w-]{36}$/)
  assert.deepEqual(api.requests.at(-1).query, {})
  api.respond = (res) => {
    res.statusCode = 202
    res.end(
      JSON.stringify({ applicationLogout: 'unconfirmed', version: 5, operationId: 'op2', requestId: 'r2' }),
    )
  }
  assert.equal((await api.sdk.revokeSessions({ id: 'u1', version: 4 })).applicationLogout, 'unconfirmed')
})

test('management distinguishes rotation approval from delivery and uses the application session version', async (t) => {
  const api = await fixture(t)
  const delivery = { clientId: 'blog', version: 5, delivery: 'pending', operationId: 'op1', requestId: 'r1' }
  const approved = { ...operation, state: 'done', result: delivery }
  const replies = [
    [202, { ...pending, clientSecret: secret, key: secret, delivery: { key: secret } }],
    [
      200,
      {
        ...approved,
        key: secret,
        result: { ...delivery, secret, key: secret, credentials: { key: secret } },
      },
    ],
    [201, { ...delivery, enabled: false, clientSecret: secret, key: secret, secret }],
    [200, { items: [{ ...session, internal: secret, cookie: secret }], nextCursor: 'ref_2' }],
    [200, preview],
  ]
  api.respond = (res) => {
    const [status, body] = replies.shift()
    res.writeHead(status).end(JSON.stringify(body))
  }
  const rotation = await api.sdk.rotateAppSecret({ id: 'blog', version: 4 })
  clean(rotation)
  assert.deepEqual(rotation, pending)
  assert.equal(api.requests[0].version, '"4"')
  assert.equal(api.requests[0].body, undefined)
  const result = await api.sdk.getOperation({ id: rotation.operationId })
  clean(result)
  assert.deepEqual(result, approved)
  const created = await api.sdk.createApp(app)
  clean(created)
  assert.deepEqual(created, { ...delivery, enabled: false })
  assert.equal(api.requests[2].version, undefined)
  const page = await api.sdk.listAppSessions({ id: 'blog' })
  clean(page)
  assert.deepEqual(page, { items: [session], nextCursor: 'ref_2' })
  const [{ id: sessionId, version }] = page.items
  await api.sdk.revokeAppSession({ id: 'blog', sessionId, version, preview: true })
  assert.equal(api.requests.at(-1).version, '"12"')
  assert.equal(api.requests.at(-1).body, undefined)
  assert.equal(api.requests.length, 5)
})

test('management reads keep permission, policy and audit data while excluding nested credentials', async (t) => {
  const api = await fixture(t)
  const done = {
    ...operation,
    action: 'session.revoke',
    state: 'done',
    result: { applicationLogout: 'unconfirmed' },
  }
  const replies = [
    { ...identity, restrictions: { ...restrictions, password: secret } },
    { ...policies, credentials: { token } },
    counted({ ...event, authorization: token, headers: { cookie: secret } }),
    { ...done, result: { ...done.result, clientSecret: secret } },
    { ...identity, name: 'Bearer ' + token },
    { ...identity, name: '-----BEGIN CERTIFICATE-----' },
  ]
  api.respond = (res) => res.end(JSON.stringify(replies.shift()))
  assert.deepEqual(await api.sdk.getPermissions(), reads.getPermissions)
  assert.deepEqual(await api.sdk.getPolicies(), policies)
  assert.deepEqual(await api.sdk.listAuditEvents(), reads.listAuditEvents)
  assert.deepEqual(await api.sdk.getOperation({ id: 'op1' }), done)
  assert.equal((await api.sdk.getIdentity()).name, '[redacted]')
  assert.equal((await api.sdk.getIdentity()).name, '[redacted]')
})

test('app requests preserve the supplied fields without defaults or retries', async (t) => {
  const api = await fixture(t)
  const { scopes, ...withoutScopes } = app
  const policy = { purpose: 'reader', group: null, private: false, listed: true }
  const withScopes = { ...app, scopes: ['profile', 'openid', 'email'] }
  const withPolicy = { ...withoutScopes, policy, environment: 'lab' }
  api.respond = (res) => res.writeHead(400).end(JSON.stringify({ code: 'invalid_request' }))
  for (const body of [withoutScopes, withPolicy, withScopes]) {
    const before = api.requests.length
    await assert.rejects(api.sdk.createApp({ ...body, preview: true }), { code: 'invalid_request' })
    assert.equal(api.requests.length, before + 1)
    assert.deepEqual(api.requests.at(-1).body, body)
  }
  await assert.rejects(api.sdk.updateApp({ id: 'blog', version: 4, policy, preview: true }), {
    code: 'invalid_request',
  })
  assert.equal(api.requests.length, 4)
  assert.deepEqual(api.requests.at(-1).body, { policy })
  assert.deepEqual(scopes, ['openid'])
})

test('management SDK rejects unsafe origins, paths, headers and invalid inputs before sending', async (t) => {
  const api = await fixture(t)
  for (const url of [
    'http://id.example',
    'http://127.0.0.1.example',
    'http://localhost@host',
    'http://127.1',
    'http://[::1]other.example',
    'http://localhost:0',
    'https://host?x',
    'https://u:p@host',
    'https://host/api',
    'https://host#',
    'https://host/..',
    'https://*.example',
    'https://host\\evil',
    'file:///tmp',
    '',
  ]) {
    assert.throws(() => createManagement({ url, token }), ManagementError)
  }
  for (const url of [
    'https://id.example',
    'https://id.example:8443/',
    'http://localhost',
    'http://[::1]:1234',
  ]) {
    assert.doesNotThrow(() => createManagement({ url, token }))
  }
  for (const invalid of ['', 'x'.repeat(43), token + 'a', token.slice(1), token + '\n']) {
    assert.throws(() => createManagement({ url: api.url, token: invalid }), ManagementError)
  }
  for (const [name, input] of [
    ['getIdentity', { url: 'https://example.com' }],
    ['listApps', { limit: 0 }],
    ['listApps', { limit: 101 }],
    ['listApps', { q: token }],
    ['getApp', { id: '../me' }],
    ['getApp', { id: '%2f' }],
    ['getUser', { id: 'a'.repeat(129) }],
    ['listGroups', { cursor: 'a&limit=1' }],
    ['updateApp', { id: 'blog', version: 1 }],
    ['updateApp', { id: 'blog', enabled: true }],
    ['rotateAppSecret', { id: 'blog' }],
    ['rotateAppSecret', { id: 'blog', version: 1, secret }],
    ['listAppSessions', { id: 'blog', cursor: '../ref' }],
    ['revokeAppSession', { id: 'blog', sessionId: '../me', version: 1 }],
    ['revokeAppSession', { id: 'blog', sessionId: 'ref_2' }],
    ['updateAppOrigins', { id: 'blog', origins: [], version: 1 }],
    ...[
      ['https://blog.example/auth/callback'],
      ['https://*.example'],
      ['http://blog.example'],
      ['https://blog.example', 'https://blog.example'],
      ['https://user@blog.example'],
    ].map((origins) => ['updateAppOrigins', { id: 'blog', version: 1, testVersion: 2, origins }]),
    ['updateApp', { id: 'blog', enabled: true, version: 3, idempotencyKey: 'bad' }],
    ['createApp', { ...app, redirectUris: ['http://public.example/callback'] }],
    ['createApp', { ...app, redirectUris: ['http://localhost/callback'] }],
    ['createApp', { ...app, redirectUris: ['blob:https://blog.example/callback'] }],
    ['createApp', { ...app, redirectUris: ['https://blog.example/callback?token=hidden'] }],
    ['createApp', { ...app, redirectUris: ['https://blog.example/../callback'] }],
    ['createApp', { ...app, redirectUris: ['https://blog.example/%2fcallback'] }],
    ['createApp', { ...app, scopes: ['email'] }],
    ['createApp', { ...app, scopes: ['openid', 'openid'] }],
    ['createApp', { ...app, policy: { purpose: 'unknown', group: null, private: false, listed: true } }],
    ['createApp', { ...app, redirectUris: [...app.redirectUris, 'https://a.example/cb'] }],
    ['updateApp', { id: 'blog', version: 1, redirectUris: [...app.redirectUris, 'https://a.example/cb'] }],
    ['updateTests', { version: 1, tests: [{ ...tests[0], expected: 'unknown' }] }],
    ['createApp', { ...app, clientSecret: secret }],
    ['createGroup', { key: 'a', name: 'A', version: 1 }],
    ['simulateAccess', { ...scenario, preview: true }],
    ['publishPolicies', { book, version: 2 }],
    [
      'publishPolicies',
      {
        version: 1,
        testVersion: 2,
        book: {
          ...book,
          rules: Array.from({ length: 128 }, (_, i) => ({
            ...book.rules[0],
            id: 'r' + i,
            include: Array.from({ length: 100 }, (_, j) => 'user:member' + j),
          })),
        },
      },
    ],
    ['updateSettings', { defaultMethod: 'otp', version: -1 }],
    ['getOperation', { id: 'https://host' }],
  ])
    await assert.rejects(api.sdk[name](input), { code: 'invalid_input' })
  assert.equal(api.requests.length, 0)
})

test('management failures hide provider details and never follow redirects or retry writes', async (t) => {
  const api = await fixture(t)
  for (const status of [400, 401, 403, 404, 409, 412, 429, 503]) {
    api.respond = (res) => {
      res.statusCode = status
      res.end(
        JSON.stringify({ code: 'test_failure', requestId: 'r-1', retryable: true, message: secret, token }),
      )
    }
    await assert.rejects(api.sdk.updateSettings({ version: 3, defaultMethod: 'otp' }), (error) => {
      clean([error, error.stack])
      return (
        error instanceof ManagementError &&
        error.status === status &&
        error.code === 'test_failure' &&
        error.requestId === 'r-1' &&
        error.retryable &&
        !error.cause
      )
    })
  }
  assert.equal(api.requests.length, 8)
  api.respond = (res) => {
    res.writeHead(307, { Location: api.url + '/elsewhere' })
    res.end()
  }
  await assert.rejects(api.sdk.getIdentity(), { code: 'transport_error' })
  assert.equal(api.requests.length, 9)
  for (const body of [
    secret,
    '[]',
    '{}',
    JSON.stringify({ token }),
    JSON.stringify({ name: 'a'.repeat(2 * 1024 * 1024) }),
  ]) {
    api.respond = (res) => res.end(body)
    await assert.rejects(api.sdk.getIdentity(), { code: 'invalid_response' })
  }
  for (const operationId of [null, token, 123, '../unknown']) {
    api.respond = (res) => res.writeHead(202).end(JSON.stringify({ operationId, state: 'pending' }))
    await assert.rejects(api.sdk.revokeSessions({ id: 'u1', version: 4 }), { code: 'invalid_response' })
  }
  api.respond = () => {}
  await assert.rejects(createManagement({ url: api.url, token, timeoutMs: 50 }).getIdentity(), {
    code: 'transport_error',
  })
})

async function run(env, command, args, input = '', expected = 0) {
  const child = spawn(command, args, { env, timeout: 20000 })
  const done = once(child, 'close')
  let out = '',
    err = ''
  child.stdout.on('data', (data) => {
    out += data
  })
  child.stderr.on('data', (data) => {
    err += data
  })
  child.stdin.end(input)
  const [code] = await done
  clean([out, err])
  assert.equal(code, expected, err.slice(0, 500))
  if (expected === 0) assert.equal(err, '')
  return expected === 0 ? out : err
}

test('management mTLS verifies both peers for all operations and never follows redirects or retries', async (t) => {
  const tls = tlsFiles(t)
  const api = await fixture(t, tls.server)
  const sdk = tlsClient(api.url, tls.files)
  for (const files of [
    tls.ca,
    tls.client,
    tls.wrong,
    { ...tls.client, SEER_CA_FILE: tls.client.SEER_CLIENT_CERT_FILE },
  ]) {
    await assert.rejects(tlsClient(api.url, files).getIdentity(), (error) => {
      clean([error, error.stack])
      return error instanceof ManagementError && error.code === 'transport_error' && !error.cause
    })
  }
  assert.equal(api.requests.length, 0)
  for (const row of cases) verifyResult(await sdk[row[0]](inputFor(row)), row)
  assertWire(api)
  api.respond = (res) => res.writeHead(307, { location: api.url + '/elsewhere' }).end()
  await assert.rejects(sdk.getIdentity(), { code: 'transport_error' })
  assert.equal(api.requests.length, cases.length + 1)
  api.respond = (res) => res.writeHead(200).write('{')
  await assert.rejects(tlsClient(api.url, tls.files, 500).getIdentity(), { code: 'transport_error' })
  assert.equal(api.requests.length, cases.length + 2)
  const plain = await fixture(t, { ...tls.server, requestCert: false })
  assert.deepEqual(await tlsClient(plain.url, tls.ca).getIdentity(), identity)
  await assert.rejects(plain.sdk.getIdentity(), { code: 'transport_error' })
  assert.equal(plain.requests.length, 1)
})

test('management rejects incomplete, mismatched, missing and invalid PEM settings before sending', async (t) => {
  const tls = tlsFiles(t)
  const api = await fixture(t, tls.server)
  const plain = await fixture(t)
  for (const [url, files] of [
    ...tls.invalid.map((files) => [api.url, files]),
    [plain.url, tls.files],
    [plain.url, tls.ca],
  ]) {
    assert.throws(
      () => tlsClient(url, files),
      (error) => {
        clean([error, error.stack])
        return error instanceof ManagementError && error.code === 'invalid_tls_configuration' && !error.cause
      },
    )
  }
  const cli = [resolve('node_modules/@seeridia/create-authority/cli.js'), 'management', 'get-identity']
  const mcp = [resolve('node_modules/@seeridia/authority-mcp/mcp.js')]
  for (const env of [
    { ...api.env, ...tls.invalid[3] },
    { ...plain.env, ...tls.files },
  ]) {
    assert.match(await run(env, process.execPath, cli, '', 1), /invalid_tls_configuration/)
    assert.match(await run(env, process.execPath, mcp, '', 1), /TLS/)
  }
  for (const files of [tls.ca, tls.wrong]) {
    const env = { ...api.env, ...files }
    assert.match(await run(env, process.execPath, cli, '', 1), /transport_error/)
    const client = await connect(t, { env })
    const error = await client.callTool({ name: 'seer_get_identity', arguments: {} })
    clean(error)
    assert.ok(error.isError)
    assert.equal(error.content[0].text, 'transport_error')
  }
  assert.equal(api.requests.length + plain.requests.length, 0)
})

test('CLI management over mTLS uses the same operations, defaults to preview and never writes MCP configuration', async (t) => {
  const tls = tlsFiles(t)
  const api = await fixture(t, tls.server)
  Object.assign(api.env, tls.files)
  const command = (args, input, expected) =>
    run(
      api.env,
      process.execPath,
      [resolve('node_modules/@seeridia/create-authority/cli.js'), ...args],
      input,
      expected,
    )
  const template = JSON.parse(await command(['mcp', 'config'])).mcpServers['seer-authority']
  assert.deepEqual(template, {
    command: 'npx',
    args: ['-y', '@seeridia/authority-mcp@0.5.0'],
    env: { SEER_URL: '<YOUR_PRIVATE_HTTPS_ORIGIN>', SEER_TOKEN: '<YOUR_TOKEN>' },
  })
  const instructions = await command(['mcp', 'install'])
  assert.match(instructions, /seer_get_identity/)
  assert.ok(instructions.includes('npx -y @seeridia/authority-mcp@0.5.0'))
  assert.ok(instructions.includes('SEER_CLIENT_CERT_FILE'))
  assert.match(await command(['management', '--help']), /publish-policies/)
  for (const row of cases) {
    const data = inputFor(row)
    delete data.preview
    const output = await command(
      ['management', snake(row[0]).replaceAll('_', '-'), '--input', '-'],
      JSON.stringify(data),
    )
    verifyResult(JSON.parse(output), row)
  }
  assertWire(api)
  const output = await command([
    'management',
    'update-settings',
    '--version',
    '4',
    '--default-method',
    'otp',
    '--apply',
  ])
  assert.deepEqual(JSON.parse(output), pending)
  assert.equal(api.requests.length, cases.length + 1)
  assert.deepEqual(api.requests.at(-1).query, {})
  await command(['management', 'list-apps', '--limit', '10'])
  assert.deepEqual(api.requests.at(-1).query, { limit: '10' })
  await command(['management', 'get-identity', '--token', 'invalid-placeholder'], '', 1)
  assert.equal(
    await command(['--invalid-placeholder', 'management'], '', 1),
    'Invalid arguments. Use --help.\n',
  )
  await command(['management', 'get-identity', '--url', 'https://other.example'], '', 1)
  await command(['management', 'get-identity', '--client-cert-file', 'invalid-placeholder'], '', 1)
  await command(['management', 'get-identity', '--input', '-'], '{"caFile":"invalid-placeholder"}', 1)
  await command(['management', 'update-settings', '--input', '-'], '{"preview":false}', 1)
  await command(['management', 'update-settings', '--preview', '--apply'], '', 1)
  await command(['management', 'get-identity', '--input', '-'], secret, 1)
  assert.equal(api.requests.length, cases.length + 2)
})

async function connect(t, api, { npx = false, mode = 'legacy' } = {}) {
  const transport = new StdioClientTransport({
    command: npx ? 'npx' : process.execPath,
    args: npx
      ? ['-y', '@seeridia/authority-mcp@0.5.0']
      : [resolve('node_modules/@seeridia/authority-mcp/mcp.js')],
    env: api.env,
    stderr: 'pipe',
  })
  let diagnostics = ''
  transport.stderr.on('data', (data) => {
    diagnostics += data
  })
  const client = new Client({ name: 'seer-local-test', version: '1.0.0' }, { versionNegotiation: { mode } })
  t.after(async () => {
    await client.close()
    clean(diagnostics)
    assert.equal(diagnostics, '')
  })
  await client.connect(transport)
  return client
}

test('official MCP stdio client invokes the 35 tools over mTLS with a fixed audit label', async (t) => {
  const tls = tlsFiles(t)
  const api = await fixture(t, tls.server)
  Object.assign(api.env, tls.files)
  const client = await connect(t, api)
  assert.equal(client.getProtocolEra(), 'legacy')
  const { tools } = await client.listTools()
  clean(tools)
  assert.deepEqual(tools.map((tool) => tool.name).sort(), cases.map(([name]) => 'seer_' + snake(name)).sort())
  for (const row of cases) {
    const name = 'seer_' + snake(row[0])
    const tool = tools.find((item) => item.name === name)
    assert.equal(tool.annotations.readOnlyHint, !row[5])
    assert.equal(tool.annotations.destructiveHint, !!row[5])
    assert.equal(tool.inputSchema.additionalProperties, false)
    const operation = managementOperations.find((op) => op.name === row[0])
    for (const scope of operation.scopes) assert.ok(tool.description.includes(scope), name)
    assert.deepEqual(
      Object.keys(tool.inputSchema.properties).sort(),
      Object.keys(operation.inputSchema.shape).sort(),
    )
    for (const key of [
      'token',
      'url',
      'headers',
      'path',
      'method',
      'client',
      'clientCertFile',
      'clientKeyFile',
      'caFile',
      'cert',
      'keyFile',
      ...tlsEnv,
    ]) {
      assert.ok(!Object.hasOwn(tool.inputSchema.properties, key))
    }
    const input = inputFor(row)
    delete input.preview
    const result = await client.callTool({ name, arguments: input })
    clean(result)
    assert.ok(!result.isError, name)
    verifyResult(result.structuredContent, row)
    if (result.content?.length) verifyResult(JSON.parse(result.content[0].text), row)
  }
  assertWire(api, true)
  const result = await client.callTool({
    name: 'seer_update_settings',
    arguments: {
      preview: false,
      version: 1,
      defaultMethod: 'securityKey',
    },
  })
  assert.deepEqual(result.structuredContent, pending)
  assert.equal(api.requests.at(-1).client, 'mcp')
  assert.deepEqual(api.requests.at(-1).query, {})
  for (const args of [
    { id: '../me' },
    { id: 'blog', url: 'https://example.com' },
    { id: 'blog', headers: { 'X-Seer-Client': 'spoofed' } },
    { id: 'blog', clientCertFile: 'invalid-placeholder' },
    { id: 'blog', SEER_CLIENT_KEY_FILE: 'invalid-placeholder' },
    { id: 'blog', [secret]: token },
    { id: token },
  ]) {
    const bad = await client.callTool({ name: 'seer_get_app', arguments: args })
    clean(bad)
    assert.ok(bad.isError)
  }
  assert.equal(api.requests.length, cases.length + 1)
  const rotate = tools.find((tool) => tool.name === 'seer_rotate_app_secret')
  assert.match(rotate.description, /apps:rotate/)
  assert.match(rotate.description, /owner approval/)
  assert.deepEqual(rotate.inputSchema.required.sort(), ['id', 'version'])
  const rotation = await client.callTool({
    name: rotate.name,
    arguments: { id: 'blog', version: 4, preview: false },
  })
  clean(rotation)
  assert.deepEqual(rotation.structuredContent, pending)
  assert.equal(api.requests.at(-1).version, '"4"')
  assert.equal(api.requests.at(-1).client, 'mcp')
  assert.equal(api.requests.at(-1).body, undefined)
  api.respond = (res) => {
    res.statusCode = 403
    res.end(JSON.stringify({ code: 'forbidden', message: secret, clientSecret: token }))
  }
  const denied = await client.callTool({ name: 'seer_get_identity', arguments: {} })
  clean(denied)
  assert.ok(denied.isError)
  assert.match(denied.content[0].text, /403/)
})

test('npx -y @seeridia/authority-mcp@0.5.0 works offline with the locally installed package', async (t) => {
  const tls = tlsFiles(t)
  const api = await fixture(t, tls.server)
  Object.assign(api.env, tls.files)
  const client = await connect(t, api, { npx: true, mode: 'auto' })
  assert.equal(client.getProtocolEra(), 'modern')
  assert.equal((await client.listTools()).tools.length, cases.length)
  const result = await client.callTool({ name: 'seer_get_permissions', arguments: {} })
  assert.deepEqual(result.structuredContent, reads.getPermissions)
  assert.equal(api.requests.at(-1).client, 'mcp')
})

test('MCP fails safely before startup without a valid token or with command-line credentials', async (t) => {
  const api = await fixture(t)
  const mcp = resolve('node_modules/@seeridia/authority-mcp/mcp.js')
  for (const value of ['', secret]) {
    assert.match(await run({ ...api.env, SEER_TOKEN: value }, process.execPath, [mcp], '', 1), /SEER_TOKEN/)
  }
  await run(api.env, process.execPath, [mcp, '--token', 'invalid-placeholder'], '', 1)
  await run({ ...api.env, SEER_URL: 'http://id.example' }, process.execPath, [mcp], '', 1)
  assert.equal(api.requests.length, 0)
})

async function pythonCalls(api, inputs) {
  const calls = inputs.map(([name, input]) => [
    snake(name),
    Object.fromEntries(Object.entries(input).map(([k, v]) => [snake(k), v])),
  ])
  const output = await run(
    api.env,
    process.env.PYTHON,
    [
      '-I',
      '-B',
      '-c',
      `
import asyncio, json, sys
from seer_authority import ManagementClient, ManagementError
async def main():
    api = ManagementClient()
    for name, fields in json.load(sys.stdin):
        try:
            result = await getattr(api, name)(**fields)
        except ManagementError as error:
            result = error.code
        print(json.dumps(result))
asyncio.run(main())
`,
    ],
    JSON.stringify(calls),
  )
  return output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

for (const mutual of [false, true])
  test(
    'Python management client matches the same 35 requests over ' + (mutual ? 'mTLS' : 'loopback HTTP'),
    { skip: !process.env.PYTHON },
    async (t) => {
      const tls = mutual ? tlsFiles(t) : undefined
      const api = await fixture(t, tls?.server)
      if (tls) Object.assign(api.env, tls.files)
      const results = await pythonCalls(
        api,
        cases.map((row) => [row[0], inputFor(row)]),
      )
      assert.equal(results.length, cases.length)
      results.forEach((result, i) => verifyResult(result, cases[i]))
      assertWire(api)
    },
  )

test(
  'Python management mTLS rejects invalid peers and unsafe settings without leaking local details',
  {
    skip: !process.env.PYTHON,
  },
  async (t) => {
    const tls = tlsFiles(t)
    const api = await fixture(t, tls.server)
    const plain = await fixture(t, { ...tls.server, requestCert: false })
    const http = await fixture(t)
    const check = async (origin, files, expected, timeout = 5) => {
      const output = await run({ ...origin.env, ...files }, process.env.PYTHON, [
        '-I',
        '-B',
        '-c',
        `
import asyncio, sys
from seer_authority import ManagementClient, ManagementError
async def main():
    try:
        client = ManagementClient(timeout=float(sys.argv[1]))
        result = await client.get_identity()
        print("ok" if result else "empty")
    except ManagementError as exc:
        assert exc.__cause__ is None and exc.__context__ is None
        print(exc.code)
asyncio.run(main())
`,
        String(timeout),
      ])
      assert.equal(output.trim(), expected)
    }
    for (const files of tls.invalid) await check(api, files, 'invalid_tls_configuration')
    for (const files of [tls.files, tls.ca]) await check(http, files, 'invalid_tls_configuration')
    for (const files of [tls.ca, tls.client, tls.wrong]) await check(api, files, 'transport_error')
    assert.equal(api.requests.length + http.requests.length, 0)
    await check(plain, tls.ca, 'ok')
    await check(plain, {}, 'transport_error')
    assert.equal(plain.requests.length, 1)
    api.respond = (res) => res.writeHead(307, { location: api.url + '/elsewhere' }).end()
    await check(api, tls.files, 'request_failed')
    assert.equal(api.requests.length, 1)
    api.respond = (res) => res.writeHead(200).write('{')
    await check(api, tls.files, 'transport_error', 0.5)
    assert.equal(api.requests.length, 2)
  },
)
