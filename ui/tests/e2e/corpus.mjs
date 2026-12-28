// Real READMEs: opening and saving must change nothing, and one typed letter must change one line.
import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { open, shut } from './harness.mjs'

const store = resolve(fileURLToPath(import.meta.url), '../../../node_modules/.pnpm')
const found = new Map()
for (const pkg of readdirSync(store)) {
  const inner = join(store, pkg, 'node_modules')
  let names = []
  try { names = readdirSync(inner).flatMap((n) => (n[0] === '@' ? readdirSync(join(inner, n)).map((m) => join(n, m)) : [n])) } catch { continue }
  for (const n of names) {
    try {
      const real = realpathSync(join(inner, n))
      for (const f of readdirSync(real)) if (/\.md$/i.test(f)) found.set(join(real, f), readFileSync(join(real, f), 'utf8'))
    } catch {}
  }
}
const limit = Number(process.argv[2] ?? 60)
const all = [...found].filter(([, t]) => t.length > 200 && t.length < 400_000)
const step = Math.max(1, Math.floor(all.length / limit))
const queue = all.filter((_, i) => i % step === 0).slice(0, limit)
const total = queue.length
let bad = 0, slow = 0
await Promise.all(Array.from({ length: 5 }, async () => {
  for (let job; (job = queue.shift()); ) {
    const [path, text] = job
    const fail = (why) => { bad++; console.log('FAIL', path.slice(store.length), why) }
    let e
    try {
      const t = Date.now()
      e = await open(text)
      slow = Math.max(slow, Date.now() - t)
      await e.keys('Control+/', 'Control+/')
      // Scroll through, so every block gets drawn.
      await e.page.evaluate(async () => {
        const s = document.querySelector('.cm-scroller')
        for (let y = 0; y < s.scrollHeight && y < 60000; y += 2500) { s.scrollTop = y; await new Promise((r) => requestAnimationFrame(r)) }
      })
      if ((await e.page.locator('.count').innerText()) !== 'No changes') fail('changed on open')
      const line = await e.page.evaluate(() => {
        const v = window.__mdthis.view, d = v.state.doc
        for (let n = Math.ceil(d.lines / 2); n <= d.lines; n++) {
          const l = d.line(n)
          if (/^[A-Z][a-z]+ [a-z ]{8,}/.test(l.text)) { v.dispatch({ selection: { anchor: l.from + 4 } }); v.focus(); return n }
        }
        return 0
      })
      if (line) {
        await e.type('z'); await e.keys('Control+s'); await e.page.waitForSelector('.toast')
        const a = text.split('\n'), b = e.disk().split('\n')
        const diff = a.length === b.length ? a.filter((l, i) => l !== b[i]).length : -1
        if (diff !== 1) fail(`one letter changed ${diff} lines`)
      }
      if (e.problems.length) fail(e.problems[0].slice(0, 300))
    } catch (err) { fail(String(err.message).slice(0, 300)) } finally { await e?.close() }
  }
}))
console.log(`${total - bad} of ${total} real files passed (from ${all.length} found); slowest open ${slow} ms`)
await shut(bad ? 1 : 0)
