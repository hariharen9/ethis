// The website: the built files on a plain static server, with no terminal program behind them.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launch, shut } from './harness.mjs'
const dist = resolve(fileURLToPath(import.meta.url), '../../../dist')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
const server = createServer((q, r) => {
  const f = join(dist, q.url.split('?')[0].replace(/\/$/, '/index.html'))
  try { const b = readFileSync(f); r.setHeader('Content-Type', types[extname(f)] ?? 'application/octet-stream'); r.end(b) } catch { r.statusCode = 404; r.end() }
}).listen(0)
const url = `http://localhost:${server.address().port}/`
let failed = 0
const check = async (name, f) => { try { await f(); console.log('ok   ' + name) } catch (e) { failed++; console.log('FAIL ' + name + '\n' + String(e.message).slice(0, 700)) } }
const ctx = await (await launch()).newContext({ viewport: { width: 1120, height: 820 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] })
const page = await ctx.newPage(); const problems = []
page.on('pageerror', (e) => problems.push(String(e))); page.setDefaultTimeout(8000)
await page.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker })
await page.goto(url); await page.waitForSelector('.cm-content'); await page.waitForTimeout(400)
await page.screenshot({ path: join(process.argv[2], 'web.png') })
const doc = () => page.evaluate(() => window.__mdthis.view.state.doc.toString())
const drop = (name, text) => page.evaluate(([n, t]) => {
  const d = new DataTransfer(); d.items.add(new File([t], n, { type: 'text/markdown' }))
  for (const k of ['dragenter', 'dragover', 'drop']) document.querySelector('.cm-content').dispatchEvent(new DragEvent(k, { dataTransfer: d, bubbles: true, cancelable: true }))
}, [name, text])
await check('drop a file, edit it, download it with its line endings', async () => {
  await drop('notes.md', 'one\r\n\r\n**two**\r\n')
  await page.waitForFunction(() => window.__mdthis.view.state.doc.toString().startsWith('one'))
  await page.evaluate(() => { const v = window.__mdthis.view; v.dispatch({ selection: { anchor: 3 } }); v.focus() })
  await page.keyboard.type('!')
  const [d] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')])
  assert.equal(d.suggestedFilename(), 'notes.md'); assert.equal(readFileSync(await d.path(), 'utf8'), 'one!\r\n\r\n**two**\r\n')
})
await check('unsaved work survives a reload', async () => {
  await page.keyboard.type('?'); await page.waitForTimeout(500)
  page.on('dialog', (d) => d.accept())
  await page.reload(); await page.waitForSelector('.cm-content')
  assert.equal(await doc(), 'one!?\n\n**two**\n')
})
const more = async (item) => { await page.click('[aria-label="Copy, export and more"]'); await page.click(`.menu >> text=${item}`) }
await check('copy for Word, copy Markdown, export HTML', async () => {
  await more('Copy for Word or email'); await page.waitForSelector('.toast')
  const html = await page.evaluate(async () => { const [i] = await navigator.clipboard.read(); return (await i.getType('text/html')).text() })
  assert.match(html, /<strong>two<\/strong>/)
  await more('Copy Markdown'); await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n')), 'one!?\n\n**two**\n')
  const [d] = await Promise.all([page.waitForEvent('download'), more('Export as HTML')])
  const out = readFileSync(await d.path(), 'utf8'); assert.match(out, /^<!doctype html>/i); assert.match(out, /<strong>two<\/strong>/); assert.doesNotMatch(out, /<script/)
})
await check('a hostile file cannot run code', async () => {
  await drop('evil.md', '# x\n\n<img src=x onerror="window.bad=1">\n\n<script>window.bad=1</script>\n\n<iframe srcdoc="<script>parent.bad=1</script>"></iframe>\n\n[a](javascript:window.bad=1)\n\n<a href="javascript:window.bad=1">b</a>\n\n<svg onload="window.bad=1"></svg>\n\n```mermaid\nflowchart LR\n A["<img src=x onerror=window.bad=1>"]\n click A "javascript:window.bad=1"\n```\n\n$\\href{javascript:window.bad=1}{x}$\n')
  await page.waitForFunction(() => window.__mdthis.view.state.doc.toString().startsWith('# x')); await page.waitForTimeout(1200)
  assert.equal(await page.evaluate(() => window.bad), undefined)
  assert.equal(await page.locator('.cm-content a[href^="javascript"], .cm-content iframe, .cm-content [onerror]').count(), 0)
})
await check('each tab keeps its own unsaved work, up to the last keystroke', async () => {
  const c = await (await launch()).newContext(); const tab = async () => { const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('dialog', (d) => d.accept()); await p.goto(url); await p.waitForSelector('.cm-content'); return p }
  const put = (p, t) => p.evaluate((t) => { const v = window.__mdthis.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }) }, t)
  const got = (p) => p.evaluate(() => window.__mdthis.view.state.doc.toString())
  const a = await tab(), b = await tab()
  await put(a, 'from a'); await put(b, 'from b'); await a.waitForTimeout(450)
  await a.evaluate(() => { const v = window.__mdthis.view; v.dispatch({ changes: { from: 6, insert: '!' } }) })
  await a.close({ runBeforeUnload: false }); await b.waitForTimeout(300)
  const back = await tab(); assert.equal(await got(back), 'from a!')
  await b.reload(); await b.waitForSelector('.cm-content'); assert.equal(await got(b), 'from b')
  await c.close()
})
await check('dropping a file and then staying leaves the page alone', async () => {
  const c = await (await launch()).newContext(); const p = await c.newPage(); p.on('dialog', (d) => d.dismiss()); await p.goto(url); await p.waitForSelector('.cm-content')
  await p.evaluate(() => { const v = window.__mdthis.view; v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'mine' } }) }); await p.waitForTimeout(100)
  await p.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(['theirs'], 'x.md', { type: 'text/markdown' })); document.querySelector('.cm-line').dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true, clientX: 300, clientY: 100 })) })
  await p.waitForTimeout(400); assert.equal(await p.evaluate(() => window.__mdthis.view.state.doc.toString()), 'mine')
  await c.close()
})
await check('no errors on the page', async () => assert.deepEqual(problems, []))
server.close(); await shut(failed ? 1 : 0)
