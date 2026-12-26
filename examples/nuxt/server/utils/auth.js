import { createAuth, createPostgresStore, createMemoryStore } from '@seeridia/authority-nuxt/server'
import { Pool } from 'pg'
export const auth = createAuth(() => ({
  scopes: ['profile'],
  store: process.env.DATABASE_URL
    ? createPostgresStore(new Pool({ connectionString: process.env.DATABASE_URL }))
    : createMemoryStore(),
}))
