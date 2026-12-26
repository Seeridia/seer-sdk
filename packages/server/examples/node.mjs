import { createServer } from 'node:http'
import { createAuth, sendResponse, toRequest } from '@seeridia/authority-server/node'
import { page, port } from './page.mjs'

const auth = createAuth()
const handle = auth.handler()
createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page)
    return
  }
  if (req.method === 'GET' && req.url === '/api/me') {
    const session = await auth.guard(toRequest(req, auth.appUrl))
    const response = !Object.hasOwn(session, 'user')
      ? session
      : Response.json(session.user, { headers: { 'cache-control': 'private, no-store' } })
    return sendResponse(res, response)
  }
  return handle(req, res)
}).listen(port, '127.0.0.1')
