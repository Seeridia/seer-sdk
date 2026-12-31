import { readFile } from 'node:fs/promises'
import { createAuth } from '@seeridia/authority-server'
import { randomUUID } from 'node:crypto'

const js = await readFile(new URL(import.meta.resolve('@seeridia/authority')))
const css = await readFile(new URL(import.meta.resolve('@seeridia/authority/style.css')))
const googleMark = await readFile(new URL(import.meta.resolve('@seeridia/authority/brand/google.png')))
const client = await readFile(new URL('./client.js', import.meta.url))
const skin = await readFile(new URL('./style.css', import.meta.url))
const html = await readFile(new URL('./index.html', import.meta.url), 'utf8')
const headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'same-origin',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
}

export function createSite(options, { notes = false, other } = {}) {
  const auth = createAuth({ ...options, scopes: ['profile', 'email'] })
  const drafts = new Map()
  const assets = new Map([
    ['/sdk.js', [js, 'text/javascript']],
    ['/sdk.css', [css, 'text/css']],
    ['/brand/google.png', [googleMark, 'image/png']],
    ['/app.js', [client, 'text/javascript']],
    ['/app.css', [skin, 'text/css']],
  ])
  const json = (value, status = 200) => Response.json(value, { status, headers })
  const link = other ? new URL(other).origin : '/'
  return async (request) => {
    const path = new URL(request.url).pathname
    if (path.startsWith('/auth/')) return auth.handle(request)
    if (path.startsWith('/api/')) {
      const session = await auth.guard(request)
      if (session instanceof Response) return session
      const owner = session.user.id
      if (path === '/api/drafts' && request.method === 'POST') {
        if (
          request.headers.get('origin') !== auth.appUrl ||
          request.headers.get('content-type') !== 'text/plain;charset=UTF-8'
        )
          return json({ error: 'access_denied' }, 403)
        if (request.headers.get('x-draft-owner') !== owner) return json({ error: 'account_changed' }, 409)
        const body = await request.text()
        if (!body.trim() || body.length > 5000) return json({ error: 'invalid_request' }, 400)
        const id = randomUUID()
        drafts.set(id, { owner, body })
        return json({ id }, 201)
      }
      if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405)
      if (path === '/api/drafts')
        return json({
          items: [...drafts].filter(([, d]) => d.owner === owner).map(([id, d]) => ({ id, body: d.body })),
        })
      if (path === '/api/admin') return json({ error: 'access_denied' }, 403)
      const draft = drafts.get(path.slice('/api/drafts/'.length))
      if (!draft || draft.owner !== owner) return json({ error: 'not_found' }, 404)
      return json({ body: draft.body })
    }
    if (assets.has(path)) {
      const [data, type] = assets.get(path)
      return new Response(data, { headers: { ...headers, 'content-type': type + ';charset=utf-8' } })
    }
    if (path !== '/') return new Response(null, { status: 404 })
    return new Response(
      html
        .replaceAll('%TITLE%', notes ? 'Notes' : 'Blog')
        .replaceAll('%OTHER%', notes ? 'Blog' : 'Notes')
        .replaceAll('%URL%', link),
      { headers: { ...headers, 'content-type': 'text/html;charset=utf-8' } },
    )
  }
}
