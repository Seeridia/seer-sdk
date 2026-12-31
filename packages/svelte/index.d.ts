import type { Component, Snippet } from 'svelte'
import type { Readable } from 'svelte/store'
import type { BrowserAuth, SignInOptions, Snapshot, User } from '@seeridia/authority'
export { createAuth } from '@seeridia/authority'
export type { Connection, SignInOptions } from '@seeridia/authority'
export function useSession(client?: BrowserAuth): Readable<Snapshot>
export type SignInProps = SignInOptions & { client?: BrowserAuth; locale?: string; children?: Snippet }
export const SignInButton: Component<SignInProps>
export const SignInCard: Component<SignInProps & { header?: Snippet; footer?: Snippet }>
export const UserMenu: Component<{ client?: BrowserAuth; locale?: string; children?: Snippet<[User]> }>
