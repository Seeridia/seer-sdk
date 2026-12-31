import type { ReactNode, ReactElement } from 'react'
import type { BrowserAuth, Session, Snapshot, SignInOptions } from '@seeridia/authority'
export { createAuth } from '@seeridia/authority'
export type { Connection, SignInOptions } from '@seeridia/authority'
export function AuthProvider(props: {
  client?: BrowserAuth
  basePath?: string
  initialSession?: Session
  children?: ReactNode
}): ReactElement
export function useAuth(): BrowserAuth
export function useSession(): Snapshot
export type ButtonProps = SignInOptions & {
  children?: ReactNode
  locale?: string
  className?: string
  disabled?: boolean
}
export function SignInButton(props: ButtonProps): ReactElement
export function SignInCard(props: ButtonProps & { title?: ReactNode; footer?: ReactNode }): ReactElement
export function UserMenu(props: { children?: ReactNode; locale?: string }): ReactElement | null
