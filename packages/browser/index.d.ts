export type User = Readonly<{
  id: string
  displayName: string
  username?: string
  email?: string
  avatarUrl?: string
}>
export type Session = { status: 'anonymous'; user?: null } | { status: 'authenticated'; user: User }
export type Phase =
  | 'idle'
  | 'waiting'
  | 'checking'
  | 'signed-in'
  | 'redirecting'
  | 'cancelled'
  | 'cancelling'
  | 'review'
  | 'blocked'
  | 'expired'
  | 'denied'
  | 'unconfirmed'
  | 'unavailable'
  | 'signing-out'
export type Snapshot = Readonly<
  (
    { status: 'authenticated'; user: User } | { status: 'anonymous' | 'loading' | 'unavailable'; user: null }
  ) & { phase: Phase; reference?: string }
>
/** Public, per-application login option. An id is not an issuer URL. */
export type Connection = Readonly<{ id: string; label: string }>
export interface SignInOptions {
  mode?: 'popup' | 'redirect' | 'embedded'
  /** Mount inline instead of using the in-page dialog. */
  container?: HTMLElement
  locale?: string
  /** Controls the host surface. Credentials always stay in the issuer frame. */
  layout?: 'full' | 'compact' | 'borderless'
  theme?: 'light' | 'dark' | 'auto'
  returnTo?: string
  /** 'passkey' or a connection id such as 'github', 'google' or 'campus'. */
  method?: string
  fallback?: boolean
}
export interface AuthOptions extends SignInOptions {
  basePath?: string
  initialSession?: Session
  timeoutMs?: number
}
export interface BrowserAuth {
  readonly basePath: string
  signIn(config?: SignInOptions): void
  signOut(): Promise<Snapshot>
  cancel(): Promise<Snapshot>
  getSession(): Promise<Snapshot>
  getConnections(): Promise<Connection[]>
  getSnapshot(): Snapshot
  getServerSnapshot(): Snapshot
  subscribe(fn: (state: Snapshot) => void): () => void
  dispose(): void
}
export interface WidgetOptions extends AuthOptions {
  client?: BrowserAuth
  card?: boolean
  label?: string
  onChange?: (state: Snapshot) => void
}
export function createAuth(options?: AuthOptions): BrowserAuth
export function getDefaultAuth(): BrowserAuth
export function loginLabel(state: Pick<Snapshot, 'phase'>, locale?: string, mode?: SignInOptions['mode']): string
export function mountSignIn(
  host: HTMLElement,
  options?: WidgetOptions,
): { client: BrowserAuth; dispose(): void }
export function defineSignIn(tag?: string): void
