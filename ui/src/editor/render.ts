import DOMPurify from 'dompurify'
import type { SyntaxNode } from '@lezer/common'
import { commonmarkLanguage } from '@codemirror/lang-markdown'
import { GFM, type MarkdownConfig, type MarkdownParser } from '@lezer/markdown'
import { markedNode } from './inline'
import { Maths } from './language'

/** Table cells hold inline text only, so "# x" or "- x" in a cell is just text. */
export const inlineOnly = [GFM, Maths, {
  remove: ['IndentedCode', 'FencedCode', 'Blockquote', 'HorizontalRule', 'BulletList', 'OrderedList', 'ATXHeading', 'HTMLBlock', 'SetextHeading', 'LinkReference', 'Table', 'TaskList', 'BlockMath'],
}]
const parser = (commonmarkLanguage.parser as MarkdownParser).configure(inlineOnly as MarkdownConfig)

export const CLASS: Record<string, string> = {
  StrongEmphasis: 'md-strong', Emphasis: 'md-em', Strikethrough: 'md-strike', InlineCode: 'md-icode', Link: 'md-link', Autolink: 'md-link',
}

const decoder = typeof document === 'undefined' ? null : document.createElement('textarea')
export function decodeEntity(s: string): string {
  if (!decoder) return s
  decoder.innerHTML = s
  return decoder.value
}

/** Tags whose effect is simple enough to show without their source. */
export const INLINE_TAGS = ['b', 'strong', 'i', 'em', 'u', 's', 'del', 'ins', 'kbd', 'sub', 'sup', 'mark', 'code', 'small']

let katex: Promise<typeof import('katex').default> | null = null
const loadKatex = () => (katex ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(([m]) => m.default))
export function drawMath(el: HTMLElement, tex: string, display: boolean, done?: () => void) {
  el.textContent = tex
  void loadKatex().then((k) => {
    try {
      k.render(tex, el, { displayMode: display, throwOnError: true, trust: false })
      el.classList.remove('is-bad')
    } catch (e) {
      el.textContent = tex
      el.classList.add('is-bad')
      el.title = (e as Error).message.replace(/^KaTeX parse error: /, '')
    }
    done?.()
  })
}

export function drawImage(src: string, alt: string, resolve: (s: string) => string, done?: () => void): HTMLElement {
  const wrap = document.createElement('span')
  wrap.className = 'md-img'
  const img = document.createElement('img')
  img.alt = alt
  img.draggable = false
  img.referrerPolicy = 'no-referrer'
  img.onload = () => done?.()
  img.onerror = () => {
    wrap.classList.add('is-missing')
    wrap.textContent = alt ? `Can’t load “${alt}”` : `Can’t load ${src || 'image'}`
    wrap.title = src
    done?.()
  }
  img.src = resolve(src)
  wrap.append(img)
  return wrap
}

export const imageParts = (text: string) => {
  const m = /^!\[([^]*)\]\(\s*(<[^>]*>|[^\s)]*(?:\([^)]*\)[^\s)]*)*)/.exec(text)
  return m ? { alt: m[1].replace(/\\(.)/g, '$1'), src: m[2].replace(/^<|>$/g, '') } : null
}

/** Draw inline Markdown as DOM, matching how the live editor shows it. */
export function renderInline(text: string, resolve: (s: string) => string): DocumentFragment {
  const out = document.createDocumentFragment()
  const el = (tag: string, cls?: string) => {
    const e = document.createElement(tag)
    if (cls) e.className = cls
    return e
  }
  const fill = (into: Node, node: SyntaxNode, from: number, to: number) => {
    let p = from
    const stack: { tag: string; into: Node }[] = []
    let at = into
    const put = (n: Node | string) => at.appendChild(typeof n === 'string' ? document.createTextNode(n) : n)
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (c.to <= from || c.from >= to) continue
      if (c.from > p) put(text.slice(p, c.from))
      p = c.to
      const raw = text.slice(c.from, c.to)
      const m = markedNode(c)
      if (m) {
        const e = el('span', CLASS[c.name])
        fill(e, c, m.openTo, m.closeFrom)
        put(e)
      } else if (c.name === 'Escape') put(raw.slice(1))
      else if (c.name === 'Entity') put(decodeEntity(raw))
      else if (c.name === 'URL') { const e = el('span', 'md-link'); e.textContent = raw; put(e) }
      else if (c.name === 'InlineMath') {
        const n = c.firstChild!.to - c.from
        const e = el('span', 'md-math')
        drawMath(e, raw.slice(n, -n), n === 2)
        put(e)
      } else if (c.name === 'Image') {
        const info = imageParts(raw)
        put(info ? drawImage(info.src, info.alt, resolve) : raw)
      } else if (c.name === 'HTMLTag') {
        const t = /^<(\/?)([a-z]+)/i.exec(raw)
        const tag = t?.[2].toLowerCase() ?? ''
        if (tag === 'br') put(el('br'))
        else if (t && !t[1] && INLINE_TAGS.includes(tag)) { const e = el(tag); put(e); stack.push({ tag, into: at }); at = e }
        else if (t?.[1] && stack.at(-1)?.tag === tag) at = stack.pop()!.into
        else { const e = el('span', 'md-tag'); e.textContent = raw; put(e) }
      } else put(raw)
    }
    if (p < to) put(text.slice(p, to))
  }
  const top = parser.parse(text).topNode
  const para = top.firstChild
  if (para) fill(out, para, 0, text.length)
  else out.append(text)
  return out
}

/** Safe HTML for README-style markup: scripts, handlers, forms and page-wide styles removed. */
export function cleanHtml(html: string, resolve: (s: string) => string): HTMLElement {
  const box = document.createElement('div')
  const safe = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true as const,
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'link', 'meta', 'base'],
    FORBID_ATTR: ['style', 'id', 'class', 'srcset'],
  })
  if (safe) box.append(safe)
  for (const img of box.querySelectorAll('img')) {
    img.referrerPolicy = 'no-referrer'
    const src = img.getAttribute('src')
    if (src) img.src = resolve(src)
  }
  for (const s of box.querySelectorAll('source')) s.remove()
  for (const a of box.querySelectorAll('a')) { a.target = '_blank'; a.rel = 'noreferrer noopener' }
  return box
}

let mermaid: Promise<typeof import('mermaid').default> | null = null
let mermaidId = 0
export async function drawMermaid(el: HTMLElement, code: string, done?: () => void) {
  const m = await (mermaid ??= import('mermaid').then((x) => x.default))
  const css = getComputedStyle(document.documentElement)
  const v = (n: string) => css.getPropertyValue(n).trim()
  m.initialize({
    startOnLoad: false, securityLevel: 'strict', theme: 'base', suppressErrorRendering: true,
    fontFamily: 'Schibsted Grotesk Variable, sans-serif',
    themeVariables: {
      background: v('--page'), primaryColor: v('--wash'), primaryBorderColor: v('--pencil'), primaryTextColor: v('--ink'),
      lineColor: v('--ink-soft'), secondaryColor: v('--panel'), tertiaryColor: v('--panel'), textColor: v('--ink'), fontSize: '15px',
      noteBkgColor: v('--panel'), noteTextColor: v('--ink'), noteBorderColor: v('--rule'),
    },
  } as any)
  try {
    const { svg } = await m.render(`mermaid-${++mermaidId}`, code)
    el.innerHTML = svg
    el.classList.remove('is-bad')
  } catch (e) {
    el.classList.add('is-bad')
    el.textContent = `This diagram has a mistake: ${(e as Error).message.split('\n').slice(0, 2).join(' ')}`
  }
  done?.()
}
