import express from 'express'
import { createAuth } from '@seeridia/authority-server/express'
import { page, port } from './page.mjs'

const app = express()
const auth = createAuth()
app.use(auth.basePath, auth.router())
app.get('/', (_req, res) => res.type('html').send(page))
app.get('/api/me', auth.requireSession(), (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(req.auth.user)
})
app.listen(port, '127.0.0.1')
