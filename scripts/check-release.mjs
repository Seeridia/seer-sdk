import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { mkdtemp, readFile, writeFile, cp, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { npmPackages } from './npm-packages.mjs'

const cwd = await mkdtemp(join(tmpdir(), 'seer-consumer-'))
// Temporary consumers are outside the workspace, so version-manager shims can select a different Node.
const env = {
  ...process.env,
  PATH: [dirname(process.execPath), process.env.PATH].join(delimiter),
  npm_config_audit: 'false',
  npm_config_fund: 'false',
}
delete env.SEER_TOKEN
delete env.SEER_URL
delete env.SEER_CLIENT_CERT_FILE
delete env.SEER_CLIENT_KEY_FILE
delete env.SEER_CA_FILE
const run = (cmd, args) =>
  execFileSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env,
  })
try {
  const { devDependencies: deps, version, overrides } = JSON.parse(await readFile('package.json'))
  const packages = {}
  for (const row of (await readFile('dist/SHA256SUMS', 'utf8')).trim().split('\n')) {
    const [hash, name] = row.split('  ')
    const path = resolve('dist', name)
    assert.equal(
      createHash('sha256')
        .update(await readFile(path))
        .digest('hex'),
      hash,
    )
    const meta = JSON.parse(execFileSync('tar', ['-xOf', path, 'package/package.json'], { encoding: 'utf8' }))
    if (meta.private) continue
    assert.equal(meta.version, version)
    assert.equal(meta.publishConfig.access, 'public')
    packages[meta.name] = 'file:' + path
  }
  assert.deepEqual(Object.keys(packages).sort(), npmPackages.map((name) => '@seeridia/' + name).sort())
  for (const k of ['embedded-postgres', 'prettier', '@playwright/test', 'esbuild']) delete deps[k]
  await writeFile(
    join(cwd, 'package.json'),
    JSON.stringify({ type: 'module', private: true, overrides, dependencies: { ...deps, ...packages } }),
  )
  run('npm', [
    'install',
    '--ignore-scripts',
    '--prefer-offline',
    '--no-audit',
    '--no-fund',
    '--registry=https://registry.npmjs.org',
  ])
  for (const pkg of Object.keys(packages)) {
    const p = JSON.parse(await readFile(join(cwd, 'node_modules', pkg, 'package.json')))
    assert.equal(p.name, pkg)
    assert.equal(p.version, version)
    for (const [dep, range] of Object.entries(p.dependencies ?? {})) {
      if (dep.startsWith('@seeridia/')) assert.equal(range, version, pkg + ' depends on ' + dep)
    }
  }
  await cp('tests/consumer.ts', join(cwd, 'consumer.ts'))
  run(join(cwd, 'node_modules/.bin/tsc'), [
    '--noEmit',
    '--target',
    'es2022',
    '--module',
    'nodenext',
    '--skipLibCheck',
    '--strict',
    '--types',
    'node',
    'consumer.ts',
  ])
  run(process.execPath, [
    '--input-type=module',
    '-e',
    `import assert from 'node:assert/strict'
 for (const suffix of ['', '-react','-vue','-server','-server/node','-server/hono','-server/fastify','-server/express','-admission','-management','-next/client','-nuxt','-nuxt/server']) await import('@seeridia/authority'+suffix)
 assert.equal((await import('@seeridia/authority')).createAuth().basePath,'/auth')`,
  ])
  run(join(cwd, 'node_modules/.bin/create-authority'), ['--help'])
  run(join(cwd, 'node_modules/.bin/authority-mcp'), ['--help'])
  await cp('tests/management.test.mjs', join(cwd, 'management.test.mjs'))
  run(process.execPath, ['--test', 'management.test.mjs'])
  console.log('PASS clean npm install, imports, TypeScript, management CLI and stdio MCP')
  if (!process.argv.includes('--skip-build')) {
    for (const name of ['next', 'nuxt'])
      await cp('examples/' + name, join(cwd, 'examples', name), {
        recursive: true,
        filter: (path) => !/(?:^|\/)(?:\.next|\.nuxt|\.output|node_modules|\.env.*)$/.test(path),
      })
    run(process.execPath, [resolve('scripts/frameworks.mjs'), cwd])
  }
} finally {
  await rm(cwd, { recursive: true, force: true, maxRetries: 5 })
}
