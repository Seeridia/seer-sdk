import { defineEventHandler, sendWebResponse, toWebRequest, getRequestHeaders } from 'h3'
import { createAuth as createServer } from '@seeridia/authority-server'
export {
  createPostgresStore,
  createRedisStore,
  createMemoryStore,
  AuthUnavailableError,
} from '@seeridia/authority-server'
export function createAuth(options = {}) {
  let instance
  const auth = () => (instance ??= createServer(typeof options === 'function' ? options() : options))
  // Authorization must not attach a data listener to an application's POST body.
  function headerRequest(event) {
    const path = event.path
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw TypeError('Invalid path')
    return new Request(auth().appUrl + path, { method: event.method, headers: getRequestHeaders(event) })
  }
  function configuredRequest(event) {
    const req = toWebRequest(event)
    const url = new URL(req.url)
    return new Request(auth().appUrl + url.pathname + url.search, req)
  }
  return {
    handler: defineEventHandler(async (event) =>
      sendWebResponse(event, await auth().handle(configuredRequest(event))),
    ),
    getConnections: () => auth().getConnections(),
    getSession: (event) => auth().getSession(headerRequest(event)),
    guard: async (event, policy) => auth().guard(headerRequest(event), policy),
  }
}
