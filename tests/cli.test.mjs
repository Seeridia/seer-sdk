import { test } from 'node:test'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
test('CLI dry-run, explicit write, overwrite refusal and diagnostic redaction', async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), 'seer-cli-'))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  const secret = randomUUID()
  const run = (...args) =>
    spawnSync(process.execPath, [resolve('packages/cli/cli.js'), ...args], {
      cwd,
      encoding: 'utf8',
      env: { SEER_CLIENT_SECRET: secret },
    })
  await writeFile(join(cwd, 'package.json'), '{"dependencies":{"next":"16"}}')
  assert.match(run('init').stdout, /Dry run/)
  const path = join(cwd, 'app/auth/[...seer]/route.js')
  await assert.rejects(readFile(path))
  assert.equal(run('init', '--write').status, 0)
  assert.match(await readFile(path, 'utf8'), /\.handlers/)
  assert.equal(run('init', '--write').status, 1)
  const result = run('doctor', '--offline')
  assert.equal(result.status, 1)
  assert.ok(!(result.stdout + result.stderr).includes(secret))
})
