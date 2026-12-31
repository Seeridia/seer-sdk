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
  readCookie,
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

  async function getConnections() {
    try {
      return (await oidc.connections()) ?? []
    } catch (error) {
      throw problem(error)
    }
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

  async function callback(ctx, url, request) {
    const { browser, site } = ctx
    validateCallback(url, config)
    const returnedState = url.searchParams.get('state')
    // A cross-site iframe navigation omits the host's Lax cookies. The marker
    // only selects a static page. Claim nothing until the browser proves ownership.
    if (
      config.frameOrigin &&
      /^frame\.[A-Za-z0-9_-]{43}$/.test(returnedState) &&
      request.headers.get('sec-fetch-dest') === 'iframe' &&
      request.headers.get('sec-fetch-site') === 'cross-site' &&
      !readCookie(request, config.flowCookie)
    )
      return callbackPage({ embedded: true })
    const { checks, attempt, embedded } = await browser.claimCallback(returnedState)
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
    return attempt ? callbackPage({ attempt, embedded }) : finish(ctx, null)
  }

  async function handle(request) {
    const url = new URL(request.url)
    const route = url.pathname.slice(basePath.length + 1)
    const callbackRoute = route === 'callback'
    try {
      if (
        !url.pathname.startsWith(basePath + '/') ||
        !['login', 'callback', 'session', 'connections', 'logout', 'cancel', 'complete'].includes(route)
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
      const method = callbackRoute || route === 'session' || route === 'connections' ? 'GET' : 'POST'
      if (request.method !== method) {
        const response = json({ error: 'method_not_allowed' }, 405)
        response.headers.set('allow', method)
        return response
      }
      if (route === 'connections') return json({ connections: await getConnections() })
      if (route === 'session') {
        const session = await getSession(request)
        const response = json(session ? authenticated(session) : { status: 'anonymous' })
        if (config.frameOrigin) response.headers.set('Seer-Frame-Origin', config.frameOrigin)
        return response
      }
      const ctx = context(request)
      if (callbackRoute) return await callback(ctx, url, request)
      const input = await form(request, route, appUrl)
      if (route === 'login') {
        if (input.embedded && !config.frameOrigin) throw invalid()
        const { checks, url } = await oidc.begin(input.method, input.embedded)
        if (input.embedded) {
          const frame = new URL('/api/v1/frame', config.frameOrigin)
          frame.search = url.search
          return await ctx.site.start(input, checks, redirect(frame.href))
        }
        return await ctx.site.start(input, checks, redirect(url.href))
      }
      if (route === 'complete') return await finish(ctx, input.attempt)
      if (route === 'cancel') return await ctx.site.cancel(input.attempt, empty())
      return await ctx.site.logout(empty())
    } catch (error) {
      return callbackRoute ? callbackPage(errorResult(error)) : failure(problem(error))
    }
  }

  return Object.freeze({ appUrl, basePath, handle, getSession, getConnections, guard })
}
