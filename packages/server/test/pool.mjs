export function trackDisconnects(pool) {
  // pg-pool can resolve end() after scheduling client.end(), before the
  // sockets have closed. Stopping Postgres then races the final disconnect.
  const disconnects = []
  pool.on('connect', (client) => {
    disconnects.push(new Promise((resolve) => client.once('end', resolve)))
  })
  return async () => {
    await pool.end()
    await Promise.all(disconnects)
  }
}
