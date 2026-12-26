import type { RequestHandler } from 'express'
import type { AccessPolicy, Auth, AuthOptions, ServerSession } from './index.js'
export * from './index.js'
declare global {
  namespace Express {
    interface Request {
      auth?: ServerSession
    }
  }
}
export function createAuth(options?: AuthOptions): Auth & {
  router(): RequestHandler
  requireSession(policy?: AccessPolicy): RequestHandler
}
