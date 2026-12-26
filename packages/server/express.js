import { createAuth as createNode, toRequest, sendResponse } from './node.js'
import { failure, problem } from './lib/http.js'
export * from './index.js'

export function createAuth(options = {}) {
  const { handler, ...auth } = createNode(options)
  function requireSession(policy) {
    return async (req, res, next) => {
      let result
      try {
        result = await auth.guard(toRequest(req, auth.appUrl, { headersOnly: true }), policy)
      } catch (error) {
        result = failure(problem(error))
      }
      if (!Object.hasOwn(result, 'user')) return sendResponse(res, result)
      req.auth = result
      next()
    }
  }
  return { ...auth, router: handler, requireSession }
}
