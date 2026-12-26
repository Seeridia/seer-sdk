import { createServer } from 'node:http'
import { Pool } from 'pg'
import { createClient } from 'redis'
import express from 'express'
import fastify from 'fastify'
import { Hono } from 'hono'
import {
  createAuth,
  createPostgresStore,
  createRedisStore,
  type AdmissionAdapter,
  type ServerSession,
} from '@seeridia/authority-server'
import { createAuth as nodeAuth } from '@seeridia/authority-server/node'
import { createAuth as expressAuth } from '@seeridia/authority-server/express'
import { createAuth as fastifyAuth } from '@seeridia/authority-server/fastify'
import { createAuth as honoAuth, type AuthEnv } from '@seeridia/authority-server/hono'

const admission: AdmissionAdapter = {
  async exchange({ idToken }) {
    return idToken ? { accessId: 'demo', expiresAt: Date.now() + 1000 } : null
  },
  async check({ accessId }) {
    return { accessId, expiresAt: Date.now() + 1000 }
  },
  async release({ accessId }) {
    void accessId
  },
}
const store = createPostgresStore(new Pool())
const auth = createAuth({
  store,
  admission,
  onDiagnostic({ code }) {
    const reason: 'release_failed' = code
    void reason
  },
  resolveUser: ({ user }) => (user.id ? user : { status: 'review', reference: 'pending' }),
  authorize: ({ subject }) => subject.length > 0,
})
declare const request: Request
const session: Promise<ServerSession | null> = auth.getSession(request)
void session
createServer(nodeAuth({ store: createRedisStore(createClient()) }).handler())
const e = expressAuth({ store })
const web = express()
web.use(e.basePath, e.router())
web.get('/private', e.requireSession(), (req, res) => res.json(req.auth?.user))
const f = fastifyAuth({ store })
const server = fastify()
server.register(f.plugin())
server.get('/private', { preHandler: f.requireSession() }, (req) => req.auth?.user)
const h = honoAuth({ store })
const app = new Hono<AuthEnv>()
app.all('/auth/*', h.handler())
app.get('/private', h.requireSession(), (c) => c.json(c.get('auth').user))
