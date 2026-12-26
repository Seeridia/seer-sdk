import React, { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { AuthProvider, useSession, SignInButton, UserMenu } from '@seeridia/authority-react'
function Blog() {
  const { user } = useSession()
  return (
    <main>
      <h1>Blog</h1>
      <textarea aria-label="Draft" placeholder="Write a reply…" />
      {user ? <UserMenu /> : <SignInButton mode="popup" />}
    </main>
  )
}
createRoot(document.getElementById('app')).render(
  <StrictMode>
    <AuthProvider>
      <Blog />
    </AuthProvider>
  </StrictMode>,
)
