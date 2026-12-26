import { Hono } from 'hono'
import { serve } from '@hono/node-server'
import { createAuth } from '@seeridia/authority-server/hono'
import { page, port } from './page.mjs'

const app = new Hono()
const auth = createAuth()
app.all(auth.basePath + '/*', auth.handler())
app.get('/', (c) => c.html(page))
app.get('/api/me', auth.requireSession(), (c) => {
  c.header('Cache-Control', 'private, no-store')
  return c.json(c.get('auth').user)
})
serve({ fetch: app.fetch, hostname: '127.0.0.1', port, overrideGlobalObjects: false })
