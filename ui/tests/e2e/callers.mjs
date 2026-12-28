// Git, a pretend GitHub, pipes, and a diff that git can apply.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EXE, launch, open, shut } from './harness.mjs'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const temp = mkdtempSync(join(tmpdir(), 'mdthis-call-'))
let failed = 0
const check = async (name, f) => { try { await f(); console.log('ok   ' + name) } catch (e) { failed++; console.log('FAIL ' + name + '\n' + e.message) } }
const address = (p) => new Promise((ok) => { let s = ''; p.stderr.on('data', (d) => { s += d; const m = /http:\S+/.exec(s); if (m) ok(m[0]) }) })
const drive = async (url, f) => { const page = await (await launch()).newPage(); await page.goto(url); await page.waitForSelector('.cm-content'); await f(page); }

await check('git commit', async () => {
  const dir = join(temp, 'repo'); mkdirSync(dir)
  const git = (...a) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' })
  git('init', '-q'); writeFileSync(join(dir, 'a'), '1'); git('add', 'a')
  const p = spawn('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', 'commit'], { cwd: dir, env: { ...process.env, GIT_EDITOR: `"${EXE.replaceAll('\\', '/')}" --no-open` } })
  const done = new Promise((r) => p.on('exit', r))
  await drive(await address(p), async (page) => {
    assert.ok(await page.$('.is-raw'), 'commit messages open as plain text')
    await page.click('.cm-content'); await page.keyboard.press('Control+Home'); await page.keyboard.type('Add a'); await page.keyboard.press('Control+Enter')
  })
  assert.equal(await done, 0); assert.equal(git('log', '--format=%s').trim(), 'Add a')
})
await check('pull request description, on a pretend GitHub', async () => {
  const bin = join(temp, 'bin'), dir = join(temp, 'gh'); mkdirSync(bin); mkdirSync(dir)
  execFileSync('go', ['build', '-o', join(bin, process.platform === 'win32' ? 'gh.exe' : 'gh'), './testdata/fakegh'], { cwd: root })
  writeFileSync(join(dir, 'pr42'), 'First line\r\nsecond line\r\n\r\n- [ ] test\r\n')
  const env = { FAKE_GH_DIR: dir }
  env[Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH')] = bin + delimiter + process.env.PATH
  const e = await open(null, { args: ['pr', '42', '--diff'], env })
  assert.equal(await e.page.locator('.cm-line').count() >= 3, true, 'GitHub shows single newlines as breaks')
  await e.page.screenshot({ path: join(process.argv[2], 'pr.png') })
  await e.at('second line'); await e.type(' edited'); await e.keys('Control+Enter')
  assert.equal(await e.exit, 0)
  assert.equal(readFileSync(join(dir, 'pr42'), 'utf8'), 'First line\r\nsecond line edited\r\n\r\n- [ ] test\r\n')
  assert.match(e.stdout(), /^--- a\/pr-42\.md/)
  await e.close()
})
await check('piped text', async () => {
  const p = spawn(EXE, ['--no-open', '-']); let out = ''
  p.stdout.on('data', (d) => (out += d)); const done = new Promise((r) => p.on('exit', r))
  p.stdin.end('hi\n')
  await drive(await address(p), async (page) => { await page.click('.cm-content'); await page.keyboard.press('Control+End'); await page.keyboard.type('x'); await page.keyboard.press('Control+Enter') })
  assert.equal(await done, 0); assert.equal(out, 'hi\nx')
})
await check('piped text comes through unchanged when edits are thrown away', async () => {
  const p = spawn(EXE, ['--no-open', '-']); let out = ''
  p.stdout.on('data', (d) => (out += d)); const done = new Promise((r) => p.on('exit', r))
  p.stdin.end('hi\n')
  const url = await address(p)
  await fetch(url + 'api/close?discard=true', { method: 'POST' })
  assert.equal(await done, 1); assert.equal(out, 'hi\n')
})
await check('a huge file stays quick', async () => {
  const tour = readFileSync(join(root, 'testdata/tour.md'), 'utf8').replace(/^---[\s\S]*?---\n/, '').replace(/```mermaid[\s\S]*?```/, '')
  const text = Array.from({ length: 200 }, (_, i) => tour.replace('Install', 'Install ' + i)).join('\n')
  const t = Date.now(); const e = await open(text); const opened = Date.now() - t
  await e.at('Install 100')
  const ms = await e.page.evaluate(async () => {
    const v = window.__mdthis.view, all = []
    for (let i = 0; i < 30; i++) {
      const at = v.state.selection.main.head, t = performance.now()
      v.dispatch({ changes: { from: at, insert: 'x' }, selection: { anchor: at + 1 }, userEvent: 'input.type' })
      all.push(performance.now() - t); await new Promise((r) => requestAnimationFrame(r))
    }
    return all.sort((a, b) => a - b)
  })
  console.log(`     ${text.split('\n').length} lines, ${Math.round(text.length / 1024)} KB: opened in ${opened} ms, a keystroke takes ${ms[15].toFixed(1)} ms (worst ${ms[29].toFixed(1)})`)
  assert.ok(ms[15] < 16, 'typing should keep up with the screen')
  await e.close()
})
await shut(failed ? 1 : 0)
