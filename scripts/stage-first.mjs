// One-time npm bootstrap. Requires a local npm account, never reads or uploads auth data.
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const cwd = await mkdtemp(join(tmpdir(), 'seer-stage-'))
try {
  execFileSync(
    'gh',
    ['release', 'download', 'v0.1.0', '--repo', 'Seeridia/seer-sdk', '-p', '*.tgz', '-p', 'SHA256SUMS'],
    { cwd },
  )
  const sums = (await readFile(join(cwd, 'SHA256SUMS'), 'utf8')).trim().split('\n')
  for (const line of sums) {
    const [digest, file] = line.split('  ')
    if (!/^seeridia-(?:authority(?:-[a-z]+)?|create-authority)-0\.1\.0\.tgz$/.test(file)) continue
    assert.equal(
      createHash('sha256')
        .update(await readFile(join(cwd, file)))
        .digest('hex'),
      digest,
    )
    execFileSync(
      'npm',
      [
        'stage',
        'publish',
        './' + file,
        '--ignore-scripts',
        '--access=public',
        '--tag=next',
        '--registry=https://registry.npmjs.org/',
      ],
      { cwd, stdio: 'inherit' },
    )
  }
} finally {
  await rm(cwd, { recursive: true, force: true })
}
