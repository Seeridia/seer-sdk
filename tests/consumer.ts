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
