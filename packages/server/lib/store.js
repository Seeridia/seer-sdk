/** Values are opaque strings. All transitions compare against the exact live value. */
export function createMemoryStore() {
  const rows = new Map()
  let writes = 0
  function live(key) {
    const row = rows.get(key)
    if (!row) return null
    if (row.expiresAt > Date.now()) return row.value
    rows.delete(key)
    return null
  }
  return Object.freeze({
    persistent: false,
    async read(key) {
      return live(key)
    },
    async compareAndSet(key, expected, next, expiresAt) {
      if (live(key) !== expected) return false
      if (next === null) rows.delete(key)
      else rows.set(key, { value: next, expiresAt })
      if (++writes % 128 === 0) for (const id of rows.keys()) live(id)
      return true
    },
  })
}

const replace = `
local current = redis.call('GET', KEYS[1])
if ARGV[1] == 'absent' then
  if current then return 0 end
elseif current ~= ARGV[2] then
  return 0
end
if ARGV[3] == 'delete' then
  redis.call('DEL', KEYS[1])
else
  redis.call('SET', KEYS[1], ARGV[4], 'PXAT', ARGV[5])
end
return 1`

export function createRedisStore(client, { prefix = 'seer:auth:' } = {}) {
  if (typeof client?.sendCommand !== 'function' || typeof prefix !== 'string')
    throw new TypeError('Expected a node-redis client and a string prefix')
  return Object.freeze({
    persistent: true,
    async read(key) {
      const value = await client.sendCommand(['GET', prefix + key])
      if (value !== null && typeof value !== 'string') throw new Error('Invalid Redis reply')
      return value
    },
    async compareAndSet(key, expected, next, expiresAt) {
      const result = await client.sendCommand([
        'EVAL',
        replace,
        '1',
        prefix + key,
        expected === null ? 'absent' : 'match',
        expected ?? '',
        next === null ? 'delete' : 'write',
        next ?? '',
        String(expiresAt),
      ])
      if (result !== 0 && result !== 1) throw new Error('Invalid Redis reply')
      return result === 1
    },
  })
}

const now = 'floor(extract(epoch from clock_timestamp()) * 1000)::bigint'

export function createPostgresStore(pool) {
  if (typeof pool?.query !== 'function') throw new TypeError('Expected a PostgreSQL pool')
  return Object.freeze({
    persistent: true,
    async setup() {
      await pool.query(`CREATE TABLE IF NOT EXISTS seer_auth (
        key text PRIMARY KEY, value text NOT NULL, expires_at bigint NOT NULL
      )`)
      await pool.query('CREATE INDEX IF NOT EXISTS seer_auth_expiry ON seer_auth (expires_at)')
    },
    async prune() {
      const result = await pool.query(`DELETE FROM seer_auth WHERE expires_at <= ${now}`)
      return result.rowCount
    },
    async read(key) {
      const { rows } = await pool.query(
        `SELECT value FROM seer_auth WHERE key = $1 AND expires_at > ${now}`,
        [key],
      )
      return rows[0]?.value ?? null
    },
    async compareAndSet(key, expected, next, expiresAt) {
      if (next === null) {
        if (expected === null) return (await this.read(key)) === null
        const result = await pool.query(
          `DELETE FROM seer_auth WHERE key = $1 AND value = $2 AND expires_at > ${now}`,
          [key, expected],
        )
        return result.rowCount === 1
      }
      const result =
        expected === null
          ? await pool.query(
              `INSERT INTO seer_auth (key, value, expires_at) VALUES ($1, $2, $3)
             ON CONFLICT (key) DO UPDATE
             SET value = excluded.value, expires_at = excluded.expires_at
             WHERE seer_auth.expires_at <= ${now}`,
              [key, next, expiresAt],
            )
          : await pool.query(
              `UPDATE seer_auth SET value = $3, expires_at = $4
             WHERE key = $1 AND value = $2 AND expires_at > ${now}`,
              [key, expected, next, expiresAt],
            )
      return result.rowCount === 1
    },
  })
}
