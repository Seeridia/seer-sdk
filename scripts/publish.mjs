import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const replay = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
  process.env.GITHUB_REF === 'refs/heads/main'
const version = replay
  ? JSON.parse(await readFile('package.json', 'utf8')).version
  : process.env.GITHUB_REF_NAME?.slice(1)
assert.equal(process.env.GITHUB_REPOSITORY, 'Seeridia/seer-sdk')
assert.match(version, /^\d+\.\d+\.\d+$/)
const sums = (await readFile('dist/SHA256SUMS', 'utf8')).trim().split('\n')
for (const name of [
  'authority',
  'authority-server',
  'authority-admission',
  'authority-react',
  'authority-vue',
  'authority-svelte',
  'authority-next',
  'authority-nuxt',
  'create-authority',
]) {
  const file = 'seeridia-' + name + '-' + version + '.tgz'
  const path = './dist/' + file
  const tar = await readFile(path)
  const hash = createHash('sha256').update(tar).digest('hex')
  assert.ok(sums.includes(hash + '  ' + file))
  const res = await fetch('https://registry.npmjs.org/@seeridia%2F' + name + '/' + version)
  if (res.ok) {
    assert.equal(
      (await res.json()).dist.integrity,
      'sha512-' + createHash('sha512').update(tar).digest('base64'),
    )
    console.log('Verified existing', name, version)
    continue
  }
  if (res.status !== 404) throw Error('Registry status unavailable')
  execFileSync(
    'npm',
    [
      'publish',
      path,
      '--access=public',
      '--ignore-scripts',
      '--provenance',
      '--tag=next',
      '--registry=https://registry.npmjs.org/',
    ],
    { stdio: 'inherit' },
  )
}
