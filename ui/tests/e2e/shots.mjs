import { readFileSync } from 'node:fs'
import { open, shut, launch } from './harness.mjs'
import { createServer } from 'node:http'
const out = process.argv[2]
const text = readFileSync(new URL('../../../testdata/tour.md', import.meta.url), 'utf8')
const shot = (e, n) => e.page.waitForTimeout(350).then(() => e.page.screenshot({ path: `${out}/${n}.png` }))
await Promise.all([
  (async () => { const e = await open(text, { dark: true, size: { width: 1120, height: 2000 } }); await e.page.waitForTimeout(1200); await shot(e, 'dark'); await e.close() })(),
  (async () => { const e = await open(text, { size: { width: 390, height: 800 } }); await shot(e, 'narrow'); await e.close() })(),
  (async () => {
    const e = await open(text, { size: { width: 1120, height: 760 } })
    await e.at('many READMEs.'); await e.keys('Enter'); await e.type('/'); await shot(e, 'slash')
    await e.keys('Escape', 'Backspace', 'Backspace'); await e.at('small service'); await e.keys('Control+Shift+ArrowLeft', 'Control+Shift+ArrowLeft'); await shot(e, 'format')
    await e.type('tiny tool'); await e.at('Run it'); await e.type(' now'); await e.page.click('.count'); await shot(e, 'review')
    await e.close()
  })(),
  (async () => { const e = await open('', { size: { width: 1120, height: 500 } }); await shot(e, 'empty'); await e.close() })(),
])
await shut()
