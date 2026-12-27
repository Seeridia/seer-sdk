import { z } from 'zod'
import routes from './routes.json' with { type: 'json' }

// Only these operations can supply a method, a path or a query string.
export function validOrigin(value) {
  if (typeof value !== 'string' || !/^https?:\/\/[a-z0-9.\[\]:-]+\/?$/.test(value)) return false
  try {
    const url = new URL(value)
    return (
      url.origin === value.replace(/\/$/, '') &&
      url.port !== '0' &&
      (url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  } catch {
    return false
  }
}

const text = z
  .string()
  .min(1)
  .regex(/^[^\x00-\x1f\x7f]+$/)
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const name = text.max(64)
const appName = text.max(60).regex(/^[^\p{C}]+$/u)
const slug = z.string().regex(/^[a-z][a-z0-9-]{0,62}$/)
const group = z.string().regex(/^[a-z][a-z0-9-]{1,62}$/)
const date = z.iso.datetime()
const version = z.int().min(1).max(999999999)
const page = { limit: z.int().min(1).max(100).optional(), cursor: id.optional() }
const search = { ...page, q: text.max(80).optional() }
const status = z.enum(['active', 'disabled'])
const proof = z.enum(['verified', 'missing', 'unknown'])
const network = z.enum(['private', 'public', 'unknown'])
const scenario = { clientId: id, userId: id, network, proof }
const policyId = z.string().regex(/^[\w.-]{1,128}$/)
const condition = z
  .string()
  .max(142)
  .regex(/^(everyone|(group|user|set):[\w.-]+)$/)
const clauses = z.array(condition).max(128)
const named = { id: policyId, name: text.max(90) }
const origins = z
  .array(text.max(512).refine((s) => validOrigin(s) && !s.endsWith('/')))
  .max(8)
  .refine((values) => new Set(values).size === values.length)
const book = z.strictObject({
  rules: z
    .array(
      z.strictObject({
        ...named,
        effect: z.enum(['allow', 'deny']),
        include: clauses.min(1),
        require: clauses,
        exclude: clauses,
      }),
    )
    .max(256),
  sets: z.array(z.strictObject({ ...named, members: clauses.min(1) })).max(128),
  apps: z
    .array(
      z.strictObject({
        clientId: policyId,
        registeredGroup: z.boolean().optional(),
        minutes: z.int().min(5).max(10080),
        fallback: z.boolean(),
        privateNetwork: z.boolean(),
        mfa: z.boolean(),
        order: z.array(policyId).max(64),
        origins,
      }),
    )
    .max(256),
})
const tests = z
  .array(
    z.strictObject({
      ...named,
      clientId: policyId,
      userId: policyId,
      network,
      proof,
      expected: z.enum(['allow', 'deny', 'verify']),
    }),
  )
  .max(200)
const policy = z
  .strictObject({
    purpose: z.enum(['reader', 'admin']),
    group: group.nullable(),
    private: z.boolean(),
    listed: z.boolean(),
  })
  .refine((p) => (p.purpose === 'admin') === (p.group !== null))
const redirectUris = z
  .array(
    text.max(512).refine((value) => {
      try {
        const url = new URL(value)
        return (
          url.protocol === 'https:' &&
          validOrigin(url.origin) &&
          value === url.origin + url.pathname &&
          !url.hostname.endsWith('.') &&
          !/[%*]/.test(value) &&
          !url.pathname.includes('//')
        )
      } catch {
        return false
      }
    }),
  )
  .min(1)
  .max(8)
  .refine((values) => new Set(values).size === values.length)
const scopes = z
  .array(z.enum(['openid', 'profile', 'email', 'groups']))
  .min(1)
  .max(4)
  .refine((values) => values.includes('openid') && new Set(values).size === values.length)
const key = { key: group }
const member = { ...key, userId: id }
const change = {
  preview: z.boolean().optional().describe('Preview validates the change without applying it.'),
  idempotencyKey: z
    .string()
    .regex(/^[A-Za-z0-9_-]{16,128}$/)
    .optional()
    .describe('One key per logical write. Defaults to a fresh UUID.'),
}
function operation(method, path, description, fields = {}, write = false) {
  const inputSchema = z.strictObject({ ...fields, ...(write ? change : {}) })
  return { method, path, description, inputSchema, write }
}
const read = (path, description, fields) => operation('GET', path, description, fields)
const create = (path, description, fields) => operation('POST', path, description, fields, true)
const write = (method, path, description, fields) =>
  operation(
    method,
    path,
    description,
    {
      ...fields,
      version: version.describe('Current resource version for If-Match.'),
    },
    true,
  )

export const operations = {
  getIdentity: read('/me', 'Read the current identity, token mode, scopes, app IDs and expiry.'),
  getPermissions: read('/me/permissions', 'Read effective permissions and restrictions for this token.'),
  listApps: read('/apps', 'List visible applications. Use the client ID as the app ID.', search),
  getApp: read('/apps/{id}', 'Read an application by client ID and its current version.', { id }),
  createApp: create(
    '/apps',
    'Register an application. Hosted requires the exact catalog scopes. Only OSS accepts environment and policy. Credentials are delivered separately.',
    {
      application: slug,
      name: appName,
      redirectUris,
      scopes: scopes.optional(),
      environment: slug.optional(),
      policy: policy.optional(),
    },
  ),
  updateApp: write('PATCH', '/apps/{id}', 'Update an application by client ID. Only OSS accepts policy.', {
    id,
    name: appName.optional(),
    redirectUris: redirectUris.optional(),
    scopes: scopes.optional(),
    enabled: z.boolean().optional(),
    policy: policy.optional(),
  }),
  updateAppOrigins: write(
    'PUT',
    '/apps/{id}/origins',
    'Update embedded origins for registered callbacks. Use version and testVersion from getPolicies (policies:read). Regression checks still apply.',
    { id, origins, testVersion: z.int().positive() },
  ),
  rotateAppSecret: write(
    'POST',
    '/apps/{id}/rotate-secret',
    'Request rotation using the app version. Always requires owner approval. Delivery is separate and no secret is returned.',
    { id },
  ),
  listAppSessions: read(
    '/apps/{id}/sessions',
    'List sessions for one permitted application, with references and versions for revocation.',
    { id, ...page },
  ),
  revokeAppSession: write(
    'DELETE',
    '/apps/{id}/sessions/{sessionId}',
    'Revoke one application session. Use its session reference and version from listAppSessions.',
    { id, sessionId: id },
  ),
  deleteApp: write('DELETE', '/apps/{id}', 'Delete an already disabled and unreferenced application.', {
    id,
  }),
  listUsers: read('/users', 'List users by search, status, role or group.', {
    ...search,
    status: status.optional(),
    role: z.enum(['authority_admin', 'member']).optional(),
    group: group.optional(),
    mfa: z.enum(['enabled', 'disabled']).optional(),
    sessions: z.enum(['active', 'none']).optional(),
    since: date.optional(),
  }),
  getUser: read('/users/{id}', 'Read a user and the version used for membership and session changes.', {
    id,
  }),
  updateUser: write('PATCH', '/users/{id}', 'Change account status and record the reason.', {
    id,
    status,
    reasonCode: z.enum(['access_removed', 'security_review', 'restored']),
  }),
  updateRole: write(
    'PATCH',
    '/users/{id}/role',
    'Grant or remove the administrator role. Requires owner approval.',
    {
      id,
      role: z.literal('authority_admin'),
      granted: z.boolean(),
    },
  ),
  listGroups: read('/groups', 'List groups and member counts.', search),
  getGroup: read('/groups/{key}', 'Read a group by key.', key),
  createGroup: create('/groups', 'Create a group.', { ...key, name }),
  updateGroup: write('PATCH', '/groups/{key}', 'Rename a group using the group version.', { ...key, name }),
  listMembers: read(
    '/groups/{key}/members',
    'List group members. Requires both group and user read permissions.',
    { ...key, ...page },
  ),
  replaceGroups: write('PUT', '/users/{id}/groups', 'Replace all memberships using the user version.', {
    id,
    groups: z
      .array(group)
      .max(100)
      .refine((values) => new Set(values).size === values.length),
  }),
  addMember: write(
    'PUT',
    '/groups/{key}/members/{userId}',
    'Add a group member using the user version.',
    member,
  ),
  removeMember: write(
    'DELETE',
    '/groups/{key}/members/{userId}',
    'Remove a group member using the user version.',
    member,
  ),
  listSessions: read(
    '/users/{id}/sessions',
    'List global user sessions. Unavailable to tokens limited to selected apps.',
    {
      id,
      ...page,
    },
  ),
  revokeSession: write(
    'DELETE',
    '/users/{id}/sessions/{deviceId}',
    'Revoke one global device session using the user version. Requires a token without an app filter.',
    { id, deviceId: id },
  ),
  revokeSessions: write(
    'DELETE',
    '/users/{id}/sessions',
    'Revoke all sessions for a user using the user version. Requires a token without an app filter.',
    { id },
  ),
  getPolicies: read('/policies', 'Read the policy book, policy version, test cases and testVersion.'),
  simulateAccess: operation(
    'POST',
    '/policies/simulate',
    'Simulate an access decision without making changes.',
    scenario,
  ),
  explainAccess: operation(
    'POST',
    '/policies/explain',
    'Explain an access decision and its rule trace.',
    scenario,
  ),
  updateTests: write('PUT', '/policies/tests', 'Replace regression cases. Use testVersion as version.', {
    tests,
  }),
  publishPolicies: write(
    'PUT',
    '/policies',
    'Publish the complete policy book. Supply the policy version and testVersion.',
    { book, testVersion: z.int().positive() },
  ),
  listAuditEvents: read(
    '/audit-events',
    'Query audit events with optional actor, target, action, decision and time filters.',
    {
      ...search,
      actor: id.optional(),
      target: id.optional(),
      operationId: id.optional(),
      action: z
        .string()
        .regex(/^[a-z.-]{1,64}$/)
        .optional(),
      decision: z.enum(['allowed', 'denied', 'pending', 'failed']).optional(),
      since: date.optional(),
      until: date.optional(),
    },
  ),
  getOperation: read(
    '/operations/{id}',
    'Check a write made by this token once. Pending requires owner confirmation.',
    { id },
  ),
  getSettings: read('/settings', 'Read platform verification settings and version.'),
  updateSettings: write(
    'PATCH',
    '/settings',
    'Change the default verification method. Requires owner approval.',
    {
      defaultMethod: z.enum(['otp', 'securityKey']),
    },
  ),
}

// Hosted accepts catalog callbacks. OSS-only inputs always imply one exact callback.
for (const op of [operations.createApp, operations.updateApp]) {
  op.inputSchema = op.inputSchema.refine(
    (fields) =>
      !fields.redirectUris || fields.redirectUris.length === 1 || (!fields.policy && !fields.environment),
  )
}

for (const [name, operation] of Object.entries(operations)) {
  operation.scopes = Object.freeze(routes[name].scopes)
}

// Share input definitions with the CLI and MCP without exposing mutable routing information.
export const managementOperations = Object.freeze(
  Object.entries(operations).map(([name, { description, inputSchema, write, scopes }]) =>
    Object.freeze({ name, description, inputSchema, write, scopes }),
  ),
)
