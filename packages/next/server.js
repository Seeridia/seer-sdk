import 'server-only'
import { headers } from 'next/headers.js'
import { createAuth as serverAuth } from '@seeridia/authority-server'
export {
  createPostgresStore,
  createRedisStore,
  createMemoryStore,
  AuthUnavailableError,
} from '@seeridia/authority-server'

// Lazy creation permits static builds without production runtime secrets.
export function createAuth(options = {}) {
  let instance
  const server = () => (instance ??= serverAuth(typeof options === 'function' ? options() : options))
  const handle = (request) => {
    const url = new URL(request.url)
    const target = server().appUrl + url.pathname + url.search
    return server().handle(new Request(target, request))
  }
  async function currentRequest() {
    const origin = server().appUrl
    const incoming = await headers()
    return new Request(new URL(server().basePath + '/session', origin), { headers: incoming })
  }
  return {
    handlers: { GET: handle, POST: handle },
    getConnections: () => server().getConnections(),
    getSession: async (request) => server().getSession(request ?? (await currentRequest())),
    guard: async (request, policy) => server().guard(request ?? (await currentRequest()), policy),
  }
}
