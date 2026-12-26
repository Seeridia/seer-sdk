import { auth } from '../lib/auth.js'
import { AuthProvider } from '@seeridia/authority-next/client'
export const dynamic = 'force-dynamic'
export default async function Home() {
  const session = await auth.getSession()
  const initialSession = session ? { status: 'authenticated', user: session.user } : { status: 'anonymous' }
  return (
    <main>
      <h1>Blog</h1>
      <AuthProvider initialSession={initialSession}>
        <Account />
      </AuthProvider>
    </main>
  )
}
import Account from './account.jsx'
