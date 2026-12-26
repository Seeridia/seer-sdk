import fastify from 'fastify'
import { createAuth } from '@seeridia/authority-server/fastify'
import { page, port } from './page.mjs'

const app = fastify()
const auth = createAuth()
await app.register(auth.plugin())
app.get('/', (_req, reply) => reply.type('text/html; charset=utf-8').send(page))
app.get('/api/me', { preHandler: auth.requireSession() }, (req, reply) => {
  reply.header('Cache-Control', 'private, no-store')
  return req.auth.user
})
await app.listen({ host: '127.0.0.1', port })
