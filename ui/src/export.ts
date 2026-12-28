import DOMPurify from 'dompurify'
import MarkdownIt from 'markdown-it'
import { drawMermaid } from './editor/render'
import { CALLOUTS } from './editor/widgets'

const md = new MarkdownIt({ html: true, linkify: true })
const slug = (s: string) => s.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')

/** Markdown as clean HTML, for exporting and for pasting into Word or email. */
export function toHtml(text: string): string {
  const body = text.replace(/^---\n[^]*?\n---(\n|$)/, '')
  const tokens = md.parse(body, {})
  tokens.forEach((t, i) => {
    if (t.type === 'heading_open') t.attrSet('id', slug(tokens[i + 1].content))
    if (t.type === 'inline' && tokens[i - 2]?.type === 'list_item_open') {
      const m = /^\[([ xX])\]\s+/.exec(t.content)
      const first = t.children?.[0]
      if (m && first) {
        first.content = first.content.replace(/^\[[ xX]\]\s+/, '')
        const box = new (first.constructor as any)('html_inline', '', 0)
        box.content = `<input type="checkbox" disabled${m[1] === ' ' ? '' : ' checked'}> `
        t.children!.unshift(box)
        tokens[i - 2].attrJoin('class', 'task')
      }
    }
    if (t.type === 'inline' && tokens[i - 2]?.type === 'blockquote_open') {
      const m = /^\[!(\w+)\]\s*(?:\n|$)/.exec(t.content)
      const c = m && CALLOUTS[m[1].toUpperCase()]
      if (c) {
        tokens[i - 2].attrJoin('class', `callout ${m[1].toLowerCase()}`)
        const cut = t.children!.findIndex((x) => x.type === 'softbreak')
        t.children = cut < 0 ? [] : t.children!.slice(cut + 1)
        const label = new (t.constructor as any)('html_inline', '', 0)
        label.content = `<strong>${c.label}</strong><br>`
        t.children.unshift(label)
      }
    }
  })
  return DOMPurify.sanitize(md.renderer.render(tokens, md.options, {}), { ADD_ATTR: ['target'], FORBID_TAGS: ['style', 'form', 'iframe'] })
}

const CSS = `body{font:17px/1.65 system-ui,sans-serif;color:#16212b;max-width:44rem;margin:3rem auto;padding:0 1.25rem}h1,h2,h3,h4{line-height:1.25;margin:1.8em 0 .5em}h1{font-size:2.1em}a{color:#12688c}pre,code{font-family:ui-monospace,Consolas,monospace;font-size:.88em}code{background:#eef4f7;padding:.15em .35em;border-radius:4px}pre{background:#eef4f7;padding:1rem;border-radius:8px;overflow:auto}pre code{background:none;padding:0}table{border-collapse:collapse}td,th{border:1px solid #d3dee5;padding:.45rem .75rem;text-align:left}blockquote{margin:1em 0;padding:.1em 1em;border-left:3px solid #9fd6ea;color:#4a5b68}.callout{background:#eef7fb;border-radius:6px;color:inherit}img,svg{max-width:100%}hr{border:0;border-top:1px solid #d3dee5;margin:2em 0}li.task{list-style:none;margin-left:-1.3em}@media print{body{margin:0;max-width:none}pre,table,img,blockquote{break-inside:avoid}}`

export async function toPage(text: string, title: string): Promise<string> {
  const box = document.createElement('div')
  box.innerHTML = toHtml(text)
  for (const code of box.querySelectorAll('pre > code.language-mermaid')) {
    const el = document.createElement('div')
    await drawMermaid(el, code.textContent ?? '')
    if (!el.classList.contains('is-bad')) code.parentElement!.replaceWith(el)
  }
  if (/\$/.test(box.textContent ?? '')) {
    const katex = (await import('katex')).default
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT)
    const nodes: Text[] = []
    while (walk.nextNode()) if (!(walk.currentNode.parentElement!.closest('pre,code'))) nodes.push(walk.currentNode as Text)
    for (const n of nodes) {
      const parts = n.data.split(/(\$\$[^$]+\$\$|\$(?!\s)[^$\n]*[^\s$]\$(?!\d))/)
      if (parts.length < 2) continue
      const span = document.createElement('span')
      parts.forEach((p, i) => {
        if (i % 2 === 0) return span.append(p)
        const block = p.startsWith('$$')
        const s = document.createElement('span')
        try { s.innerHTML = katex.renderToString(p.replace(/^\$+|\$+$/g, ''), { output: 'mathml', displayMode: block }) } catch { s.textContent = p }
        span.append(s)
      })
      n.replaceWith(...span.childNodes)
    }
  }
  const esc = title.replace(/[&<]/g, (c) => (c === '&' ? '&amp;' : '&lt;'))
  return `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc}</title>\n<style>${CSS}</style>\n</head>\n<body>\n${box.innerHTML}\n</body>\n</html>\n`
}

export async function copyRich(text: string) {
  await navigator.clipboard.write([new ClipboardItem({
    'text/plain': new Blob([text], { type: 'text/plain' }),
    'text/html': new Blob([toHtml(text)], { type: 'text/html' }),
  })])
}

export function download(name: string, text: string, type: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

export async function print(text: string, title: string) {
  const frame = document.createElement('iframe')
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0'
  frame.srcdoc = await toPage(text, title)
  frame.onload = () => {
    frame.contentWindow!.onafterprint = () => frame.remove()
    frame.contentWindow!.print()
  }
  document.body.append(frame)
}
