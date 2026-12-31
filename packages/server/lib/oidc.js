import * as oidc from 'openid-client'
import { createHmac } from 'node:crypto'
import { connectionId, denied, invalid, unavailable, Failure } from './http.js'

async function discover(config) {
  const execute = [oidc.enableNonRepudiationChecks]
  if (config.provider.protocol === 'http:') execute.push(oidc.allowInsecureRequests)
  const client = await oidc.discovery(
    config.provider,
    config.clientId,
    { id_token_signed_response_alg: 'RS256' },
    oidc.ClientSecretBasic(config.clientSecret),
    { execute, timeout: 5, [oidc.customFetch]: config.fetch },
  )
  const meta = client.serverMetadata()
  const supports = (values, value) => Array.isArray(values) && values.includes(value)
  if (
    meta.issuer !== config.issuer ||
    !supports(meta.id_token_signing_alg_values_supported, 'RS256') ||
    !supports(meta.code_challenge_methods_supported, 'S256') ||
    !supports(meta.token_endpoint_auth_methods_supported, 'client_secret_basic')
  )
    throw unavailable()
  for (const key of ['authorization_endpoint', 'token_endpoint', 'userinfo_endpoint', 'jwks_uri']) {
    const endpoint = new URL(meta[key])
    if (
      endpoint.origin !== config.provider.origin ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    )
      throw unavailable()
  }
  return client
}

function profile(config, subject, info, granted) {
  // Absent scope means the original request was granted. Never trust extra claims.
  const scopes = granted === undefined ? config.scopes :
    config.scopes.filter(scope => typeof granted === 'string' && granted.split(' ').includes(scope))
  const id = createHmac('sha256', config.publicIdSecret)
    .update(JSON.stringify([config.issuer, config.clientId, subject]))
    .digest('base64url')
  const text = (value) => (typeof value === 'string' ? value.trim() : '')
  const user = { id, displayName: 'SEER user' }
  if (scopes.includes('profile')) {
    const username = text(info.preferred_username)
    user.displayName = text(info.name) || username || user.displayName
    if (username) user.username = username
    if (text(info.picture) && URL.canParse(info.picture) && new URL(info.picture).protocol === 'https:')
      user.avatarUrl = info.picture
  }
  if (scopes.includes('email') && info.email_verified === true && text(info.email))
    user.email = info.email
  return user
}

export function provider(config) {
  let pending
  function client() {
    // Share discovery across requests, including the in-flight work. A failure is retryable.
    return (pending ??= discover(config).catch(() => {
      pending = undefined
      throw unavailable()
    }))
  }

  async function connections() {
    const url = new URL('/api/v1/identity/connections', config.provider)
    url.searchParams.set('client_id', config.clientId)
    const response = await (config.fetch ?? fetch)(url.href, {
      method: 'GET',
      headers: { accept: 'application/json' },
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    })
    // Only older issuers lack this endpoint. An empty list explicitly disables shortcuts.
    if (response.status === 404) return null
    if ([400, 401, 403].includes(response.status)) throw denied()
    if (response.status !== 200) throw unavailable()
    const data = await response.json()
    if (!Array.isArray(data?.connections)) throw unavailable()
    const seen = new Set()
    return data.connections.map(({ id, label }) => {
      if (
        !connectionId(id) || seen.has(id) ||
        typeof label !== 'string' || !label.trim() || label.length > 64 || /[\p{Cc}\p{Cf}]/u.test(label)
      )
        throw unavailable()
      seen.add(id)
      return { id, label }
    })
  }

  async function begin(method, embedded) {
    if (method && method !== 'passkey') {
      const allowed = await connections()
      if (allowed === null ? method !== 'github' : !allowed.some(({ id }) => id === method)) throw invalid()
    }
    const connection = await client()
    const checks = {
      expectedState: (embedded ? 'frame.' : '') + oidc.randomState(),
      expectedNonce: oidc.randomNonce(),
      pkceCodeVerifier: oidc.randomPKCECodeVerifier(),
      idTokenExpected: true,
    }
    const url = oidc.buildAuthorizationUrl(connection, {
      redirect_uri: config.callback,
      response_type: 'code',
      scope: config.scopes.join(' '),
      state: checks.expectedState,
      nonce: checks.expectedNonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(checks.pkceCodeVerifier),
      code_challenge_method: 'S256',
    })
    if (method) url.searchParams.set('seer_method', method)
    return { checks, url }
  }

  async function redeem(url, checks) {
    if (url.searchParams.has('error')) {
      const code = url.searchParams.get('error')
      if (['temporarily_unavailable', 'server_error'].includes(code)) throw unavailable()
      throw denied()
    }
    const connection = await client()
    try {
      const tokens = await oidc.authorizationCodeGrant(connection, url, checks)
      const claims = tokens.claims()
      const audience = claims?.aud
      const now = Math.floor(Date.now() / 1000)
      if (
        !tokens.id_token ||
        !claims ||
        claims.iss !== config.issuer ||
        !(
          audience === config.clientId ||
          (Array.isArray(audience) && audience.length === 1 && audience[0] === config.clientId)
        ) ||
        (claims.azp !== undefined && claims.azp !== config.clientId) ||
        claims.nonce !== checks.expectedNonce ||
        !Number.isFinite(claims.exp) ||
        claims.exp <= now ||
        !Number.isFinite(claims.iat) ||
        claims.iat > now + 60 ||
        typeof claims.sub !== 'string' ||
        !claims.sub.trim()
      )
        throw denied()
      const info = await oidc.fetchUserInfo(connection, tokens.access_token, claims.sub)
      if (info.sub !== claims.sub) throw denied()
      return {
        identity: { issuer: config.issuer, subject: claims.sub, user: profile(config, claims.sub, info, tokens.scope) },
        idToken: tokens.id_token,
      }
    } catch (error) {
      if (error instanceof Failure) throw error
      if (error instanceof oidc.ResponseBodyError && error.error === 'invalid_grant') throw denied()
      if (
        error instanceof oidc.ClientError &&
        [
          'OAUTH_JWT_CLAIM_COMPARISON_FAILED',
          'OAUTH_JSON_ATTRIBUTE_COMPARISON_FAILED',
          'OAUTH_JWT_TIMESTAMP_CHECK_FAILED',
          'OAUTH_INVALID_RESPONSE',
        ].includes(error.code)
      )
        throw denied()
      throw unavailable()
    }
  }
  return { begin, redeem, connections }
}
