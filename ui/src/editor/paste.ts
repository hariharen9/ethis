import type { EditorState, TransactionSpec } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import TurndownService from 'turndown'
import { rawAt } from './commands'
import { editorHost } from './host'
import { exact, setLink } from './inline'
import { continuation, lineStart } from './lines'

/* ---------- HTML to Markdown ---------- */

const td = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-', codeBlockStyle: 'fenced', emDelimiter: '*', strongDelimiter: '**', hr: '---', br: '\\' })
// Escape only what would really change meaning; "snake_case" and "1.5" should stay readable.
td.escape = (s) => s
  .replace(/\\(?=[\\`*_{}[\]()#+\-.!|<>])/g, '\\\\')
  .replace(/`/g, '\\`')
  .replace(/(^|[^\w*\\])(\*{1,2})(?=\S)([^*\n]*\S)\2/g, (_, a, m, t) => `${a}${m.replace(/\*/g, '\\*')}${t}${m.replace(/\*/g, '\\*')}`)
  .replace(/(^|\W)_(?=\S)([^_\n]*\S)_(?!\w)/g, '$1\\_$2\\_')
  .replace(/\](?=[([])/g, '\\]')
  .replace(/^(\s*)(#{1,6}\s|>|[-+*]\s)/, '$1\\$2')
  .replace(/^(\s*\d+)([.)]\s)/, '$1\\$2')
  .replace(/<(?=[a-z/!])/gi, '\\<')

td.addRule('item', {
  filter: 'li',
  replacement(content, node) {
    const list = node.parentNode as HTMLElement
    const i = [...list.children].filter((c) => c.nodeName === 'LI').indexOf(node as HTMLElement)
    const mark = list.nodeName === 'OL' ? `${(parseInt(list.getAttribute('start') ?? '1') || 1) + i}. ` : '- '
    const pad = ' '.repeat(mark.length)
    const body = content.trim().replace(/\n{2,}(?=\s*(?:[-*+]|\d+\.)\s)/g, '\n').replace(/\n(?=[^\n])/g, '\n' + pad)
    return mark + body + (node.nextElementSibling ? '\n' : '')
  },
})
td.addRule('strike', { filter: ['del', 's'], replacement: (c) => (c.trim() ? `~~${c}~~` : c) })
td.addRule('box', { filter: (n) => n.nodeName === 'INPUT' && n.getAttribute('type') === 'checkbox', replacement: (_, n) => ((n as Element).hasAttribute('checked') ? '[x] ' : '[ ] ') })
td.addRule('pre', {
  filter: 'pre',
  replacement(_, node) {
    const code = (node as HTMLElement).querySelector('code') ?? (node as HTMLElement)
    const text = (code.textContent ?? '').replace(/\n$/, '')
    const lang = /(?:language|lang)-([\w+#-]+)/.exec(`${code.className} ${(node as HTMLElement).className}`)?.[1] ?? ''
    const fence = '`'.repeat(Math.max(3, ...(text.match(/`{3,}/g) ?? []).map((m) => m.length + 1)))
    return `\n\n${fence}${lang}\n${text}\n${fence}\n\n`
  },
})
td.addRule('table', {
  filter: 'table',
  replacement(_, node) {
    const rows = [...(node as HTMLElement).querySelectorAll('tr')].map((tr) =>
      [...tr.children].flatMap((c) => {
        const text = td.turndown(c.innerHTML || ' ').trim().replace(/\\?\n+/g, '<br>').replace(/\\?\|/g, '\\|')
        return [text, ...Array(Math.max(0, (parseInt(c.getAttribute('colspan') ?? '1') || 1) - 1)).fill('')]
      })).filter((r) => r.length)
    if (!rows.length) return ''
    const cols = Math.max(...rows.map((r) => r.length))
    if (cols === 1 && rows.length === 1) return `\n\n${rows[0][0].replace(/<br>/g, '\n\n')}\n\n`
    const line = (r: string[]) => `| ${Array.from({ length: cols }, (_, i) => r[i] ?? '').join(' | ')} |`
    return `\n\n${[line(rows[0]), `| ${Array(cols).fill('---').join(' | ')} |`, ...rows.slice(1).map(line)].join('\n')}\n\n`
  },
})
td.addRule('formula', {
  filter: (n) => (n as HTMLElement).dataset?.tex !== undefined,
  replacement: (_, n) => {
    const tex = (n as HTMLElement).dataset.tex!
    return (n as HTMLElement).dataset.block ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`
  },
})
td.addRule('image', {
  filter: 'img',
  replacement: (_, n) => {
    const src = (n as Element).getAttribute('src') ?? ''
    return /^https?:/i.test(src) ? `![${((n as Element).getAttribute('alt') ?? '').replace(/[[\]\n]/g, ' ')}](${src})` : ''
  },
})

function rename(el: Element, tag: string): HTMLElement {
  const next = el.ownerDocument.createElement(tag)
  next.append(...el.childNodes)
  el.replaceWith(next)
  return next
}
const unwrap = (el: Element) => el.replaceWith(...el.childNodes)

function wordLists(doc: Document) {
  let stack: HTMLElement[] = []
  let last: Element | null = null
  for (const p of [...doc.querySelectorAll<HTMLElement>('p')]) {
    const m = /mso-list:\s*l\d+\s+level(\d+)/i.exec(p.getAttribute('style') ?? '')
    if (!m) { stack = []; continue }
    if (last && p.previousElementSibling !== last) stack = []
    const level = +m[1]
    const mark = [...p.querySelectorAll('span')].find((s) => /mso-list:\s*ignore/i.test(s.getAttribute('style') ?? ''))
    const ordered = /^\s*(\d+|[a-z]{1,3})[.)]/i.test(mark?.textContent ?? '')
    mark?.remove()
    stack = stack.slice(0, level)
    while (stack.length < level) {
      const list = doc.createElement(ordered ? 'ol' : 'ul')
      const parent = stack.at(-1)
      if (parent) (parent.lastElementChild ?? parent.appendChild(doc.createElement('li'))).append(list)
      else p.before(list)
      stack.push(list)
    }
    const li = doc.createElement('li')
    li.append(...p.childNodes)
    stack[level - 1].append(li)
    last = stack[0]
    p.remove()
  }
}

export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const el of [...doc.querySelectorAll('style, script, meta, title, link, button, svg, noscript, template')]) el.remove()
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (el.nodeName.includes(':')) unwrap(el)
    else if (/^(b|strong)$/i.test(el.nodeName) && /font-weight:\s*(normal|400)/i.test(el.getAttribute('style') ?? '')) unwrap(el)
  }
  for (const k of [...doc.querySelectorAll<HTMLElement>('.katex')]) {
    const tex = k.querySelector('annotation')?.textContent
    if (!tex) continue
    const block = k.closest('.katex-display')
    const s = doc.createElement('span')
    s.dataset.tex = tex.trim()
    s.textContent = 'x'
    if (block) s.dataset.block = '1'
    ;(block ?? k).replaceWith(s)
  }
  for (const s of [...doc.querySelectorAll('span')]) {
    const css = s.getAttribute('style') ?? ''
    if (!s.textContent?.trim() || s.closest('pre, code')) continue
    const tags = [
      /font-weight:\s*(bold|[6-9]00)/i.test(css) && !s.closest('h1,h2,h3,h4,h5,h6,b,strong') && 'strong',
      /font-style:\s*italic/i.test(css) && 'em',
      /text-decoration[^;]*line-through/i.test(css) && 'del',
    ].filter(Boolean) as string[]
    for (const t of tags) {
      const w = doc.createElement(t)
      w.append(...s.childNodes)
      s.append(w)
    }
  }
  wordLists(doc)
  for (const l of [...doc.querySelectorAll('ul > ul, ul > ol, ol > ul, ol > ol')]) l.previousElementSibling?.nodeName === 'LI' && l.previousElementSibling.append(l)
  for (const p of [...doc.querySelectorAll('li > p')]) if (p === p.parentElement!.firstElementChild) unwrap(p)
  for (const b of [...doc.querySelectorAll(':is(h1,h2,h3,h4,h5,h6) :is(b,strong)')]) unwrap(b)
  for (const h of [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6')]) if (!h.textContent?.trim()) rename(h, 'p')
  return td.turndown(doc.body.innerHTML).replace(/\u00a0/g, ' ').replace(/[ \t]+$/gm, '').replace(/^(\s*- \[[ x]\]) +/gm, '$1 ').replace(/\n{3,}/g, '\n\n').trim()
}

/* ---------- putting it in the document ---------- */

const BLOCK = /^\s{0,3}(#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|>|`{3}|~{3}|\||\$\$|<\w|---\s*$)/
const ITEM = /^\s{0,3}([-*+]|\d{1,9}[.)])\s/

export function pasteSpec(state: EditorState, text: string): TransactionSpec {
  text = text.replace(/\r\n?/g, '\n')
  const { from, to, empty } = state.selection.main
  const done = { userEvent: 'input.paste', scrollIntoView: true }
  if (rawAt(state, from)) return { ...done, changes: { from, to, insert: text }, selection: { anchor: from + text.length }, annotations: exact.of(true) }
  if (!empty && /^https?:\/\/\S+$/.test(text.trim()) && !state.sliceDoc(from, to).includes('\n')) return setLink(state, text.trim())

  const multi = text.includes('\n')
  if (!multi && !BLOCK.test(text)) return { ...done, changes: { from, to, insert: text }, selection: { anchor: from + text.length } }

  text = text.replace(/^\n+|\s+$/g, '')
  const line = state.doc.lineAt(from), end = state.doc.lineAt(to)
  const start = lineStart(state, line)
  const list = start.parts.findLast((p) => p.type === 'list')
  let pad = continuation(state, line, start)
  let at = from
  let lead = ''
  const before = state.sliceDoc(Math.min(start.pos, from), from).trim()
  if (list && ITEM.test(text) && !before) {
    at = list.mark
    pad = pad.slice(0, list.mark - line.from)
  } else if (before && BLOCK.test(text)) lead = '\n' + pad.trimEnd() + '\n' + pad
  const rest = state.sliceDoc(to, end.to).trim()
  const blocky = BLOCK.test(text) || /\n\s*\n/.test(text)
  const tail = rest && blocky ? '\n' + pad.trimEnd() + '\n' + pad : ''
  const body = lead + text.split('\n').map((l, i) => (i === 0 ? l : l ? pad + l : pad.trimEnd())).join('\n')
  return { ...done, changes: { from: at, to, insert: body + tail }, selection: { anchor: at + body.length }, annotations: exact.of(true) }
}

const isCodeEditor = (d: DataTransfer) => d.types.includes('vscode-editor-data') || /<meta name="?generator"? content="?(?:vs ?code|jetbrains)/i.test(d.getData('text/html'))

export async function insertImages(view: EditorView, files: File[]) {
  const host = view.state.facet(editorHost)
  for (const file of files) {
    const path = await host.saveImage(file)
    if (!path) continue
    const name = file.name.replace(/\.\w+$/, '')
    const alt = /^(image|screenshot|clipboard)?\d*$/i.test(name) ? '' : name.replace(/[[\]]/g, '')
    view.dispatch(pasteSpec(view.state, `![${alt}](${/[\s()]/.test(path) ? `<${path}>` : path})`))
  }
}

export const pasteHandlers = EditorView.domEventHandlers({
  paste(e, view) {
    const d = e.clipboardData
    if (!d || view.state.readOnly) return false
    const html = d.getData('text/html')
    const plain = d.getData('text/plain')
    const images = [...d.files].filter((f) => f.type.startsWith('image/'))
    if (images.length && !plain) {
      void insertImages(view, images)
      return true
    }
    let text = plain
    if (html && !rawAt(view.state, view.state.selection.main.from) && !isCodeEditor(d)) {
      try { text = htmlToMarkdown(html) || plain } catch { text = plain }
    }
    if (!text) return false
    view.dispatch(pasteSpec(view.state, text))
    return true
  },
  drop(e, view) {
    const images = [...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith('image/'))
    if (!images.length || view.state.readOnly) return false
    e.preventDefault()
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? view.state.doc.length
    view.dispatch({ selection: { anchor: view.state.doc.lineAt(pos).to } })
    void insertImages(view, images)
    return true
  },
})
