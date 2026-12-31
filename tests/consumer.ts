import { createAuth, defineSignIn } from '@seeridia/authority'
import { AuthProvider, useSession } from '@seeridia/authority-react'
import { SeerAuth } from '@seeridia/authority-vue'
import { SignInCard } from '@seeridia/authority-svelte'
import { createAuth as createNext } from '@seeridia/authority-next/server'
import { createAuth as createNuxt } from '@seeridia/authority-nuxt/server'
import { createAuth as createServer, createPostgresStore } from '@seeridia/authority-server'
import { createAuth as express } from '@seeridia/authority-server/express'
import { createAuth as fastify } from '@seeridia/authority-server/fastify'
import { createAuth as hono } from '@seeridia/authority-server/hono'
import { createAdmission } from '@seeridia/authority-admission'
import { Pool } from 'pg'
const client = createAuth()
async function verifyConnections() {
  const connections: import('@seeridia/authority').Connection[] = await client.getConnections()
  const shortcut = { mode: 'embedded', method: connections[0].id } as const
  client.signIn(shortcut)
  shortcut satisfies import('@seeridia/authority-react').ButtonProps
  shortcut satisfies import('@seeridia/authority-vue').SignInOptions
  shortcut satisfies import('@seeridia/authority-svelte').SignInProps
  shortcut satisfies import('@seeridia/authority-next/client').SignInOptions
  shortcut satisfies import('@seeridia/authority-nuxt/client').SignInOptions
  const server: typeof connections = await auth.getConnections()
  const next: typeof connections = await createNext().getConnections()
  const nuxt: typeof connections = await createNuxt().getConnections()
  return { server, next, nuxt }
}
void verifyConnections
client.subscribe((state) => console.log(state.user?.displayName))
const store = createPostgresStore(new Pool())
const admission = createAdmission({ cert: '', key: '', ca: '', serviceKey: '', serviceOrigin: '' })
const auth = createServer({ store, admission, scopes: ['profile'], authorize: ({ subject }) => !!subject })
void [
  auth,
  defineSignIn,
  AuthProvider,
  useSession,
  SeerAuth,
  SignInCard,
  express({ store }).router(),
  fastify({ store }).plugin(),
  hono({ store }).handler(),
  createNuxt({ store }).handler,
  createNext({ store }).handlers,
]

import {
  createManagement,
  ManagementError,
  type AppInput,
  type PolicyBook,
  type TestCase,
} from '@seeridia/authority-management'

async function verifyManagementTypes() {
  const management = createManagement()
  const { restrictions } = await management.getPermissions()
  const { items } = await management.listApps({ limit: 10 })
  const events = await management.listAuditEvents({ decision: 'allowed' })
  events.items.filter((event) => event.source === 'MCP' && event.tokenId && event.requestId)
  const { book, version, testVersion } = await management.getPolicies()
  const draft: PolicyBook = book
  const result = await management.publishPolicies({ book: draft, version, testVersion, preview: true })
  if (!result.preview && result.state === 'pending') await management.getOperation({ id: result.operationId })
  await management.updateApp({ id: items[0].id, version: items[0].version, enabled: true, preview: true })
  const id = items[0].id
  const app: AppInput = { name: 'Blog', redirectUris: ['https://blog.example/callback'] }
  await management.createApp({ ...app, application: 'blog', environment: 'lab', preview: true })
  const { environment, purpose, group, private: restricted, listed, version: appVersion } =
    await management.getApp({ id })
  environment.toUpperCase()
  await management.updateApp({
    id,
    version: appVersion,
    policy: { purpose, group, private: restricted, listed },
    preview: true,
  })
  // @ts-expect-error Register exactly one callback per application.
  const callbacks: AppInput['redirectUris'] = ['https://blog.example/a', 'https://blog.example/b']
  // @ts-expect-error Unknown decisions are only available in simulations or explanations.
  const invalidExpectation: TestCase['expected'] = 'unknown'
  void [callbacks, invalidExpectation]
  await management.updateAppOrigins({ id, version, testVersion, origins: [], preview: true })
  const rotation = await management.rotateAppSecret({ id, version: items[0].version, preview: true })
  if (!rotation.preview) {
    if (rotation.state === 'pending') rotation.expiresAt.toUpperCase()
    else rotation.delivery satisfies 'pending'
  }
  // @ts-expect-error Rotation cannot reveal a client secret.
  void rotation.clientSecret
  const [session] = (await management.listAppSessions({ id, limit: 1 })).items
  await management.revokeAppSession({ id, sessionId: session.id, version: session.version, preview: true })
  // @ts-expect-error A version is mandatory for a rotation even though it uses POST.
  await management.rotateAppSecret({ id })
  // @ts-expect-error A version is mandatory when revoking a session.
  await management.revokeSession({ id: 'user', deviceId: 'device' })
  // @ts-expect-error A tool invocation cannot supply a request URL.
  await management.listApps({ url: 'https://example.org' })
  return restrictions.alwaysConfirm
}
void [verifyManagementTypes, ManagementError]
