// Both packages ship the same public contract. CI can verify them without a sibling checkout.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'

const snapshot = new URL('../packages/management/routes.json', import.meta.url)
const python = new URL('../python/src/seer_authority/_management.json', import.meta.url)

// Keep required fields, kinds and supported constraints. Unknown response fields are removed
// by the clients' projections. Never turn a schema default into a request value.
function responseSchema(schema) {
  const result = {}
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'properties')
      result.properties = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, responseSchema(v)]))
    else if (key === 'items') result.items = responseSchema(value)
    else if (['oneOf', 'anyOf'].includes(key)) result[key] = value.map(responseSchema)
    else if (key === 'pattern' && value.includes('\\p{')) continue
    else if (
      [
        'type',
        'enum',
        'const',
        'required',
        'minimum',
        'maximum',
        'minItems',
        'maxItems',
        'minLength',
        'maxLength',
        'pattern',
        'format',
      ].includes(key)
    )
      result[key] = value
    else
      assert.ok(
        ['additionalProperties', 'description', 'default'].includes(key),
        'Unsupported response constraint ' + key,
      )
  }
  return result
}

function project(spec) {
  assert.equal(spec.openapi, '3.1.0')
  assert.deepEqual(spec.servers, [{ url: '/api/management/v1' }])
  assert.equal(spec.components.securitySchemes.personalToken.scheme, 'bearer')
  assert.deepEqual(spec.security, [{ personalToken: [] }])
  const application = spec.paths['/apps'].post.requestBody.content['application/json'].schema
  const hosted = !!application.properties.application.enum
  const routes = {}
  for (const [path, methods] of Object.entries(spec.paths)) {
    assert.match(path, /^\/(?:[a-z-]+|\{\w+\})(?:\/(?:[a-z-]+|\{\w+\}))*$/)
    for (const [method, op] of Object.entries(methods)) {
      const { operationId: name, parameters, 'x-scopes': scopes } = op
      assert.match(name, /^[a-z][a-zA-Z]+$/)
      assert.ok(!Object.hasOwn(routes, name) && Array.isArray(scopes))
      const required = [],
        optional = []
      for (const param of parameters) {
        if (param.in === 'header') {
          assert.ok(param.required && ['If-Match', 'Idempotency-Key'].includes(param.name))
          if (param.name === 'If-Match') required.push('version')
          else optional.push('idempotencyKey')
        } else {
          assert.ok(['query', 'path'].includes(param.in))
          ;(param.required ? required : optional).push(param.name)
        }
      }
      const schema = op.requestBody?.content['application/json'].schema
      if (name === 'createApp' || name === 'updateApp') {
        assert.equal(schema.additionalProperties, false)
        assert.equal(schema.properties.redirectUris.minItems, 1)
        assert.equal(schema.properties.redirectUris.maxItems, hosted ? 8 : 1)
        assert.deepEqual(schema.properties.scopes.items.enum, ['openid', 'profile', 'email', 'groups'])
        if (!hosted) assert.deepEqual(schema.properties.policy.properties.purpose.enum, ['reader', 'admin'])
      }
      if (name === 'updateTests')
        assert.deepEqual(schema.properties.tests.items.properties.expected.enum, ['allow', 'deny', 'verify'])
      for (const key of Object.keys(schema?.properties ?? {})) {
        const group = schema.required?.includes(key) ? required : optional
        group.push(key)
      }
      assert.equal(optional.includes('idempotencyKey'), optional.includes('preview'))
      routes[name] = {
        method: method.toUpperCase(),
        path,
        scopes,
        required: required.sort(),
        optional: optional.sort(),
        responses: Object.fromEntries(
          Object.entries(op.responses)
            .filter(([status]) => status.startsWith('2'))
            .map(([status, entry]) => [status, responseSchema(entry.content['application/json'].schema)]),
        ),
      }
    }
  }
  return { hosted, routes }
}

function forEdition(routes, hosted) {
  return Object.fromEntries(
    Object.entries(routes).map(([name, { hosted: overrides, ...route }]) => [
      name,
      hosted ? { ...route, ...overrides } : route,
    ]),
  )
}

const args = process.argv.slice(2)
const sources = []
for (const file of args.filter((arg) => arg !== '--write')) {
  sources.push(project(JSON.parse(await readFile(file, 'utf8'))))
}
if (args.includes('--write')) {
  const oss = sources.find((entry) => !entry.hosted)?.routes
  const hosted = sources.find((entry) => entry.hosted)?.routes
  assert.ok(oss && hosted, 'Supply both hosted and OSS OpenAPI files to regenerate')
  const merged = structuredClone(oss)
  for (const name of ['createApp', 'updateApp']) {
    const { required, optional } = hosted[name]
    merged[name].hosted = { required, optional }
  }
  merged.getApp.hosted = { responses: hosted.getApp.responses }
  assert.deepEqual(forEdition(merged, true), hosted)
  const rows = Object.entries(merged).map(([name, route]) => '  "' + name + '": ' + JSON.stringify(route))
  const json = '{\n' + rows.join(',\n') + '\n}\n'
  for (const target of [snapshot, python]) await writeFile(target, json)
}
const json = await readFile(snapshot, 'utf8')
assert.equal(await readFile(python, 'utf8'), json, 'Python and TypeScript contract snapshots differ')
const routes = JSON.parse(json)
for (const source of sources) assert.deepEqual(forEdition(routes, source.hosted), source.routes)
const { operations } = await import('../packages/management/operations.js')
assert.deepEqual(Object.keys(operations).sort(), Object.keys(routes).sort())
for (const [name, route] of Object.entries(routes)) {
  const op = operations[name]
  const schema = op.inputSchema.toJSONSchema({ io: 'input' })
  assert.equal(op.method, route.method, name)
  assert.equal(op.path, route.path, name)
  assert.deepEqual(op.scopes, route.scopes, name)
  assert.equal(op.write, route.optional.includes('preview'), name)
  assert.deepEqual((schema.required ?? []).sort(), route.required, name)
  assert.deepEqual(Object.keys(schema.properties).sort(), [...route.required, ...route.optional].sort(), name)
  if (name === 'createApp' || name === 'updateApp') {
    const hosted = route.hosted
    const required = name === 'createApp' ? [...route.required, 'scopes'] : route.required
    assert.deepEqual(hosted.required, required.sort(), name)
    assert.deepEqual(
      hosted.optional,
      route.optional.filter((k) => !['environment', 'policy', ...required].includes(k)),
      name,
    )
  }
  assert.ok(route.responses['200'], name)
}
console.log(
  'Verified ' + Object.keys(routes).length + ' management operations, scopes, inputs and response contracts.',
)
