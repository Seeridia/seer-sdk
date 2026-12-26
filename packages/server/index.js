import { configure } from './lib/config.js'
import {
  AuthUnavailableError,
  Failure,
  callbackPage,
  empty,
  failure,
  form,
  invalid,
  json,
  problem,
  redirect,
  validateCallback,
} from './lib/http.js'
import { provider } from './lib/oidc.js'
import { authorize, sessions } from './lib/session.js'
import { state } from './lib/state.js'

export { AuthUnavailableError }
export { createMemoryStore, createPostgresStore, createRedisStore } from './lib/store.js'

const authenticated = (session) => ({ status: 'authenticated', user: session.user })
function errorResult(error) {
  const { code, status } = problem(error)
  return { error: code, httpStatus: status }
}

export function createAuth(options = {}) {
  const config = configure(options)
  const oidc = provider(config)
  const { appUrl, basePath } = config

  function context(request) {
    const browser = state(config, request)
    return { browser, site: sessions(config, request, browser) }
  }

  async function getSession(request) {
    try {
      return await context(request).site.read()
    } catch (error) {
      if (error instanceof Failure && error.status === 403) return null
      throw new AuthUnavailableError()
    }
  }

  async function guard(request, policy) {
    try {
      const session = await context(request).site.read()
      if (!session) return json({ error: 'unauthorized' }, 401)
      await authorize(policy, session, request)
      return session
    } catch (error) {
      return failure(problem(error))
    }
  }

  async function finish({ browser, site }, attempt) {
    const claim = await browser.claimResult(attempt)
    if (!claim) return json({ status: 'pending' }, 202)
    const { result, returnTo } = claim
    if (!result.session) {
      if (!attempt) return callbackPage(result)
      if (result.status === 'review') return json(result, 403)
      return json({ error: result.error }, result.httpStatus)
    }
    const response = attempt ? json(authenticated(result.session)) : redirect(returnTo)
    return site.issue(result.session, response, attempt)
  }

  async function callback(ctx, url) {
    const { browser, site } = ctx
    validateCallback(url, config)
    const { checks, attempt } = await browser.claimCallback(url.searchParams.get('state'))
    let result
    try {
      result = await site.resolve(await oidc.redeem(url, checks))
    } catch (error) {
      result = errorResult(error)
    }
    try {
      await browser.ready(result)
    } catch (error) {
      await site.release(result.session)
      throw error
    }
    return attempt ? callbackPage(result, attempt) : finish(ctx, null)
  }

  async function handle(request) {
    const url = new URL(request.url)
    const route = url.pathname.slice(basePath.length + 1)
    const callbackRoute = route === 'callback'
    try {
      if (
        !url.pathname.startsWith(basePath + '/') ||
        !['login', 'callback', 'session', 'logout', 'cancel', 'complete'].includes(route)
      )
        return json({ error: 'not_found' }, 404)
      if (
        url.origin !== appUrl ||
        url.username ||
        url.password ||
        url.hash ||
        (!callbackRoute && url.search)
      )
        throw invalid()
      const method = callbackRoute || route === 'session' ? 'GET' : 'POST'
      if (request.method !== method) {
        const response = json({ error: 'method_not_allowed' }, 405)
        response.headers.set('allow', method)
        return response
      }
      if (route === 'session') {
        const session = await getSession(request)
        return json(session ? authenticated(session) : { status: 'anonymous' })
      }
      const ctx = context(request)
      if (callbackRoute) return await callback(ctx, url)
      const input = await form(request, route, appUrl)
      if (route === 'login') {
        const { checks, url } = await oidc.begin(input.method)
        return await ctx.site.start(input, checks, redirect(url.href))
      }
      if (route === 'complete') return await finish(ctx, input.attempt)
      if (route === 'cancel') return await ctx.site.cancel(input.attempt, empty())
      return await ctx.site.logout(empty())
    } catch (error) {
      return callbackRoute ? callbackPage(errorResult(error)) : failure(problem(error))
    }
  }

  return Object.freeze({ appUrl, basePath, handle, getSession, guard })
}
