import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { build } from 'esbuild'

const asset = (file) => readFileSync(new URL(import.meta.resolve('@seeridia/authority/brand/' + file)))
const svg = asset('seer.svg')
const { button, color } = JSON.parse(asset('tokens.json')).seer
const rgb = (token) => 'rgb(' + token.$value.components.map((v) => Math.round(v * 255)).join(', ') + ')'

test('the optional stylesheet bundles the original SEER vector from Figma 0:5', async () => {
  assert.equal(
    createHash('sha256').update(svg).digest('hex'),
    'fc2295c3c81cb9a52842301026f78ccc110110a552b542a47ac9241ee6f3baab',
  )
  const { outputFiles } = await build({
    stdin: { contents: "import '@seeridia/authority/brand/button.css'", resolveDir: process.cwd() },
    loader: { '.svg': 'file' },
    bundle: true,
    outdir: 'dist',
    write: false,
  })
  assert.ok(outputFiles.some((file) => file.path.endsWith('.css') && file.text.includes('mask:')))
  assert.ok(outputFiles.some((file) => file.path.endsWith('.svg') && svg.equals(file.contents)))
})

test('brand preview matches tokens, preserves the accessible label and fits narrow screens', async (t) => {
  const browser = await chromium.launch({
    channel: existsSync(chromium.executablePath()) ? undefined : 'chrome',
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const types = { 'preview.html': 'text/html', 'button.css': 'text/css', 'seer.svg': 'image/svg+xml' }
  await page.route('**/*', (route) => {
    const file = new URL(route.request().url()).pathname.slice(1)
    return types[file] ? route.fulfill({ contentType: types[file], body: asset(file) }) : route.abort()
  })
  const image = page.waitForResponse('https://brand.test/seer.svg')
  await page.goto('https://brand.test/preview.html')
  assert.ok(svg.equals(await (await image).body()))
  const login = page.getByRole('button', { name: 'Sign in with SEER', exact: true })
  const style = (key, pseudo) => login.evaluate((el, [k, p]) => getComputedStyle(el, p)[k], [key, pseudo])
  await page.keyboard.press('Tab')
  assert.equal(await style('outlineStyle'), 'solid')
  assert.equal(await style('outlineWidth'), button.focusWidth.$value.value + 'px')
  for (const theme of ['blue', 'white', 'dark']) {
    await page.mouse.move(0, 0)
    await page.getByLabel('Theme').selectOption(theme)
    assert.equal(await style('backgroundColor'), rgb(color[theme]))
    assert.equal(await style('backgroundColor', '::before'), await style('color'))
    assert.match(await style('maskImage', '::before'), /\/seer\.svg/)
    await login.hover()
    assert.equal(await style('backgroundColor'), rgb(color[theme + 'Hover']))
    await page.mouse.down()
    assert.equal(await style('backgroundColor'), rgb(color[theme + 'Pressed']))
    await page.mouse.up()
  }
  for (const size of ['standard', 'compact']) {
    await page.setViewportSize({ width: size === 'compact' ? 320 : 1280, height: 800 })
    await page.getByLabel('Compact').setChecked(size === 'compact')
    assert.equal((await login.boundingBox()).height, button[size].height.$value.value)
    for (const axis of ['width', 'height'])
      assert.equal(await style(axis, '::before'), button[size].logo.$value.value + 'px')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await page.getByLabel('Disabled').check()
  assert.ok(await login.isDisabled())
  assert.equal(await style('opacity'), String(button.disabledOpacity.$value))
  assert.match(await page.locator('#snippet').textContent(), /type="submit".*data-seer-size="compact".*disabled/)
  await page.emulateMedia({ forcedColors: 'active' })
  assert.equal(await style('opacity'), '1')
})
