import { request } from 'node:https'
import { createSecureContext } from 'node:tls'
const bad = () => new Error('verification_unavailable')
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const validId = (value) => typeof value === 'string' && /^acc_[A-Za-z0-9_-]{8,96}$/.test(value)
export function createAdmission({ serviceOrigin, serviceKey, cert, key, ca, timeoutMs = 5000 }) {
  const origin = new URL(serviceOrigin)
  if (
    origin.protocol !== 'https:' ||
    origin.origin !== serviceOrigin ||
    !cert ||
    !key ||
    !ca ||
    typeof serviceKey !== 'string' ||
    !/^[\x21-\x7e]{32,256}$/.test(serviceKey) ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 100 ||
    timeoutMs > 30000
  )
    throw TypeError('invalid_admission_configuration')
  const secureContext = createSecureContext({ cert, key, ca, minVersion: 'TLSv1.2' })
  async function send(path, body, expected) {
    const encoded = Buffer.from(JSON.stringify(body))
    return new Promise((resolve, reject) => {
      const fail = () => reject(bad())
      const req = request(
        new URL('/internal/v1/access/' + path, origin),
        {
          method: 'POST',
          secureContext,
          rejectUnauthorized: true,
          agent: false,
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer ' + serviceKey,
            'content-length': encoded.byteLength,
          },
        },
        (res) => {
          res.on('error', fail)
          if (res.statusCode === 403 && (path === 'exchange' || path === 'check')) {
            res.resume()
            return resolve(null)
          }
          if (res.statusCode !== expected) {
            res.resume()
            return fail()
          }
          if (expected === 204) {
            res.resume()
            return resolve(null)
          }
          if (res.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
            res.resume()
            return fail()
          }
          const chunks = []
          let length = 0
          res.on('data', (chunk) => {
            length += chunk.length
            if (length > 32768) {
              res.destroy()
              fail()
            } else chunks.push(chunk)
          })
          res.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString()))
            } catch {
              fail()
            }
          })
        },
      )
      req.on('error', fail)
      req.end(encoded)
    }).catch(() => {
      throw bad()
    })
  }
  async function grant(path, body, status) {
    const v = await send(path, body, status)
    if (v === null) return null
    const expiresAt = Date.parse(v.expiresAt)
    if (
      !validId(v.accessId) ||
      (body.accessId && v.accessId !== body.accessId) ||
      typeof v.expiresAt !== 'string' ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Date.now()
    )
      throw bad()
    return { accessId: v.accessId, expiresAt }
  }
  return {
    async exchange({ idToken }) {
      if (!idToken || typeof idToken !== 'string' || idToken.length > 16384) throw bad()
      return grant('exchange', { idToken }, 201)
    },
    async check({ accessId }) {
      if (!validId(accessId)) throw bad()
      return grant('check', { accessId }, 200)
    },
    async release({ accessId }) {
      if (!validId(accessId)) throw bad()
      await send('release', { accessId }, 204)
    },
    async drainNotices(invalidate) {
      const data = await send('notices', { action: 'claim' }, 200)
      if (!Array.isArray(data?.items) || data.items.length > 25) throw bad()
      for (const { id, accessId, lease } of data.items) {
        if (!uuid.test(id) || !uuid.test(lease) || !validId(accessId)) throw bad()
        await invalidate(accessId)
        await send('notices', { action: 'ack', id, lease }, 204)
      }
      return data.items.length
    },
  }
}
