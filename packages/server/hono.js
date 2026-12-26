import { createAuth as createServer } from './index.js'
export * from './index.js'

export function createAuth(options = {}) {
  const auth = createServer(options)
  function handler() {
    return (c) => auth.handle(c.req.raw)
  }
  function requireSession(policy) {
    return async (c, next) => {
      const result = await auth.guard(c.req.raw, policy)
      // Node adapters can replace global Response. Require a verified session to continue.
      if (!Object.hasOwn(result, 'user')) return result
      c.set('auth', result)
      return next()
    }
  }
  return { ...auth, handler, requireSession }
}
