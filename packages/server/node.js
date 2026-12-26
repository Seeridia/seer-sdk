import { createAuth as createServer } from './index.js'
import { failure, invalid, problem } from './lib/http.js'

export * from './index.js'

export function toRequest(req, appUrl, { body, headersOnly = false } = {}) {
  const path = req.originalUrl ?? req.url
  if (
    typeof path !== 'string' ||
    !path.startsWith('/') ||
    path.startsWith('//') ||
    path.includes('\\') ||
    path.includes('#')
  )
    throw invalid()
  const headers = new Headers()
  for (let i = 0; i < req.rawHeaders.length; i += 2)
    headers.append(req.rawHeaders[i], req.rawHeaders[i + 1])
  const method = req.method
  const hasBody =
    !headersOnly &&
    method === 'POST' &&
    (headers.has('transfer-encoding') || Number(headers.get('content-length')) > 0)
  return new Request(new URL(appUrl).origin + path, {
    method,
    headers,
    ...(hasBody ? { body: body ?? req, duplex: 'half' } : {}),
  })
}

export async function sendResponse(res, response) {
  res.statusCode = response.status
  for (const [name, value] of response.headers) if (name !== 'set-cookie') res.setHeader(name, value)
  const cookies = response.headers.getSetCookie()
  if (cookies.length) {
    const previous = res.getHeader('set-cookie')
    res.setHeader('set-cookie', previous ? [previous].flat().concat(cookies) : cookies)
  }
  res.end(response.body ? Buffer.from(await response.arrayBuffer()) : undefined)
}

export function createAuth(options = {}) {
  const auth = createServer(options)
  function handler() {
    return async (req, res) => {
      let response
      try {
        response = await auth.handle(toRequest(req, auth.appUrl))
      } catch (error) {
        response = failure(problem(error))
      }
      await sendResponse(res, response)
    }
  }
  return { ...auth, handler }
}
