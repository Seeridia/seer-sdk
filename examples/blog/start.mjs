import { createServer } from 'node:http'
import { toRequest, sendResponse } from '@seeridia/authority-server/node'
import { createSite } from './host.mjs'
const site = createSite()
createServer(async (req, res) => {
  try {
    await sendResponse(res, await site(toRequest(req, process.env.SEER_APP_URL)))
  } catch {
    res.writeHead(503, { 'cache-control': 'no-store' }).end()
  }
}).listen(Number(process.env.PORT || 4100), '127.0.0.1')
