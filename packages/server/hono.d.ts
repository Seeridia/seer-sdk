import type { Handler, MiddlewareHandler } from 'hono'
import type { AccessPolicy, Auth, AuthOptions, ServerSession } from './index.js'
export * from './index.js'
export type AuthEnv = { Variables: { auth: ServerSession } }
export function createAuth(options?: AuthOptions): Auth & {
  handler(): Handler
  requireSession(policy?: AccessPolicy): MiddlewareHandler<AuthEnv>
}
