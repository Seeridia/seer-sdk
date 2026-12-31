import type { AuthOptions, AccessPolicy, Connection, ServerSession } from '@seeridia/authority-server'
export {
  createPostgresStore,
  createRedisStore,
  createMemoryStore,
  AuthUnavailableError,
} from '@seeridia/authority-server'
export type { AuthOptions, AccessPolicy, Connection, ServerSession }
export function createAuth(options?: AuthOptions | (() => AuthOptions)): {
  handlers: Record<'GET' | 'POST', (request: Request) => Promise<Response>>
  getConnections(): Promise<Connection[]>
  getSession(request?: Request): Promise<ServerSession | null>
  guard(request?: Request, policy?: AccessPolicy): Promise<ServerSession | Response>
}
