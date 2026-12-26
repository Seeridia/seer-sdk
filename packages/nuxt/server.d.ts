import type { H3Event, EventHandler } from 'h3'
import type { AuthOptions, AccessPolicy, ServerSession } from '@seeridia/authority-server'
export {
  createPostgresStore,
  createRedisStore,
  createMemoryStore,
  AuthUnavailableError,
} from '@seeridia/authority-server'
export function createAuth(options?: AuthOptions | (() => AuthOptions)): {
  handler: EventHandler
  getSession(event: H3Event): Promise<ServerSession | null>
  guard(event: H3Event, policy?: AccessPolicy): Promise<ServerSession | Response>
}
