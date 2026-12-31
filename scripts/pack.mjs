import { execFileSync } from 'node:child_process'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
await mkdir('dist', { recursive: true })
const lines = []
const packages = await readdir('packages', { withFileTypes: true })
for (const name of packages.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
  const pkg = JSON.parse(await readFile('packages/' + name + '/package.json'))
  const [result] = JSON.parse(
    execFileSync(
      'npm',
      ['pack', '--ignore-scripts', '--json', '--workspace', pkg.name, '--pack-destination', 'dist'],
      { encoding: 'utf8' },
    ),
  )
  const files = result.files.map((f) => f.path)
  for (const path of ['README.md', 'LICENSE', 'package.json'])
    assert.ok(files.includes(path), pkg.name + ' missing ' + path)
  for (const path of Object.values(pkg.exports ?? {}).flatMap((x) =>
    typeof x === 'string' ? [x] : Object.values(x),
  ))
    assert.ok(files.includes(path.slice(2)), pkg.name + ' missing ' + path)
  for (const path of Object.values(pkg.bin ?? {}))
    assert.ok(files.includes(path.replace(/^\.\//, '')), pkg.name + ' missing executable ' + path)
  assert.ok(!files.some((path) => /\.env|node_modules|\.pem|\.key|\.log|\.map$|^test\//.test(path)))
  const digest = createHash('sha256')
    .update(await readFile('dist/' + result.filename))
    .digest('hex')
  lines.push(digest + '  ' + result.filename)
  console.log(pkg.name + ' ' + result.version + ' (' + result.size + ' bytes)')
}
const [blog] = JSON.parse(
  execFileSync(
    'npm',
    ['pack', '--ignore-scripts', '--json', './examples/blog', '--pack-destination', 'dist'],
    { encoding: 'utf8' },
  ),
)
lines.push(
  createHash('sha256')
    .update(await readFile('dist/' + blog.filename))
    .digest('hex') +
    '  ' +
    blog.filename,
)
await writeFile('dist/SHA256SUMS', lines.sort().join('\n') + '\n')
