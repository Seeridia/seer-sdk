import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { createAuth, createMemoryStore } from '@seeridia/authority-server'

const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
})
const otherKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url')
const defaultIssuer = 'https://issuer.test/path/oidc'
export { defaultIssuer as issuer }
export const appUrl = 'https://site.test'
export const attempt = '0123456789abcdef0123456789abcdef'
export const clientId = 'reader'
export const clientSecret = randomUUID()
export const subject = 'private-oidc-subject'
export const profile = {
  sub: subject,
  name: 'Reader',
  preferred_username: 'reader',
  email: 'user@example.test',
  email_verified: true,
  picture: 'https://site.test/icon.png',
  groups: ['staff'],
}

export function provider({ issuer: base } = {}) {
  const issuer = base ?? defaultIssuer
  const metadata = {
    issuer,
    authorization_endpoint: issuer + '/authorize',
    token_endpoint: issuer + '/token',
    jwks_uri: issuer + '/jwks',
    userinfo_endpoint: issuer + '/userinfo',
    code_challenge_methods_supported: ['S256'],
    id_token_signing_alg_values_supported: ['RS256'],
    token_endpoint_auth_methods_supported: ['client_secret_basic'],
    response_types_supported: ['code'],
    authorization_response_iss_parameter_supported: true,
  }
  const requests = new Map()
  const calls = { discovery: 0, token: 0, jwks: 0, userinfo: 0 }
  const settings = {
    metadata,
    connections: () => new Response(null, { status: 404 }),
    claims: {},
    user: { ...profile },
    badSignature: false,
    offline: false,
  }
  const failures = []
  async function fetch(input, init) {
    const req = new Request(input, init)
    if (settings.offline) throw new Error('private network diagnostic')
    try {
      assert.equal(req.redirect, 'manual')
      if (req.url === new URL('/api/v1/identity/connections?client_id=' + clientId, issuer).href) {
        assert.equal(req.method, 'GET')
        assert.equal(req.headers.has('authorization') || req.headers.has('cookie'), false)
        return settings.connections()
      }
      if (req.url === issuer + '/.well-known/openid-configuration') {
        calls.discovery++
        assert.equal(req.method, 'GET')
        return Response.json(metadata)
      }
      if (req.url === issuer + '/token') {
        calls.token++
        assert.equal(req.method, 'POST')
        const authorization = req.headers.get('authorization')
        assert.match(authorization, /^Basic /)
        const basic = Buffer.from(authorization.slice(6), 'base64').toString()
        assert.equal(decodeURIComponent(basic), clientId + ':' + clientSecret)
        const form = new URLSearchParams(await req.text())
        const code = form.get('code')
        const params = requests.get(code)
        assert.ok(params)
        requests.delete(code)
        assert.equal(form.get('grant_type'), 'authorization_code')
        assert.equal(form.get('redirect_uri'), params.get('redirect_uri'))
        assert.equal(
          createHash('sha256').update(form.get('code_verifier')).digest('base64url'),
          params.get('code_challenge'),
        )
        const now = Math.floor(Date.now() / 1000)
        const claims = {
          iss: issuer,
          sub: subject,
          aud: clientId,
          iat: now,
          exp: now + 120,
          nonce: params.get('nonce'),
          ...settings.claims,
        }
        const body = encode({ alg: 'RS256', kid: 'fixture' }) + '.' + encode(claims)
        const id_token =
          body +
          '.' +
          sign('RSA-SHA256', Buffer.from(body), settings.badSignature ? otherKey : privateKey).toString(
            'base64url',
          )
        return Response.json({
          access_token: 'private-access-token',
          scope: settings.grantedScope,
          id_token,
          token_type: 'Bearer',
          expires_in: 120,
        })
      }
      if (req.url === issuer + '/jwks') {
        calls.jwks++
        assert.equal(req.method, 'GET')
        return Response.json({
          keys: [
            {
              ...publicKey.export({ format: 'jwk' }),
              kid: 'fixture',
              alg: 'RS256',
              use: 'sig',
            },
          ],
        })
      }
      if (req.url === issuer + '/userinfo') {
        calls.userinfo++
        assert.equal(req.method, 'GET')
        assert.equal(req.headers.get('authorization'), 'Bearer private-access-token')
        return Response.json(settings.user)
      }
      assert.fail('unexpected provider endpoint')
    } catch (error) {
      failures.push(error)
      throw error
    }
  }
  function callback(location) {
    const params = new URL(location).searchParams
    const code = randomUUID()
    requests.set(code, params)
    const url = new URL(params.get('redirect_uri'))
    url.search = new URLSearchParams({
      state: params.get('state'),
      iss: issuer,
      code,
    })
    return url
  }
  const options = {
    issuer,
    appUrl,
    clientId,
    clientSecret,
    fetch,
    store: createMemoryStore(),
  }
  return { options, settings, calls, callback, failures }
}

export function request(path, body, cookie = '', headers = {}) {
  return new Request(new URL(path, appUrl), {
    headers: {
      cookie,
      ...(body !== undefined ? { origin: appUrl } : {}),
      ...headers,
    },
    ...(body !== undefined ? { method: 'POST', body: new URLSearchParams(body) } : {}),
  })
}

export function cookies(response) {
  return response.headers
    .getSetCookie()
    .filter((v) => !v.includes('Max-Age=0'))
    .map((v) => v.split(';')[0])
    .join('; ')
}

export function setup(overrides = {}) {
  const server = provider()
  const auth = createAuth({ ...server.options, ...overrides })
  const send = (route, body, cookie, headers) => auth.handle(request('/auth/' + route, body, cookie, headers))
  async function login(body = {}, prior = '') {
    const response = await send('login', body, prior)
    assert.equal(response.status, 303)
    const location = response.headers.get('location')
    const url = server.callback(location)
    const cookie = [cookies(response), prior].filter(Boolean).join('; ')
    return {
      url,
      cookie,
      response,
      params: new URL(location).searchParams,
      callback: () => auth.handle(request(url, undefined, cookie)),
    }
  }
  return { ...server, auth, send, login }
}

export function admission() {
  const grant = { accessId: 'acc_fixture', expiresAt: Date.now() + 120000 }
  const calls = []
  return {
    grant,
    calls,
    adapter: {
      async exchange(data) {
        calls.push(['exchange', data])
        return grant
      },
      async check(data) {
        calls.push(['check', data])
        return grant
      },
      async release(data) {
        calls.push(['release', data])
      },
    },
  }
}
