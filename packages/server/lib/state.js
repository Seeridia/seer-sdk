import { randomBytes } from 'node:crypto'
import { digest } from './config.js'
import { Failure, denied, expired, readCookie, unavailable } from './http.js'

const random = () => randomBytes(32).toString('base64url')
const matches = (part, handle) => part && handle && part.proof === digest(handle.proof)
const live = (part) => part && part.expiresAt > Date.now()
const issuedBy = (record, flow) =>
  !record.flow && live(record.session?.origin) && matches(record.session.origin, flow)

// One browser record lets logout, cancellation and session rotation compete with
// the final sign-in commit in a single CAS, even on separate server instances.
// Flow and session proofs are independent and rotated on each successful issuance.
export function state(config, request) {
  const flow = readCookie(request, config.flowCookie)
  const session = config.bridge ? null : readCookie(request, config.sessionCookie)
  const key = (id) => config.namespace + ':' + digest(id)
  const binding = session ? digest(session.id + '.' + session.proof) : null
  const ownsSession = (id, record) =>
    (id === session?.id && matches(record.session, session)) ||
    (id === flow?.id && issuedBy(record, flow))
  const ownsFlow = (id, record) =>
    (id === flow?.id && matches(record.flow, flow)) ||
    (id === session?.id && record.flow?.original === binding)

  async function load(id) {
    const raw = await config.store.read(key(id))
    const record = raw === null ? {} : JSON.parse(raw)
    if (!live(record.flow)) delete record.flow
    if (!live(record.session)) delete record.session
    return { record, raw }
  }

  // The mutator is synchronous and side-effect free. Retry only a known CAS conflict.
  async function update(id, mutate) {
    for (let i = 0; i < 12; i++) {
      const { record, raw } = await load(id)
      const result = mutate(record)
      if (!result) return null
      const expiresAt = Math.max(record.flow?.expiresAt ?? 0, record.session?.expiresAt ?? 0)
      const next = expiresAt ? JSON.stringify(record) : null
      if (await config.store.compareAndSet(key(id), raw, next, expiresAt)) return result
    }
    throw unavailable()
  }

  // A revoked local proof still binds the flow to the initiating browser.
  // A different host session appearing after the switch must block issuance.
  async function owner() {
    if (config.bridge && (await config.bridge.readSession(request)) !== null) throw expired()
    return binding
  }

  async function start(params, checks) {
    const original = await owner()
    const proof = random()
    const fresh = random()
    const id = session?.id ?? flow?.id ?? fresh
    function replace(record) {
      if (record.session && !matches(record.session, session)) return null
      if (record.flow && !ownsFlow(id, record)) return null
      const previous = record.session?.value ?? record.flow?.result?.session
      delete record.session
      record.flow = {
        proof: digest(proof),
        original,
        enhanced: !!config.admission,
        bridged: !!config.bridge,
        ...params,
        checks,
        phase: 'open',
        expiresAt: Date.now() + config.transactionTtlMs,
      }
      return { previous }
    }
    const updated = await update(id, replace)
    if (updated) return { ...updated, cookie: id + '.' + proof }
    if (!(await update(fresh, replace))) throw unavailable()
    return { cookie: fresh + '.' + proof }
  }

  function changeFlow(mutate) {
    if (!flow) throw expired()
    return update(flow.id, (record) => {
      if (
        !matches(record.flow, flow) ||
        record.flow.enhanced !== !!config.admission ||
        record.flow.bridged !== !!config.bridge
      )
        throw expired()
      return mutate(record.flow, record)
    })
  }

  async function claimCallback(state) {
    const original = await owner()
    return changeFlow((current) => {
      if (current.original !== original) throw expired()
      if (current.phase !== 'open' || current.checks.expectedState !== state) throw expired()
      const { checks, attempt } = current
      current.phase = 'verifying'
      delete current.checks
      return { checks, attempt, embedded: current.embedded === true }
    })
  }

  function ready(result) {
    return changeFlow((current) => {
      if (current.phase !== 'verifying') throw expired()
      current.phase = 'ready'
      current.result = result
      return true
    })
  }

  async function claimResult(attempt) {
    const original = await owner()
    return changeFlow((current, record) => {
      if (current.original !== original) throw expired()
      if (current.attempt !== attempt) throw expired()
      if (current.phase === 'cancelled') throw new Failure('cancelled', 409)
      if (['open', 'verifying'].includes(current.phase)) return null
      if (current.phase !== 'ready') throw expired()
      const { result, returnTo } = current
      if (result.session) {
        current.phase = 'issuing'
        delete current.result
      } else delete record.flow
      return { result, returnTo }
    })
  }

  async function commit(value) {
    const original = await owner()
    const proof = random()
    return changeFlow((current, record) => {
      if (current.original !== original || current.phase !== 'issuing') throw expired()
      if (!live(value)) throw denied()
      delete record.flow
      if (config.bridge && current.attempt) {
        // A request already in flight lacks the newly issued host cookie.
        // Retain only a short-lived receipt so it cannot report a false success.
        record.flow = {
          proof: current.proof,
          attempt: current.attempt,
          expiresAt: current.expiresAt,
          phase: 'committed',
        }
      } else if (!config.bridge) {
        // A cancellation sent before Set-Cookie reached the browser still has
        // the login proof. It may revoke this one issuance, never read it.
        const origin = { proof: current.proof, attempt: current.attempt, expiresAt: current.expiresAt }
        record.session = { proof: digest(proof), value, expiresAt: value.expiresAt, origin }
      }
      return { cookie: flow.id + '.' + proof }
    })
  }

  async function cancel(attempt) {
    // The browser may already have applied both Set-Cookie headers even though
    // the opener has not received the response body yet.
    for (const id of new Set([flow?.id, session?.id].filter(Boolean))) {
      const cancelled = await update(id, (record) => {
        if (ownsSession(id, record) && record.session.origin?.attempt === attempt) {
          const clear = id === session?.id && matches(record.session, session)
          const previous = record.session.value
          delete record.session
          return { previous, clear }
        }
        if (id !== flow?.id || !matches(record.flow, flow) || record.flow.attempt !== attempt)
          return null
        if (record.flow.phase === 'committed') throw new Failure('already_committed', 409)
        const previous = record.flow.result?.session
        if (record.flow.embedded) {
          // A late iframe poll can distinguish cancellation until the original expiry.
          record.flow.phase = 'cancelled'
          delete record.flow.checks
          delete record.flow.result
          delete record.flow.returnTo
        } else delete record.flow
        return { previous }
      })
      if (cancelled) return cancelled
    }
  }

  async function current() {
    if (!session) return null
    const { record } = await load(session.id)
    return matches(record.session, session) ? record.session.value : null
  }

  async function confirm(expiresAt) {
    if (!session) return null
    const value = await current()
    if (!value || value.expiresAt <= expiresAt) return value
    return update(session.id, (record) => {
      if (!matches(record.session, session)) return null
      record.session.expiresAt = Math.min(record.session.expiresAt, expiresAt)
      record.session.value.expiresAt = record.session.expiresAt
      return record.session.value
    })
  }

  async function revoke() {
    if (!session) return
    return update(session.id, (record) => {
      if (!matches(record.session, session)) return null
      const previous = record.session.value
      delete record.session
      return { previous }
    })
  }

  async function logout() {
    const removed = []
    const ids = new Set([flow?.id, session?.id].filter(Boolean))
    for (const id of ids) {
      const values = await update(id, (record) => {
        const revoke = ownsSession(id, record)
        if (!revoke && !ownsFlow(id, record)) return null
        const pending = record.flow?.result?.session
        const active = revoke && record.session.value
        delete record.flow
        if (revoke) delete record.session
        return [pending, active]
      })
      if (values) removed.push(...values)
    }
    return removed
  }

  return { start, claimCallback, ready, claimResult, commit, cancel, current, confirm, revoke, logout }
}
