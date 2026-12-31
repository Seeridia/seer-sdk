import type { DefineComponent, Plugin, Ref } from 'vue'
import type { AuthOptions, BrowserAuth, Snapshot, SignInOptions } from '@seeridia/authority'
export { createAuth } from '@seeridia/authority'
export type { Connection, SignInOptions } from '@seeridia/authority'
export const SeerAuth: Plugin<[options?: AuthOptions & { client?: BrowserAuth }]>
export function useAuth(): BrowserAuth
export function useSession(): Readonly<Ref<Snapshot>>
export const SignInButton: DefineComponent<SignInOptions & { locale?: string }>
export const SignInCard: typeof SignInButton
export const UserMenu: DefineComponent<{ locale?: string }>
