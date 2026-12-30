import { test } from 'node:test'
import { mkdtemp, readdir, rm, symlink, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

async function project(t, env = {}) {
  const cwd = await mkdtemp(join(tmpdir(), 'seer-cli-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const secret = randomUUID()
  const run = (...args) =>
    spawnSync(process.execPath, [resolve('packages/cli/cli.js'), ...args], {
      cwd,
      encoding: 'utf8',
      env: { SEER_CLIENT_SECRET: secret, ...env },
    })
  return { cwd, run, secret }
}

test('demo points to the public Authority checkout when run outside it', async (t) => {
  const { run } = await project(t)
  const result = run('demo')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /https:\/\/github\.com\/Seeridia\/seer-authority after npm ci --ignore-scripts/)
})

test('CLI dry-run, explicit write, overwrite refusal and diagnostic redaction', async (t) => {
  const { cwd, run, secret } = await project(t)
  await writeFile(join(cwd, 'package.json'), '{"dependencies":{"next":"16"}}')
  const preview = run('init').stdout
  assert.match(preview, /Dry run/)
  assert.match(preview, /^npm install @seeridia\/authority-next@0\.5\.0$/m)
  assert.doesNotMatch(preview, /SignIn|SEER_FRAME_ORIGIN|embedded/)
  const path = join(cwd, 'app/auth/[...seer]/route.js')
  await assert.rejects(readFile(path))
  assert.equal(run('init', '--write').status, 0)
  assert.match(await readFile(path, 'utf8'), /\.handlers/)
  assert.equal(run('init', '--write').status, 1)
  const result = run('doctor', '--offline')
  assert.equal(result.status, 1)
  assert.ok(!(result.stdout + result.stderr).includes(secret))
})

test('FastAPI detection still generates only an environment example by default', async (t) => {
  const { cwd, run } = await project(t)
  await writeFile(join(cwd, 'pyproject.toml'), '')
  const result = run('init', '--write')
  assert.equal(result.status, 0)
  assert.doesNotMatch(result.stdout, /install|SEER_FRAME_ORIGIN/)
  assert.deepEqual((await readdir(cwd)).sort(), ['authority.example.env', 'pyproject.toml'])
})

for (const [frontend, framework, file, source] of [
  ['html', 'node', 'sign-in.html', 'authority'],
  ['react', 'express', 'SignIn.jsx', 'authority-react'],
  ['vue', 'fastapi', 'SignIn.vue', 'authority-vue'],
  ['svelte', 'express', 'SignIn.svelte', 'authority-svelte'],
  ['react', 'next', 'SignIn.jsx', 'authority-next/client'],
  ['vue', 'nuxt', 'SignIn.vue', 'authority-nuxt/client'],
]) {
  test(`CLI generates ${frontend} with ${framework} and keeps secrets on the server`, async (t) => {
    const { cwd, run, secret } = await project(t)
    const args = ['init', '--framework', framework, '--frontend', frontend]
    const preview = run(...args)
    assert.equal(preview.status, 0)
    assert.match(preview.stdout, /mode[=: ]+['"]redirect['"]/)
    assert.match(preview.stdout, /npm install @seeridia\/authority@0\.5\.0/)
    if (frontend !== 'html') assert.ok(preview.stdout.includes('@seeridia/authority-' + frontend + '@0.5.0'))
    if (framework === 'fastapi') {
      assert.match(preview.stdout, /seer-authority\[fastapi\]==0\.5\.0/)
      assert.doesNotMatch(preview.stdout, /authority-server/)
    } else assert.match(preview.stdout, /@seeridia\/authority-server@0\.5\.0/)
    assert.doesNotMatch(preview.stdout, /SEER_FRAME_ORIGIN/)
    assert.deepEqual(await readdir(cwd), [])

    const write = run(...args, '--embedded', '--write')
    assert.equal(write.status, 0)
    assert.match(write.stdout, /doctor --offline --embedded/)
    assert.match(write.stdout, /npm install @seeridia\/authority@0\.5\.0/)
    if (framework === 'fastapi') assert.match(write.stdout, /seer-authority\[fastapi\]==0\.5\.0/)
    assert.ok(!(write.stdout + write.stderr).includes(secret))
    const client = await readFile(join(cwd, file), 'utf8')
    assert.ok(client.includes(`from '@seeridia/${source}'`))
    assert.match(client, /mode[=: ]+['"]embedded['"]/)
    assert.match(client, /authority\/style\.css'[\s\S]+authority\/brand\/button\.css'/)
    assert.match(
      client,
      frontend === 'html' ? /mountSignIn\(/ : /useSession\(\)[\s\S]+<UserMenu[\s\S]+<SignInButton/,
    )
    assert.doesNotMatch(client, /SEER_|authority-server|\/api\/v1\/frame|postMessage|method=/)
    const env = await readFile(
      join(cwd, framework === 'fastapi' ? 'authority.example.env' : '.env.seer.example'),
      'utf8',
    )
    assert.match(env, /^SEER_FRAME_ORIGIN=$/m)
    assert.match(env, /^SEER_CLIENT_SECRET=$/m)
    assert.ok(!env.includes(secret))
  })
}

test('explicit modes pick a frontend for the selected framework', async (t) => {
  const { run } = await project(t)
  assert.match(run('init', '--mode', 'popup').stdout, /mountSignIn.*mode: 'popup'/)
  assert.match(run('init', '--mode', 'embedded', '--framework', 'next').stdout, /authority-next\/client/)
  assert.match(run('init', '--embedded', '--framework', 'nuxt').stdout, /authority-nuxt\/client/)
})

test('invalid options and existing frontend paths fail before writing backend files', async (t) => {
  const { cwd, run } = await project(t)
  for (const args of [
    ['--frontend', '../x'],
    ['--mode', 'inline'],
    ['--mode', 'popup', '--embedded'],
  ]) {
    assert.equal(run('init', '--write', ...args).status, 1)
  }
  assert.deepEqual(await readdir(cwd), [])
  await writeFile(join(cwd, 'SignIn.vue'), 'keep')
  await symlink('missing', join(cwd, 'SignIn.jsx'))
  for (const frontend of ['react', 'vue']) {
    assert.equal(run('init', '--frontend', frontend, '--write').status, 1)
  }
  assert.deepEqual((await readdir(cwd)).sort(), ['SignIn.jsx', 'SignIn.vue'])
  assert.equal(await readFile(join(cwd, 'SignIn.vue'), 'utf8'), 'keep')
})

const server = {
  SEER_APP_URL: 'https://blog.example.com',
  SEER_ISSUER: 'https://id.example.com/api/auth',
  SEER_CLIENT_ID: 'blog-dev',
}
test('doctor leaves frame configuration optional unless embedded is requested', async (t) => {
  const { run } = await project(t, server)
  const legacy = run('doctor', '--offline')
  assert.equal(legacy.status, 0)
  assert.doesNotMatch(legacy.stdout, /SEER_FRAME_ORIGIN/)
  const absent = run('doctor', '--offline', '--embedded')
  assert.equal(absent.status, 1)
  assert.match(absent.stdout, /CHECK SEER_FRAME_ORIGIN/)
  const configured = await project(t, { ...server, SEER_FRAME_ORIGIN: 'https://frame.example.com:8443' })
  const result = configured.run('doctor', '--offline', '--embedded')
  assert.equal(result.status, 0)
  assert.match(result.stdout, /OK SEER_FRAME_ORIGIN/)
  assert.match(result.stdout, /MANUAL .*parent origin/)
  const wildcard = await project(t, {
    ...server,
    SEER_APP_URL: 'https://*.example.com',
    SEER_FRAME_ORIGIN: 'https://frame.example.com',
  })
  assert.match(wildcard.run('doctor', '--offline').stdout, /CHECK SEER_APP_URL/)
})

test('doctor rejects invalid frame origins without echoing values even without --embedded', async (t) => {
  for (const origin of [
    '',
    'not-a-url',
    'http://localhost:4100',
    'http://frame.example.com',
    'https://*.example.com',
    'https://frame.example.com:443',
    'https://frame.example.com/',
    'https://frame.example.com/path',
    'https://frame.example.com?q=1',
    'https://frame.example.com#fragment',
    'https://user:password@frame.example.com',
    server.SEER_APP_URL,
    'https://blog.example.com:8443',
    'https://id.example.com',
  ]) {
    const { run, secret } = await project(t, { ...server, SEER_FRAME_ORIGIN: origin })
    const result = run('doctor', '--offline')
    assert.equal(result.status, 1, origin)
    assert.match(result.stdout, /CHECK SEER_FRAME_ORIGIN/)
    const output = result.stdout + result.stderr
    assert.ok(!output.includes(secret))
    if (origin) assert.ok(!output.includes(origin))
  }
})
