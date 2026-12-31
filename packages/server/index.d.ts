export type Connection = Readonly<{ id: string; label: string }>

export interface PublicUser {
  id: string
  displayName: string
  username?: string
  email?: string
  avatarUrl?: string
}

export interface ServerSession {
  issuer: string
  subject: string
  user: PublicUser
  /** Absolute time in Unix milliseconds. */
  expiresAt: number
}

export interface StoredSession extends ServerSession {
  clientId: string
  /** Stable host session identifier returned by readSession for exact bridge binding. */
  sessionId?: string
  /** Server-only popup binding. Persist intact for cancellation after issuance. */
  loginAttempt?: string
  /** Server-only. Must survive storage when admission is enabled. */
  accessId?: string
}

export interface AdmissionContext {
  issuer: string
  subject: string
  clientId: string
}

export interface AdmissionGrant {
  accessId: string
  /** Absolute time in Unix milliseconds. */
  expiresAt: number
}

type Awaitable<T> = T | Promise<T>

export interface AdmissionAdapter {
  /** Return null for denial. Throw on transport or validation failure. */
  exchange(input: AdmissionContext & { idToken: string }): Awaitable<AdmissionGrant | null>
  check(input: AdmissionContext & { accessId: string }): Awaitable<AdmissionGrant | null>
  release(input: AdmissionContext & { accessId: string }): Awaitable<void>
}

export interface Identity {
  issuer: string
  subject: string
  /** Projected profile, with a stable site-specific public ID. */
  user: PublicUser
}

export interface Review {
  status: 'review'
  reference: string
}

export interface SessionBridge {
  /** Prepare a fresh, revocable host session. No response is sent by this hook. */
  createSession(input: { request: Request; session: StoredSession }): Awaitable<{
    setCookie: string | readonly string[]
    /** Invalidate the new host session if cancellation wins before commit. */
    discard(): Awaitable<void>
  }>
  readSession(request: Request): Awaitable<StoredSession | null>
  /** Revoke this session server-side and return host cookie deletion headers. */
  destroySession(input: {
    request: Request
    session: StoredSession | null
  }): Awaitable<string | readonly string[] | void>
}

export interface SessionStore {
  readonly persistent: boolean
  /** Expired and absent keys both read as null. Values are opaque. */
  read(key: string): Promise<string | null>
  /** Atomically replace the exact live value. null means absent or delete. */
  compareAndSet(
    key: string,
    expected: string | null,
    next: string | null,
    expiresAt: number,
  ): Promise<boolean>
}

export interface PostgresStore extends SessionStore {
  setup(): Promise<void>
  prune(): Promise<number>
}

export function createMemoryStore(): SessionStore
export function createRedisStore(
  client: {
    sendCommand(args: string[]): Promise<unknown>
  },
  options?: { prefix?: string },
): SessionStore
export function createPostgresStore(pool: {
  query(
    sql: string,
    values?: unknown[],
  ): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>
}): PostgresStore

export type AccessPolicy = (input: ServerSession & { request: Request }) => Awaitable<boolean>

export interface AuthOptions extends Partial<SessionBridge> {
  issuer?: string
  /** Exact, trusted Authority frame origin for this issuer. Server only. */
  frameOrigin?: string
  clientId?: string
  clientSecret?: string
  appUrl?: string
  basePath?: string
  /** openid is always requested. */
  scopes?: readonly ('openid' | 'profile' | 'email')[]
  /** Stable secret for deriving public IDs across client secret rotations. */
  publicIdSecret?: string
  sessionTtlMs?: number
  transactionTtlMs?: number
  store?: SessionStore
  /** A trusted, Fetch-compatible OIDC transport. */
  fetch?: typeof globalThis.fetch
  admission?: AdmissionAdapter
  /** Best-effort, redacted diagnostics. No exception or identity data is passed. */
  onDiagnostic?(event: { code: 'release_failed' }): Awaitable<void>
  /** Called after verification, before site session creation. */
  resolveUser?(identity: Identity): Awaitable<PublicUser | Review | null>
  /** Enforced at sign-in and on every authenticated read. */
  authorize?: AccessPolicy
}

export class AuthUnavailableError extends Error {
  readonly code: 'verification_unavailable'
}

export interface Auth {
  readonly basePath: string
  readonly appUrl: string
  handle(request: Request): Promise<Response>
  getSession(request: Request): Promise<ServerSession | null>
  getConnections(): Promise<Connection[]>
  /** Returns a private JSON error response on 401, 403, or 503. */
  guard(request: Request, policy?: AccessPolicy): Promise<ServerSession | Response>
}

export function createAuth(options?: AuthOptions): Auth
