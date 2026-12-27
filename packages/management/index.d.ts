import type { ZodObject } from 'zod'

export interface ManagementOptions {
  /** Private Authority origin. Defaults to SEER_URL. */
  url?: string
  /** Personal access token. Defaults to SEER_TOKEN. */
  token?: string
  timeoutMs?: number
  /** Optional audit label only. */
  client?: 'mcp'
}
export class ManagementError extends Error {
  readonly code: string
  /** Zero when no HTTP status is available. */
  readonly status: number
  readonly requestId?: string
  readonly retryable: boolean
}
export interface Identity {
  id: string
  name: string
  scopes: string[]
  apps: string[] | null
  mode: 'confirm' | 'automatic'
  expiresAt: string | null
  tokenId: string
}
export interface PageOptions {
  limit?: number
  cursor?: string
}
export interface SearchOptions extends PageOptions {
  q?: string
}
export interface Page<T> {
  items: T[]
  nextCursor: string | null
  total?: number
}
export interface AppPolicy {
  purpose: 'reader' | 'admin'
  group: string | null
  private: boolean
  listed: boolean
}
export interface AppSummary {
  id: string
  name: string | null
  enabled: boolean
  version: number
  application: string | null
}
interface AppDetails extends AppSummary, Omit<AppPolicy, 'purpose'> {
  redirectUris: string[]
  scopes: string[] | null
  delivery: 'external' | 'pending' | 'ready'
}
export type App = AppDetails &
  (
    | { environment: string; purpose: AppPolicy['purpose'] }
    | { environment?: never; purpose: AppPolicy['purpose'] | 'homarr' }
  )
export interface AppInput {
  name: string
  redirectUris: string[]
  /** Hosted creation requires the exact catalog scopes. Omitted scopes are never filled by the SDK. */
  scopes?: ('openid' | 'profile' | 'email' | 'groups')[]
  /** OSS only. */
  policy?: AppPolicy
}
export type HostedCreateAppInput = WriteOptions &
  Required<Omit<AppInput, 'policy'>> & {
    application: string
    environment?: never
    policy?: never
  }
export type HostedUpdateAppInput = Id &
  Change &
  Partial<Omit<AppInput, 'policy'>> & {
    enabled?: boolean
    policy?: never
  }
export type UserStatus = 'active' | 'disabled'
export interface User {
  id: string
  name: string
  username: string | null
  email: string | null
  status: UserStatus
  version: number
  admin: boolean
  groups: string[]
  mfa: boolean
  emailVerified: boolean
  activeSessions: number
  lastLoginAt: string | null
  createdAt: string
}
export interface Group {
  key: string
  name: string
  version: number
  members: number
  clients: { id: string; name: string | null; enabled: boolean }[]
}
export interface DeviceSession {
  id: string
  label: string
  current: boolean
  createdAt: string
  expiresAt: string
}
export interface AppSession {
  /** Application session reference. */
  id: string
  userId: string
  version: number
  at: string
  until: string
  verified: boolean
}
export interface Scenario {
  clientId: string
  userId: string
  network: 'private' | 'public' | 'unknown'
  proof: 'verified' | 'missing' | 'unknown'
}
export interface Decision {
  version: number
  verdict: 'allow' | 'deny' | 'verify' | 'unknown'
  reason: string
  trace: { name: string; result: string }[]
}
export type Condition = 'everyone' | `${'group' | 'user' | 'set'}:${string}`
export interface PolicyBook {
  rules: {
    id: string
    name: string
    effect: 'allow' | 'deny'
    include: Condition[]
    require: Condition[]
    exclude: Condition[]
  }[]
  sets: { id: string; name: string; members: Exclude<Condition, `set:${string}`>[] }[]
  apps: {
    registeredGroup?: boolean
    minutes: number
    clientId: string
    fallback: boolean
    privateNetwork: boolean
    mfa: boolean
    order: string[]
    origins: string[]
  }[]
}
export interface TestCase extends Scenario {
  id: string
  name: string
  expected: Exclude<Decision['verdict'], 'unknown'>
}
export interface Policies {
  version: number
  book: PolicyBook
  testVersion: number
  tests: TestCase[]
}
export interface AuditQuery extends SearchOptions {
  actor?: string
  target?: string
  operationId?: string
  action?: string
  decision?: 'allowed' | 'denied' | 'pending' | 'failed'
  since?: string
  until?: string
}
export interface AuditEvent {
  id: string
  at: string
  action: string
  actor: string | null
  actorName: string | null
  target: string | null
  targetName: string | null
  resource: string | null
  resourceName: string | null
  source: string | null
  tokenId: string | null
  requestId: string
  operationId: string | null
  decision: NonNullable<AuditQuery['decision']>
  reason: string
}
export interface Settings {
  version: number
  defaultMethod: 'otp' | 'securityKey'
  privateNetwork: boolean
  allowPermanentTokens: boolean
}
export interface WriteOptions {
  preview?: boolean
  idempotencyKey?: string
}
export interface Change extends WriteOptions {
  version: number
}
export interface Preview {
  preview: true
  action: string
  target: string
  version: number | null
  requiresConfirmation: boolean
}
export interface Operation {
  operationId: string
  state: 'pending' | 'done' | 'denied' | 'expired'
  action: string
  target: string
  expiresAt: string
  result: Record<string, unknown> | null
}
interface Receipt {
  preview?: false
  operationId: string
  requestId: string
}
export interface Pending extends Receipt {
  state: 'pending'
  expiresAt: string
}
type Versioned = { version: number }
type Delivery = Versioned & { clientId: string; delivery: 'pending' }
type Logout = Versioned & { applicationLogout: 'unconfirmed' }
type PolicyChange = Versioned & { affected: number }
export type WriteResult<T extends object = object> = Preview | Pending | (Receipt & { state?: never } & T)

type CountedPage<T> = Page<T> & { total: number }
type Id = { id: string }
type Key = { key: string }
type MemberChange = Change & Key & { userId: string }
export interface ManagementClient {
  getIdentity(): Promise<Identity>
  getPermissions(): Promise<
    Identity & { restrictions: { privateNetwork: boolean; networks: string[]; alwaysConfirm: string[] } }
  >
  listApps(input?: SearchOptions): Promise<Page<AppSummary>>
  getApp(input: Id): Promise<App>
  createApp(
    input: WriteOptions & AppInput & { application: string; environment?: string },
  ): Promise<WriteResult<Delivery & { enabled: false }>>
  updateApp(
    input: Id & Change & Partial<AppInput> & { enabled?: boolean },
  ): Promise<WriteResult<Versioned & { enabled: boolean }>>
  deleteApp(input: Id & Change): Promise<WriteResult<Id & { deleted: true }>>
  /** Use version and testVersion from getPolicies(). */
  updateAppOrigins(
    input: Id & Change & { origins: string[]; testVersion: number },
  ): Promise<WriteResult<PolicyChange>>
  /** Always requires owner approval. Credential delivery is separate. */
  rotateAppSecret(input: Id & Change): Promise<WriteResult<Delivery>>
  listAppSessions(input: PageOptions & Id): Promise<Page<AppSession>>
  /** Use the session's id and version from listAppSessions(). */
  revokeAppSession(input: Id & Change & { sessionId: string }): Promise<WriteResult>
  listUsers(
    input?: SearchOptions & {
      status?: UserStatus
      role?: 'authority_admin' | 'member'
      group?: string
      mfa?: 'enabled' | 'disabled'
      sessions?: 'active' | 'none'
      since?: string
    },
  ): Promise<CountedPage<User>>
  getUser(input: Id): Promise<User>
  updateUser(
    input: Id &
      Change & { status: UserStatus; reasonCode: 'access_removed' | 'security_review' | 'restored' },
  ): Promise<WriteResult<(Versioned & { status: 'active' }) | (Logout & { status: 'disabled' })>>
  updateRole(
    input: Id & Change & { role: 'authority_admin'; granted: boolean },
  ): Promise<WriteResult<Versioned>>
  listGroups(input?: SearchOptions): Promise<CountedPage<Group>>
  getGroup(input: Key): Promise<Group>
  createGroup(input: WriteOptions & Key & { name: string }): Promise<WriteResult<Versioned & Key>>
  updateGroup(input: Change & Key & { name: string }): Promise<WriteResult<Versioned & Key>>
  listMembers(input: PageOptions & Key): Promise<CountedPage<User>>
  replaceGroups(
    input: Id & Change & { groups: string[] },
  ): Promise<WriteResult<Versioned & { groups: string[] }>>
  addMember(input: MemberChange): Promise<WriteResult>
  removeMember(input: MemberChange): Promise<WriteResult>
  listSessions(input: PageOptions & Id): Promise<CountedPage<DeviceSession> & { version: number }>
  revokeSession(input: Id & Change & { deviceId: string }): Promise<WriteResult<Logout>>
  revokeSessions(input: Id & Change): Promise<WriteResult<Logout>>
  getPolicies(): Promise<Policies>
  simulateAccess(input: Scenario): Promise<Decision>
  explainAccess(input: Scenario): Promise<Decision>
  updateTests(input: Change & { tests: TestCase[] }): Promise<WriteResult<Versioned>>
  publishPolicies(
    input: Change & { book: PolicyBook; testVersion: number },
  ): Promise<WriteResult<PolicyChange>>
  listAuditEvents(input?: AuditQuery): Promise<CountedPage<AuditEvent>>
  getOperation(input: Id): Promise<Operation>
  getSettings(): Promise<Settings>
  updateSettings(
    input: Change & Pick<Settings, 'defaultMethod'>,
  ): Promise<WriteResult<Versioned & Pick<Settings, 'defaultMethod'>>>
}
export function createManagement(options?: ManagementOptions): ManagementClient
export const managementOperations: readonly Readonly<{
  name: keyof ManagementClient
  description: string
  inputSchema: ZodObject
  scopes: readonly string[]
  write: boolean
}>[]
