// Runs the real program on a real file in a real browser.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
export const EXE = join(root, 'bin', process.platform === 'win32' ? 'ethis.exe' : 'ethis')
let browser
export const launch = async () => (browser ??= await chromium.launch({ channel: 'chrome' }))
export const shut = async (code = 0) => { await Promise.race([browser?.close(), new Promise((r) => setTimeout(r, 3000))]); process.exit(code) }

export async function open(text, { name = 'README.md', args = [], env = {}, files = {}, size = { width: 1120, height: 900 }, dark = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ethis-e2e-'))
  const path = join(dir, name)
  if (text !== null) writeFileSync(path, text)
  for (const [f, data] of Object.entries(files)) writeFileSync(join(dir, f), data)
  const target = args.some((a) => !a.startsWith('--')) ? [] : [path]
  const proc = spawn(EXE, ['--no-open', ...args, ...target], { cwd: dir, env: { ...process.env, ...env } })
  let out = '', err = ''
  proc.stdout.on('data', (d) => (out += d))
  const url = await new Promise((ok, no) => {
    proc.stderr.on('data', (d) => { err += d; const m = /http:\S+/.exec(err); if (m) ok(m[0]) })
    proc.on('exit', (c) => no(new Error(`exit ${c}: ${err}`)))
  })
  const exit = new Promise((r) => proc.on('exit', (code) => r(code)))
  const ctx = await (await launch()).newContext({ viewport: size, colorScheme: dark ? 'dark' : 'light', permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await ctx.newPage()
  const problems = []
  page.on('pageerror', (e) => problems.push(String(e)))
  page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource/.test(m.text())) problems.push(m.text()) })
  await page.goto(url)
  await page.waitForSelector('.csv-table, .env-table, .preview-frame, .editor-host:not([hidden]) .cm-content')
  const doc = () => page.evaluate(() => window.__ethis.view.state.doc.toString())
  const cursor = () => page.evaluate(() => window.__ethis.view.state.selection.main.head)
  /** Put the cursor after some text, the way a person would leave it. */
  const at = async (needle, end = true) => {
    await page.evaluate(([n, e]) => {
      const v = window.__ethis.view
      const i = v.state.doc.toString().indexOf(n)
      if (i < 0) throw new Error('not found: ' + n)
      v.dispatch({ selection: { anchor: i + (e ? n.length : 0) }, scrollIntoView: true })
      v.focus()
    }, [needle, end])
  }
  const keys = async (...ks) => { for (const k of ks) await page.keyboard.press(k) }
  return {
    dir, path, page, proc, url, problems, doc, cursor, at, keys, exit,
    type: (t) => page.keyboard.type(t),
    disk: () => readFileSync(path, 'utf8'),
    stdout: () => out, stderr: () => err,
    close: async () => { proc.kill(); await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 2000))]); await exit; try { rmSync(dir, { recursive: true }) } catch { /* still in use */ } },
  }
}
