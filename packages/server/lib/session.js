import { denied, unavailable, Failure, hostCookies, setCookie } from './http.js'

const text = (value) => typeof value === 'string' && value.trim().length > 0
const active = (value) => Number.isSafeInteger(value?.expiresAt) && value.expiresAt > Date.now()

// Project again after every host hook and storage read. A host user object may
// contain authorization data that must never appear in a session response.
function publicUser(user) {
  if (!text(user?.id) || !text(user.displayName)) throw denied()
  const result = { id: user.id, displayName: user.displayName }
  for (const name of ['username', 'email', 'avatarUrl']) if (text(user[name])) result[name] = user[name]
  return result
}

function serverSession(value) {
  return {
    issuer: value.issuer,
    subject: value.subject,
    user: publicUser(value.user),
    expiresAt: value.expiresAt,
  }
}

export async function authorize(policy, value, request) {
  if (policy && (await policy({ ...serverSession(value), request })) !== true) throw denied()
}

export function sessions(config, request, state) {
  const { admission, bridge, issuer, clientId } = config
  const context = (value) => ({ issuer, clientId, subject: value.subject })
  const access = (value) => ({ ...context(value), accessId: value.accessId })

  async function release(value) {
    if (
      admission &&
      value?.issuer === issuer &&
      value.clientId === clientId &&
      text(value.accessId) &&
      text(value.subject)
    ) {
      // Revocation is committed locally first. A remote failure cannot restore access.
      try {
        await admission.release(access(value))
      } catch {
        // Reporting must never turn local revocation into a failed request.
        try {
          await config.onDiagnostic?.({ code: 'release_failed' })
        } catch {}
      }
    }
  }

  function grant(result, expectedId) {
    if (result === null) throw denied()
    if (!text(result?.accessId) || !Number.isSafeInteger(result.expiresAt)) throw unavailable()
    if (!active(result) || (expectedId !== undefined && result.accessId !== expectedId)) throw denied()
    return result
  }

  async function resolve({ identity, idToken }) {
    const value = { ...context(identity), expiresAt: Date.now() + config.sessionTtlMs }
    let retained = false
    try {
      if (admission) {
        const result = grant(await admission.exchange({ ...context(identity), idToken }))
        value.accessId = result.accessId
        value.expiresAt = Math.min(value.expiresAt, result.expiresAt)
      }
      const user = config.resolveUser ? await config.resolveUser(identity) : identity.user
      if (user?.status === 'review') {
        if (typeof user.reference !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(user.reference))
          throw denied()
        return { status: 'review', reference: user.reference }
      }
      value.user = publicUser(user)
      await authorize(config.authorize, value, request)
      if (!active(value)) throw denied()
      retained = true
      return { session: value }
    } finally {
      if (!retained) await release(value)
    }
  }

  async function check(value) {
    if (value?.issuer !== issuer || value.clientId !== clientId || !text(value.subject) || !active(value))
      throw denied()
    if (admission) {
      if (!text(value.accessId)) throw denied()
      const result = grant(await admission.check(access(value)), value.accessId)
      value.expiresAt = Math.min(value.expiresAt, result.expiresAt)
    } else if (value.accessId !== undefined) throw denied()
    return value
  }

  async function read() {
    const stored = bridge ? await bridge.readSession(request) : await state.current()
    if (stored === null) return null
    const value = { ...stored }
    try {
      await check(value)
    } catch (error) {
      if (error instanceof Failure && error.code === 'access_denied') {
        if (bridge) {
          await bridge.destroySession({ request, session: stored })
          await release(stored)
        } else await release((await state.revoke())?.previous)
      }
      throw error
    }
    await authorize(config.authorize, value, request)
    // A stale positive check cannot resurrect a revoked or rotated local session.
    if (bridge) {
      const latest = await bridge.readSession(request)
      if (
        !latest ||
        latest.issuer !== value.issuer ||
        latest.subject !== value.subject ||
        latest.clientId !== value.clientId ||
        latest.accessId !== value.accessId ||
        latest.sessionId !== value.sessionId ||
        latest.user?.id !== value.user?.id
      )
        throw denied()
      value.expiresAt = Math.min(value.expiresAt, latest.expiresAt)
    } else {
      const latest = await state.confirm(value.expiresAt)
      if (!latest) throw denied()
      value.expiresAt = latest.expiresAt
    }
    if (!active(value)) throw denied()
    return serverSession(value)
  }

  async function destroy(session, response) {
    const clears = await bridge.destroySession({ request, session })
    await release(session)
    if (clears) hostCookies(response, clears)
  }

  async function start(input, checks, response) {
    if (bridge) {
      const old = await bridge.readSession(request)
      if (old) await destroy(old, response)
    }
    const { previous, cookie } = await state.start(input, checks)
    await release(previous)
    setCookie(response, config.flowCookie, config.secure, cookie, config.transactionTtlMs)
    return response
  }

  async function cancel(attempt, response) {
    if (bridge) {
      const current = await bridge.readSession(request)
      if (current?.issuer === issuer && current.clientId === clientId && current.loginAttempt === attempt) {
        await destroy(current, response)
        return response
      }
    }
    const cancelled = await state.cancel(attempt)
    if (cancelled?.clear) setCookie(response, config.sessionCookie, config.secure)
    await release(cancelled?.previous)
    return response
  }

  async function issue(value, response, attempt) {
    let prepared
    let committed = false
    try {
      if (attempt) {
        await check(value)
        await authorize(config.authorize, value, request)
      }
      if (!active(value)) throw denied()
      if (bridge) {
        const session = structuredClone(value)
        if (attempt) session.loginAttempt = attempt
        prepared = await bridge.createSession({ request, session })
        if (typeof prepared?.discard !== 'function') throw unavailable()
      }
      const { cookie } = await state.commit(value)
      if (bridge) {
        hostCookies(response, prepared.setCookie)
      } else {
        setCookie(response, config.sessionCookie, config.secure, cookie, value.expiresAt - Date.now())
      }
      committed = true
      setCookie(response, config.flowCookie, config.secure)
      return response
    } finally {
      if (!committed) {
        try {
          if (typeof prepared?.discard === 'function') await prepared.discard()
        } finally {
          await release(value)
        }
      }
    }
  }

  async function logout(response) {
    const removed = await state.logout()
    setCookie(response, config.flowCookie, config.secure)
    if (!bridge) setCookie(response, config.sessionCookie, config.secure)
    try {
      if (bridge) {
        const session = await bridge.readSession(request)
        const clears = await bridge.destroySession({ request, session })
        if (clears) hostCookies(response, clears)
        removed.push(session)
      }
    } finally {
      await Promise.all(removed.map(release))
    }
    return response
  }

  return { start, cancel, resolve, read, issue, logout, release }
}
