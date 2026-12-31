import type { H3Event, EventHandler } from 'h3'
import type { AuthOptions, AccessPolicy, Connection, ServerSession } from '@seeridia/authority-server'
export type { Connection }
export {
  createPostgresStore,
  createRedisStore,
  createMemoryStore,
  AuthUnavailableError,
} from '@seeridia/authority-server'
export function createAuth(options?: AuthOptions | (() => AuthOptions)): {
  handler: EventHandler
  getConnections(): Promise<Connection[]>
  getSession(event: H3Event): Promise<ServerSession | null>
  guard(event: H3Event, policy?: AccessPolicy): Promise<ServerSession | Response>
}
