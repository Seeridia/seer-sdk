import { randomUUID, X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { createSecureContext } from 'node:tls'
import { z } from 'zod'
import { operations, validOrigin } from './operations.js'
import routes from './routes.json' with { type: 'json' }

export { managementOperations } from './operations.js'

export class ManagementError extends Error {
  constructor(code, status = 0, requestId, retryable = false) {
    super(status ? `Management request failed (HTTP ${status}, ${code}).` : code)
    this.name = 'ManagementError'
    this.code = code
    this.status = status
    this.requestId = requestId
    this.retryable = retryable
  }
}

// Only the process owner can configure TLS. Never retain paths in tool metadata or errors.
function managementTLS(https) {
  const { SEER_CLIENT_CERT_FILE: cert, SEER_CLIENT_KEY_FILE: key, SEER_CA_FILE: ca } = process.env
  if (cert === undefined && key === undefined && ca === undefined) return
  if (!https || (cert === undefined) !== (key === undefined) || [cert, key, ca].includes(''))
    throw new ManagementError('invalid_tls_configuration')
  try {
    const roots = ca && readFileSync(ca)
    // Node can silently ignore malformed CA data. Reject it before sending a request.
    if (roots) {
      if (!roots.includes('-----BEGIN CERTIFICATE-----')) throw new Error()
      new X509Certificate(roots)
    }
    return createSecureContext({
      minVersion: 'TLSv1.2',
      cert: cert && readFileSync(cert),
      key: key && readFileSync(key),
      ca: roots,
    })
  } catch {
    throw new ManagementError('invalid_tls_configuration')
  }
}

// The public v1 projection is recursive, including nested operation results.
// Provider diagnostics, credentials, request bodies and arbitrary extension fields stay private.
const fields = new Set(
  `
  id key name scopes apps mode expiresAt tokenId restrictions networks privateNetwork alwaysConfirm
  items nextCursor total enabled version application redirectUris environment private group purpose
  listed policy delivery clientId createdAt updatedAt username email status admin groups mfa emailVerified
  members clients label current at until verified network proof userId role granted lastLoginAt activeSessions
  book rules sets testVersion tests effect include require exclude registeredGroup minutes fallback
  order origins expected verdict reason trace result actor target operationId action decision source
  requestId state preview requiresConfirmation defaultMethod allowPermanentTokens deleted affected applicationLogout actorName targetName resource resourceName
`
    .trim()
    .split(/\s+/),
)
const sensitive = (value, token) =>
  value.includes(token) || /seer_pat_|\bbearer\s|-----BEGIN [^\r\n]*(?:PRIVATE KEY|CERTIFICATE)/i.test(value)

// A group may have a key, but app creation and rotation may only return a receipt.
const receiptFields = new Set([
  'preview',
  'action',
  'target',
  'requiresConfirmation',
  'state',
  'operationId',
  'requestId',
  'expiresAt',
  'clientId',
  'version',
  'enabled',
  'delivery',
])
function appReceipt(data) {
  return Object.fromEntries(
    Object.entries(data).filter(
      ([key, value]) =>
        receiptFields.has(key) &&
        (value === null || typeof value !== 'object') &&
        (key !== 'delivery' || ['pending', 'ready', 'external'].includes(value)),
    ),
  )
}

function project(value, token, schema, depth = 0) {
  if (depth > 16) throw new ManagementError('invalid_response')
  if (typeof value === 'string') return sensitive(value, token) ? '[redacted]' : value
  if (Array.isArray(value)) return value.map((item) => project(item, token, schema?.items, depth + 1))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => fields.has(key) && (!schema?.properties || Object.hasOwn(schema.properties, key)))
        .map(([key, item]) => [key, project(item, token, schema?.properties?.[key], depth + 1)]),
    )
  }
  return value
}

const maxRequestBytes = 128 * 1024
const maxResponseBytes = 2 * 1024 * 1024

const validators = new WeakMap()
function matchedSchema(schema, data) {
  if (!schema) return
  if (schema.oneOf) {
    const matches = schema.oneOf.map((item) => matchedSchema(item, data)).filter(Boolean)
    return matches.length === 1 ? matches[0] : undefined
  }
  if (!validators.has(schema)) validators.set(schema, z.fromJSONSchema(schema))
  if (validators.get(schema).safeParse(data).success) return schema
}

function responseSchema(name, status, data, preview) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return
  const route = routes[name]
  const hostedApp = name === 'getApp' && !Object.hasOwn(data, 'environment')
  const schema = (hostedApp ? route.hosted : route).responses[status]
  if ((data.preview === true) !== !!preview) return
  const matched = matchedSchema(schema, data)
  if (matched && !!matched.properties.preview === !!preview) return matched
}

async function decode(response, token, name, preview) {
  const status = response.statusCode
  if (status >= 300 && status < 400) {
    response.destroy()
    throw new ManagementError('transport_error')
  }
  const chunks = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.byteLength
    if (size > maxResponseBytes) throw new ManagementError('invalid_response')
    chunks.push(chunk)
  }
  let data
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    // Never propagate a parser error or response fragment.
  }
  if (status < 200 || status >= 300) {
    const safe = (value, pattern) =>
      typeof value === 'string' && pattern.test(value) && !sensitive(value, token)
    throw new ManagementError(
      safe(data?.code, /^[a-z][a-z0-9_]{0,63}$/i) ? data.code : 'request_failed',
      status,
      safe(data?.requestId, /^[\w-]{1,128}$/) ? data.requestId : undefined,
      data?.retryable === true,
    )
  }
  const schema = responseSchema(name, status, data, preview)
  if (!schema || (typeof data.operationId === 'string' && sensitive(data.operationId, token))) {
    throw new ManagementError('invalid_response')
  }
  if (name === 'createApp' || name === 'rotateAppSecret') data = appReceipt(data)
  else if (name === 'getOperation' && ['client.create', 'client.rotate'].includes(data.action)) {
    const receipt = data.result
    data = appReceipt(data)
    data.result = receipt && typeof receipt === 'object' ? appReceipt(receipt) : null
  }
  const result = project(data, token, schema)
  if (!Object.keys(result).length) throw new ManagementError('invalid_response')
  return result
}

export function createManagement({
  url = process.env.SEER_URL,
  token = process.env.SEER_TOKEN,
  timeoutMs = 10000,
  client,
} = {}) {
  if (!validOrigin(url)) throw new ManagementError('invalid_SEER_URL')
  if (typeof token !== 'string' || !/^seer_pat_[\w-]{43}$/.test(token))
    throw new ManagementError('invalid_SEER_TOKEN')
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2147483647)
    throw new ManagementError('invalid_timeout')
  const base = new URL(url).origin + '/api/management/v1'
  const https = base.startsWith('https:')
  const secureContext = managementTLS(https)
  const request = https ? httpsRequest : httpRequest

  async function invoke(name, input = {}) {
    const { method, path, inputSchema, write } = operations[name]
    const parsed = inputSchema.safeParse(input)
    if (!parsed.success) throw new ManagementError('invalid_input')
    const { version, preview, idempotencyKey, ...params } = parsed.data
    // Use only the schema-validated path segments. No API accepts a URL, header or route override.
    const endpoint = new URL(
      base +
        path.replace(/\{(\w+)\}/g, (_, key) => {
          const segment = params[key]
          delete params[key]
          return encodeURIComponent(segment)
        }),
    )
    const headers = { Authorization: 'Bearer ' + token, Accept: 'application/json' }
    if (client === 'mcp') headers['X-Seer-Client'] = 'mcp'
    if (write) {
      headers['Idempotency-Key'] = idempotencyKey ?? randomUUID()
      if (version !== undefined) headers['If-Match'] = `"${version}"`
      if (preview) endpoint.searchParams.set('preview', 'true')
    }
    let body
    if (method === 'GET') {
      for (const [key, value] of Object.entries(params)) {
        if (value !== undefined) endpoint.searchParams.set(key, String(value))
      }
    } else if (Object.keys(params).length) {
      body = JSON.stringify(params)
      headers['Content-Type'] = 'application/json'
    }
    if (method === 'PATCH' && (!body || body === '{}')) throw new ManagementError('invalid_input')
    if (
      sensitive(JSON.stringify(parsed.data), token) ||
      (body && Buffer.byteLength(body) > maxRequestBytes)
    ) {
      throw new ManagementError('invalid_input')
    }
    try {
      return await new Promise((resolve, reject) => {
        const req = request(
          endpoint,
          {
            method,
            headers,
            agent: false,
            secureContext,
            rejectUnauthorized: true,
            minVersion: 'TLSv1.2',
            signal: AbortSignal.timeout(timeoutMs),
          },
          (response) => resolve(decode(response, token, name, preview)),
        )
        req.on('error', reject)
        req.end(body)
      })
    } catch (error) {
      if (error instanceof ManagementError) throw error
      throw new ManagementError('transport_error')
    }
  }
  return Object.freeze(
    Object.fromEntries(Object.keys(operations).map((name) => [name, (input) => invoke(name, input)])),
  )
}
