#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync, lstatSync, mkdirSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { resolve, dirname } from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { signInExample } from './frontend.js'

const isManagement = ['management', 'mcp'].includes(process.argv[2])
const { values, positionals } = argumentsForCommand()
function argumentsForCommand() {
  try {
    return parseArgs({
      args: isManagement ? [] : process.argv.slice(2),
      allowPositionals: true,
      options: {
        write: { type: 'boolean' },
        framework: { type: 'string' },
        frontend: { type: 'string' },
        mode: { type: 'string' },
        embedded: { type: 'boolean' },
        offline: { type: 'boolean' },
        dir: { type: 'string' },
        help: { type: 'boolean' },
      },
    })
  } catch {
    // Avoid echoing an unrecognized option or its value in Node's default diagnostic.
    console.error('Invalid arguments. Use --help.')
    process.exit(1)
  }
}
const root = resolve(values.dir ?? '.')
const file = (suffix) => resolve(root, suffix)
const usage = `create-authority init [--framework node|express|next|nuxt|fastapi] [--frontend html|react|vue|svelte] [--mode redirect|popup|embedded] [--write]
create-authority doctor [--offline] [--embedded]
create-authority demo [--dir path-to-authority]
create-authority management <command> [--input -] [--preview | --apply]
create-authority mcp [install | config]
init previews backend files by default. --embedded selects --mode embedded.
Embedded sign-in requires a dedicated HTTPS origin and an approved parent origin.`
const mode = values.mode ?? (values.embedded ? 'embedded' : 'redirect')
const { version: preview } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)))
function project() {
  return existsSync(file('package.json')) ? JSON.parse(readFileSync(file('package.json'), 'utf8')) : {}
}
function instructions(framework, frontend, pm) {
  console.log(
    `Detected ${framework}. Register <SEER_APP_URL>/auth/callback. Configure persistent storage for production.`,
  )
  const fullStack = framework === 'next' || framework === 'nuxt'
  const packages = []
  if (frontend) {
    packages.push('@seeridia/authority')
    if (frontend !== 'html') packages.push('@seeridia/authority-' + frontend)
    console.log('Bundle the sign-in example with CSS support. Serve it and /auth on the same origin.')
  }
  if (framework !== 'fastapi' && (!fullStack || frontend)) packages.push('@seeridia/authority-server')
  if (fullStack) packages.push('@seeridia/authority-' + framework)
  if (packages.length)
    console.log(
      [pm, pm === 'npm' ? 'install' : 'add', ...packages.map((name) => name + '@' + preview)].join(' '),
    )
  if (frontend && framework === 'fastapi')
    console.log(`python -m pip install 'seer-authority[fastapi]==${preview}' uvicorn`)
  if (mode === 'embedded') {
    console.log('Register the exact SEER_APP_URL as the parent origin. Run doctor --offline --embedded.')
  }
  if (frontend) {
    const guide = mode === 'embedded' ? 'identity/#availability' : 'quickstarts/?version=' + preview
    console.log('Verify /auth/session after login. See https://authority-docs.seeridia.top/en/' + guide)
  }
}
function init() {
  const pkg = project()
  const deps = { ...pkg.devDependencies, ...pkg.dependencies }
  const framework =
    values.framework ??
    ['next', 'nuxt', 'express'].find((key) => deps[key]) ??
    (existsSync(file('pyproject.toml')) ? 'fastapi' : 'node')
  const pm = existsSync(file('pnpm-lock.yaml'))
    ? 'pnpm'
    : existsSync(file('yarn.lock'))
      ? 'yarn'
      : existsSync(file('bun.lock'))
        ? 'bun'
        : 'npm'
  const prefix = framework === 'next' && existsSync(file('src/app')) ? 'src/' : ''
  const setup = {
    express: [
      'authority.mjs',
      "import {createAuth} from '@seeridia/authority-server/express'\nexport const auth=createAuth()\n// Before body parsers: app.use('/auth',auth.router())\n",
    ],
    node: [
      'authority.mjs',
      "import {createAuth} from '@seeridia/authority-server/node'\nexport const auth=createAuth()\nexport const handleAuth=auth.handler()\n",
    ],
    next: [
      prefix + 'app/auth/[...seer]/route.js',
      "import {createAuth} from '@seeridia/authority-next'\nexport const runtime='nodejs'\nexport const {GET, POST}=createAuth().handlers\n",
    ],
    nuxt: [
      'server/routes/auth/[...seer].js',
      "import {createAuth} from '@seeridia/authority-nuxt/server'\nexport default createAuth().handler\n",
    ],
    fastapi: ['authority.example.env', '# See examples/fastapi and configure the same-origin middleware.\n'],
  }
  if (!Object.hasOwn(setup, framework)) throw Error()
  const [path, content] = setup[framework]
  const defaultFrontend = framework === 'next' ? 'react' : framework === 'nuxt' ? 'vue' : 'html'
  const frontend = values.frontend ?? (values.mode || values.embedded ? defaultFrontend : undefined)
  const env =
    'SEER_ISSUER=https://id.example.com/api/auth\nSEER_APP_URL=https://blog.example.com\nSEER_CLIENT_ID=\nSEER_CLIENT_SECRET=\n' +
    (mode === 'embedded'
      ? '# One HTTPS frame origin for this app, private for private access, without a path\nSEER_FRAME_ORIGIN=\n'
      : '')
  const files =
    framework === 'fastapi'
      ? [[path, content + env]]
      : [
          [path, content],
          ['.env.seer.example', env],
        ]
  if (frontend !== undefined) files.push(signInExample(frontend, framework, mode))
  instructions(framework, frontend, pm)
  for (const [name, body] of files) {
    for (let dir = dirname(file(name)); dir !== root; dir = dirname(dir)) {
      const stat = lstatSync(dir, { throwIfNoEntry: false })
      if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw Error()
    }
    if (lstatSync(file(name), { throwIfNoEntry: false })) throw Error()
    console.log(
      '+ ' +
        name +
        '\n' +
        body
          .trim()
          .split('\n')
          .map((s) => '+ ' + s)
          .join('\n'),
    )
  }
  if (!values.write) return console.log('Dry run. Pass --write to create files. Never commit local secrets.')
  for (const [name, body] of files) {
    mkdirSync(dirname(file(name)), { recursive: true })
    writeFileSync(file(name), body, { flag: 'wx' })
  }
}
function safe(value, origin = false) {
  const url = URL.parse(value)
  if (
    !url ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.href !== value + (origin ? '/' : '') ||
    url.pathname.includes('/.well-known')
  )
    return false
  if (origin && url.origin !== value) return false
  return (
    url.protocol === 'https:' ||
    (process.env.NODE_ENV !== 'production' &&
      url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  )
}
async function doctor() {
  const env = process.env
  console.log('Diagnostic ' + randomUUID())
  const verify = (flag, label) => {
    if (!flag) process.exitCode = 1
    console.log((flag ? 'OK ' : 'CHECK ') + label)
  }
  const issuer = env.SEER_ISSUER
  const app = env.SEER_APP_URL
  const validIssuer = safe(issuer) || safe(issuer, true)
  verify(Number(process.versions.node.split('.')[0]) >= 24, 'Node >=24')
  verify(validIssuer, 'SEER_ISSUER exact provider URL')
  const frame = env.SEER_FRAME_ORIGIN
  const embedded = mode === 'embedded' || frame !== undefined
  const validApp = safe(app, true) && (!embedded || !app.includes('*'))
  verify(validApp, 'SEER_APP_URL canonical site origin')
  if (embedded) {
    const url = URL.parse(frame)
    verify(
      url?.protocol === 'https:' &&
        url.origin === frame &&
        !url.hostname.includes('*') &&
        url.hostname !== URL.parse(app)?.hostname &&
        url.hostname !== URL.parse(issuer)?.hostname,
      'SEER_FRAME_ORIGIN exact HTTPS origin on a separate host from app and issuer',
    )
    console.log(
      'MANUAL Verify the registered parent origin and issuer binding. Private apps need the private frame and its WebAuthn related origin. Test cancellation and session pickup in the browser.',
    )
  }
  for (const k of ['SEER_CLIENT_ID', 'SEER_CLIENT_SECRET']) verify(!!env[k]?.trim(), k + ' present')
  if (env.SEER_CALLBACK_URL)
    verify(
      env.SEER_CALLBACK_URL === app + '/auth/callback',
      'SEER_CALLBACK_URL must match the registered path',
    )
  if (env.NODE_ENV === 'production')
    console.log('MANUAL Confirm the configured persistent store and secure, host-only cookies.')
  if (!values.offline && validIssuer) {
    try {
      const res = await fetch(issuer + '/.well-known/openid-configuration', {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      })
      if (!res.ok) throw Error()
      const doc = await res.json()
      verify(doc.issuer === issuer, 'Issuer matches discovery')
      for (const name of ['authorization_endpoint', 'token_endpoint', 'userinfo_endpoint', 'jwks_uri'])
        verify(safe(doc[name]) && new URL(doc[name]).origin === new URL(issuer).origin, name)
      verify(doc.code_challenge_methods_supported?.includes('S256'), 'PKCE S256')
      verify(doc.id_token_signing_alg_values_supported?.includes('RS256'), 'RS256')
      verify(
        doc.token_endpoint_auth_methods_supported?.includes('client_secret_basic'),
        'client_secret_basic',
      )
    } catch {
      verify(false, 'Discovery unreachable or invalid. Verify network, TLS and issuer path.')
    }
  }
  if (!values.offline && validApp) {
    try {
      const res = await fetch(app + '/auth/session', { redirect: 'error', signal: AbortSignal.timeout(5000) })
      verify(
        res.ok &&
          (await res.json()).status === 'anonymous' &&
          res.headers.get('cache-control')?.includes('no-store'),
        'Public route and private, no-store session response',
      )
    } catch {
      verify(false, 'Verify reverse proxy and /auth/session route')
    }
  }
  console.log(
    'MANUAL Compare the callback with the client registration. Sign in and test protected routes separately.',
  )
}
function demo() {
  if (project().name !== 'seer-authority' || !existsSync(file('scripts/sso-lab.ts'))) {
    console.error(
      'Run inside a trusted checkout of https://github.com/Seeridia/seer-authority after npm ci --ignore-scripts, or use --dir.',
    )
    process.exitCode = 1
    return
  }
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    DISPLAY: process.env.DISPLAY,
    NEXT_TELEMETRY_DISABLED: '1',
  }
  process.exitCode = spawnSync('npm', ['run', 'demo:sso'], { cwd: root, stdio: 'inherit', env }).status ?? 1
}
try {
  const command = positionals[0]
  if (isManagement) {
    const { management } = await import('./management.js')
    await management(process.argv.slice(2))
  } else if (values.help || !command) console.log(usage)
  else if (
    !['redirect', 'popup', 'embedded'].includes(mode) ||
    (values.embedded && mode !== 'embedded') ||
    (command !== 'init' && values.frontend !== undefined) ||
    (command === 'demo' && (values.mode || values.embedded))
  ) {
    console.error(usage)
    process.exitCode = 1
  } else if (command === 'init') init()
  else if (command === 'doctor') await doctor()
  else if (command === 'demo') demo()
  else {
    console.error(usage)
    process.exitCode = 1
  }
} catch {
  console.error(
    'Cannot proceed. Check framework, frontend, project, existing files and permissions. Existing files are never overwritten.',
  )
  process.exitCode = 1
}
