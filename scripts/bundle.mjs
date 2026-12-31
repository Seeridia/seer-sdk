import { build } from 'esbuild'
import { compile } from 'svelte/compiler'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export async function bundle(name, embedded=false) {
  if (!['html', 'react', 'vue', 'svelte'].includes(name)) throw Error('Unknown UI')
  const source = async (path) => {
    const content = await readFile(path,'utf8')
    return embedded ? content.replaceAll("'popup'","'embedded'").replaceAll('mode="popup"','mode="embedded"') : content
  }
  const result = await build({
    entryPoints: ['examples/' + name + '/index.' + (name === 'react' ? 'jsx' : 'js')],
    bundle: true,
    platform: 'browser',
    conditions: ['browser', 'svelte'],
    write: false,
    minify: true,
    logLevel: 'silent',
    metafile: true,
    define: {
      'process.env.NODE_ENV': '"production"',
      __VUE_OPTIONS_API__: 'true',
      __VUE_PROD_DEVTOOLS__: 'false',
      __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: 'false',
    },
    plugins: [
      {
        name: 'svelte',
        setup(build) {
          build.onLoad({filter:/examples[/\\].*\.jsx?$/},async({path})=>({contents:await source(path),loader:path.endsWith('.jsx')?'jsx':'js'}))
          build.onLoad({ filter: /\.svelte$/ }, async ({ path }) => ({
            contents: compile(await source(path), { filename: path, generate: 'client' }).js.code,
            loader: 'js',
          }))
        },
      },
    ],
  })
  if (
    Object.keys(result.metafile.inputs).some((p) =>
      /authority-server|openid-client|packages\/server|node_modules\/pg\//.test(p),
    )
  )
    throw Error('Server dependencies in client')
  return result.outputFiles[0].text
}
export const html =
  '<!doctype html><html lang="en"><title>Blog · SSO</title><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="app"></div><script type="module" src="/app.js"></script></html>'
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const name = process.argv[2] || 'html'
  const script = await bundle(name)
  const target = 'dist/' + name
  await mkdir(target, { recursive: true })
  await writeFile(target + '/app.js', script)
  await writeFile(target + '/index.html', html)
  await writeFile(
    target + '/style.css',
    await readFile(new URL(import.meta.resolve('@seeridia/authority/style.css'))),
  )
  await mkdir(target + '/brand', { recursive: true })
  await writeFile(
    target + '/brand/google.png',
    await readFile(new URL(import.meta.resolve('@seeridia/authority/brand/google.png'))),
  )
  console.log('Serve ' + target + ' on the same origin as your backend.')
}
