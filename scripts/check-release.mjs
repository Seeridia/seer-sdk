import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { mkdtemp, readFile, writeFile, cp, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const cwd = await mkdtemp(join(tmpdir(), 'seer-consumer-'))
const run = (cmd, args) =>
  execFileSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, npm_config_audit: 'false', npm_config_fund: 'false' },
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
  assert.equal(Object.keys(packages).length, 9)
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
 for (const suffix of ['', '-react','-vue','-server','-server/node','-server/hono','-server/fastify','-server/express','-admission','-next/client','-nuxt','-nuxt/server']) await import('@seeridia/authority'+suffix)
 assert.equal((await import('@seeridia/authority')).createAuth().basePath,'/auth')`,
  ])
  run(join(cwd, 'node_modules/.bin/create-authority'), ['--help'])
  console.log('PASS clean npm install, imports, TypeScript and CLI')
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
