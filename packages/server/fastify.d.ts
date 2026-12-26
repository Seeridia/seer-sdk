import type { FastifyPluginAsync, preHandlerAsyncHookHandler } from 'fastify'
import type { AccessPolicy, Auth, AuthOptions, ServerSession } from './index.js'
export * from './index.js'
declare module 'fastify' {
  interface FastifyRequest {
    auth?: ServerSession
  }
}
export function createAuth(options?: AuthOptions): Auth & {
  plugin(): FastifyPluginAsync
  requireSession(policy?: AccessPolicy): preHandlerAsyncHookHandler
}
