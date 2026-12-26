'use client'
import { useSession, SignInButton, UserMenu } from '@seeridia/authority-next/client'
export default function Account() {
  return useSession().user ? <UserMenu /> : <SignInButton mode="popup" />
}
