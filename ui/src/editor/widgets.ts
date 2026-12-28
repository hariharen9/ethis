import { EditorSelection, StateEffect } from '@codemirror/state'
import { EditorView, WidgetType } from '@codemirror/view'
import { icon } from '../components/icons'
import { editorHost, type MenuItem } from './host'
import { exact } from './inline'
import { cleanHtml, drawImage, drawMath, drawMermaid } from './render'

export const toggleFold = StateEffect.define<number>()

const make = (tag: string, cls: string, text?: string) => {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}
const button = (cls: string, label: string, run: (e: MouseEvent) => void) => {
  const b = make('button', cls) as HTMLButtonElement
  b.type = 'button'
  b.title = label
  b.setAttribute('aria-label', label)
  b.tabIndex = -1
  b.onmousedown = (e) => e.preventDefault()
  b.onclick = run
  return b
}
const measure = (view: EditorView) => () => view.requestMeasure()

abstract class Simple<T> extends WidgetType {
  constructor(readonly v: T) { super() }
  eq(o: Simple<T>) { return o.constructor === this.constructor && JSON.stringify(o.v) === JSON.stringify(this.v) }
}

export class SpaceWidget extends WidgetType {
  eq() { return true }
  toDOM() { return make('span', 'md-soft', ' ') }
}

export class TextWidget extends Simple<string> {
  toDOM() { return make('span', '', this.v) }
}

export class BreakWidget extends WidgetType {
  eq() { return true }
  toDOM() { return document.createElement('br') }
}

export class MarkerWidget extends Simple<{ text: string; depth: number; checked: boolean | null }> {
  toDOM(view: EditorView) {
    const { text, depth, checked } = this.v
    if (checked === null) {
      const ordered = /\d/.test(text)
      const e = make('span', ordered ? 'md-num' : 'md-bullet', ordered ? text : '')
      if (!ordered) e.dataset.depth = String((depth - 1) % 3)
      return e
    }
    const wrap = make('span', 'md-check')
    const box = make('input', '') as HTMLInputElement
    box.type = 'checkbox'
    box.checked = checked
    box.tabIndex = -1
    box.setAttribute('aria-label', checked ? 'Mark as not done' : 'Mark as done')
    box.onmousedown = (e) => e.preventDefault()
    box.onclick = (e) => {
      e.preventDefault()
      const at = view.posAtDOM(wrap)
      const line = view.state.doc.lineAt(at)
      const m = /\[[ xX]\]/.exec(line.text)
      if (!m || view.state.readOnly) return
      const p = line.from + m.index + 1
      view.dispatch({ changes: { from: p, to: p + 1, insert: checked ? ' ' : 'x' }, annotations: exact.of(true), userEvent: 'input.check' })
    }
    wrap.append(box)
    return wrap
  }
  ignoreEvent() { return this.v.checked !== null }
}

export class RuleWidget extends WidgetType {
  eq() { return true }
  toDOM() { return make('span', 'md-rule') }
  ignoreEvent() { return false }
}

export const CALLOUTS: Record<string, { label: string; icon: string }> = {
  NOTE: { label: 'Note', icon: 'info' }, TIP: { label: 'Tip', icon: 'bulb' }, IMPORTANT: { label: 'Important', icon: 'message' },
  WARNING: { label: 'Warning', icon: 'warning' }, CAUTION: { label: 'Caution', icon: 'stop' },
}
export class CalloutWidget extends Simple<string> {
  toDOM(view: EditorView) {
    const c = CALLOUTS[this.v]
    const b = button('md-callout-label', 'Change callout type', () => {
      const line = view.state.doc.lineAt(view.posAtDOM(b))
      const at = line.from + line.text.indexOf('[!') + 2
      view.state.facet(editorHost).menu(b.getBoundingClientRect(), Object.entries(CALLOUTS).map(([k, o]): MenuItem => ({
        label: o.label, icon: o.icon, active: k === this.v,
        run: () => view.dispatch({ changes: { from: at, to: at + this.v.length, insert: k }, annotations: exact.of(true), userEvent: 'format' }),
      })))
    })
    b.innerHTML = icon(c.icon)
    b.append(c.label)
    return b
  }
  ignoreEvent() { return true }
}

const LANGS = ['', 'bash', 'css', 'diff', 'go', 'html', 'java', 'javascript', 'json', 'jsx', 'markdown', 'mermaid', 'powershell', 'python', 'rust', 'sql', 'svelte', 'toml', 'tsx', 'typescript', 'yaml']
export class CodeHeadWidget extends Simple<string> {
  toDOM(view: EditorView) {
    const bar = make('span', 'md-code-bar')
    const lang = button('md-code-lang', 'Change language', () => {
      const line = view.state.doc.lineAt(view.posAtDOM(bar))
      const m = /(`{3,}|~{3,})[ \t]*([^\s`]*)/.exec(line.text)!
      const from = line.from + m.index + m[1].length
      view.state.facet(editorHost).menu(lang.getBoundingClientRect(), LANGS.map((l) => ({
        label: l || 'Plain text', active: l === this.v,
        run: () => view.dispatch({ changes: { from, to: line.from + m.index + m[0].length, insert: l }, annotations: exact.of(true), userEvent: 'format' }),
      })))
    })
    lang.textContent = this.v || 'Plain text'
    const copy = button('md-code-copy', 'Copy code', () => {
      const first = view.state.doc.lineAt(view.posAtDOM(bar))
      const out: string[] = []
      for (let n = first.number + 1; n <= view.state.doc.lines; n++) {
        const l = view.state.doc.line(n).text
        if (/^[ \t>]*(`{3,}|~{3,})\s*$/.test(l)) break
        out.push(l)
      }
      void navigator.clipboard.writeText(out.join('\n')).then(() => {
        copy.innerHTML = icon('check')
        setTimeout(() => (copy.innerHTML = icon('copy')), 1200)
      })
    })
    copy.innerHTML = icon('copy')
    bar.append(lang, copy)
    return bar
  }
  ignoreEvent() { return true }
}

export class ImageWidget extends Simple<{ src: string; alt: string }> {
  toDOM(view: EditorView) {
    const host = view.state.facet(editorHost)
    const e = drawImage(this.v.src, this.v.alt, host.resolve, measure(view))
    e.onmousedown = (ev) => {
      if (ev.button !== 0 || view.state.readOnly) return
      ev.preventDefault()
      const pos = view.posAtDOM(e)
      view.dispatch({ selection: { anchor: pos } })
      host.image(e.getBoundingClientRect(), pos)
    }
    return e
  }
  ignoreEvent() { return true }
}

export class MathWidget extends Simple<{ tex: string; display: boolean }> {
  toDOM(view: EditorView) {
    const e = make('span', 'md-math')
    drawMath(e, this.v.tex, this.v.display, measure(view))
    e.onmousedown = (ev) => {
      ev.preventDefault()
      view.dispatch({ selection: EditorSelection.cursor(view.posAtDOM(e) + (this.v.display ? 2 : 1)) })
      view.focus()
    }
    return e
  }
  ignoreEvent() { return true }
}

interface Preview { kind: 'math' | 'mermaid' | 'html'; code: string; depth: number; open: boolean; offset: number }
/** A drawn block. Clicking it opens the source, with the drawing kept underneath. */
export class PreviewWidget extends Simple<Preview> {
  toDOM(view: EditorView) {
    const { kind, depth, open, offset } = this.v
    const e = make('div', `md-preview md-preview-${kind}${open ? ' is-open' : ''}`)
    e.style.setProperty('--d', String(depth))
    this.draw(e, view)
    e.onmousedown = (ev) => {
      if (ev.button !== 0 || view.state.readOnly) return
      ev.preventDefault()
      const link = (ev.target as HTMLElement).closest('a')
      if (link && (ev.ctrlKey || ev.metaKey)) return void window.open(link.href, '_blank', 'noopener')
      if (open) return
      view.dispatch({ selection: { anchor: view.posAtDOM(e) + offset } })
      view.focus()
    }
    e.onclick = (ev) => ev.preventDefault()
    return e
  }
  draw(e: HTMLElement, view: EditorView) {
    const { kind, code } = this.v
    const done = measure(view)
    let body = e.querySelector<HTMLElement>('.md-preview-body')
    if (!body) e.append((body = make('div', 'md-preview-body')))
    if (kind === 'math') drawMath(body, code, true, done)
    else if (kind === 'mermaid') void drawMermaid(body, code, done)
    else {
      const html = cleanHtml(code, view.state.facet(editorHost).resolve)
      for (const img of html.querySelectorAll('img')) img.onload = img.onerror = done
      const empty = !html.textContent!.trim() && !html.querySelector('img, svg, hr, video, picture')
      e.classList.toggle('is-code', empty)
      if (empty) body.textContent = code.trim().replace(/^<!--\s*|\s*-->$/g, '')
      else body.replaceChildren(...html.childNodes)
    }
  }
  updateDOM(e: HTMLElement, view: EditorView, from: WidgetType) {
    const old = (from as PreviewWidget).v
    if (old.kind !== this.v.kind || old.open !== this.v.open || !this.v.open || old.depth !== this.v.depth) return false
    this.draw(e, view)
    return true
  }
  ignoreEvent() { return true }
}

export class ToggleWidget extends Simple<{ summary: string; folded: boolean; depth: number }> {
  toDOM(view: EditorView) {
    const e = make('div', 'md-toggle')
    e.style.setProperty('--d', String(this.v.depth))
    const arrow = button('md-toggle-arrow', this.v.folded ? 'Open toggle' : 'Close toggle', () =>
      view.dispatch({ effects: toggleFold.of(view.posAtDOM(e)) }))
    arrow.innerHTML = icon('chevron')
    arrow.classList.toggle('is-open', !this.v.folded)
    const input = make('input', 'md-toggle-title') as HTMLInputElement
    input.value = this.v.summary
    input.placeholder = 'Toggle title'
    input.setAttribute('aria-label', 'Toggle title')
    input.readOnly = view.state.readOnly
    input.oninput = () => {
      const from = view.posAtDOM(e)
      const m = /(<summary>\s*)([^]*?)(\s*<\/summary>)/i.exec(view.state.sliceDoc(from, from + 5000))
      if (!m) return
      const at = from + m.index + m[1].length
      const insert = input.value.replace(/&(?!\w+;)/g, '&amp;').replace(/<(?!\/?(?:b|i|em|strong|code)>)/g, '&lt;')
      view.dispatch({ changes: { from: at, to: at + m[2].length, insert }, annotations: exact.of(true), userEvent: 'input.type' })
    }
    input.onkeydown = (ev) => {
      if (ev.key === 'Enter' || ev.key === 'ArrowDown') {
        ev.preventDefault()
        const from = view.posAtDOM(e)
        const end = view.state.doc.lineAt(from + /[^]*?<\/summary>/i.exec(view.state.sliceDoc(from, from + 5000))![0].length)
        const next = Math.min(view.state.doc.lines, end.number + 2)
        view.dispatch({ selection: { anchor: view.state.doc.line(next).from }, scrollIntoView: true })
        view.focus()
      }
    }
    e.append(arrow, input)
    return e
  }
  updateDOM(e: HTMLElement, _view: EditorView) {
    const input = e.querySelector('input')!
    if (document.activeElement !== input) input.value = this.v.summary
    const arrow = e.querySelector('.md-toggle-arrow')!
    arrow.classList.toggle('is-open', !this.v.folded)
    arrow.setAttribute('aria-label', this.v.folded ? 'Open toggle' : 'Close toggle')
    return true
  }
  ignoreEvent() { return true }
}
