import { createAuth as createServer } from './index.js'
import { toRequest } from './node.js'
import { failure, invalid, maxBody, problem } from './lib/http.js'
export * from './index.js'

async function send(reply, response) {
  reply.code(response.status)
  for (const [name, value] of response.headers) if (name !== 'set-cookie') reply.header(name, value)
  for (const cookie of response.headers.getSetCookie()) reply.header('set-cookie', cookie)
  return reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : undefined)
}

export function createAuth(options = {}) {
  const auth = createServer(options)
  function plugin() {
    return async function seerAuth(app) {
      // Keep form parsing local to this plugin, preserving duplicates for validation.
      app.removeAllContentTypeParsers()
      app.setErrorHandler((error, _req, reply) =>
        send(reply, failure(error.statusCode === 413 ? invalid() : problem(error))),
      )
      app.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: maxBody }, (_req, buffer, done) =>
        done(null, buffer),
      )
      app.all(auth.basePath + '/*', async (req, reply) => {
        let response
        try {
          response = await auth.handle(toRequest(req.raw, auth.appUrl, { body: req.body }))
        } catch (error) {
          response = failure(problem(error))
        }
        return send(reply, response)
      })
    }
  }
  function requireSession(policy) {
    return async (req, reply) => {
      let result
      try {
        result = await auth.guard(toRequest(req.raw, auth.appUrl, { headersOnly: true }), policy)
      } catch (error) {
        result = failure(problem(error))
      }
      if (!Object.hasOwn(result, 'user')) return send(reply, result)
      req.auth = result
    }
  }
  return { ...auth, plugin, requireSession }
}
