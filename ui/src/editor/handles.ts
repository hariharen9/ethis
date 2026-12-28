import { EditorView, layer, RectangleMarker, ViewPlugin, type PluginValue, type ViewUpdate } from '@codemirror/view'
import { Facet, StateEffect, StateField, type Text } from '@codemirror/state'
import { lineHunks } from '../core/merge'
import { icon } from '../components/icons'
import { blockAt, deleteBlock, duplicateBlock, insertBlock, moveBlock, siblings, topBlocks, turnInto, turnKindAt, type Block, type TurnKind } from './blocks'
import { editorHost, type MenuItem } from './host'
import { lineStart } from './lines'
import { openSlash } from './slash'

const TURN: [TurnKind, string, string][] = [
  ['text', 'Text', 'text'], ['h1', 'Heading 1', 'h1'], ['h2', 'Heading 2', 'h2'], ['h3', 'Heading 3', 'h3'],
  ['bullet', 'Bulleted list', 'bullet'], ['number', 'Numbered list', 'number'], ['todo', 'To-do list', 'todo'],
  ['quote', 'Quote', 'quote'], ['callout', 'Callout', 'callout'], ['code', 'Code', 'code'],
]

export function turnItems(view: EditorView): MenuItem[] {
  const now = turnKindAt(view.state)
  return TURN.map(([k, label, icon]) => ({
    label, icon, active: k === now,
    run: () => {
      const spec = turnInto(view.state, k)
      if (spec) view.dispatch(spec)
      view.focus()
    },
  }))
}

/** The + and grip beside the block under the pointer. */
class Handles implements PluginValue {
  readonly box = document.createElement('div')
  private readonly drop = document.createElement('div')
  private readonly shade = document.createElement('div')
  private block: Block | null = null
  private held = false
  /** True just after a drag, so letting go does not also open the menu. */
  private dragged = false

  constructor(readonly view: EditorView) {
    this.box.className = 'handles'
    this.box.append(
      this.button('Add a block below', 'plus', () => this.add()),
      this.button('Drag to move, click for options', 'grip', () => this.menu()),
    )
    this.box.lastElementChild!.classList.add('handle-grip')
    ;(this.box.lastElementChild as HTMLElement).onpointerdown = (e) => this.press(e)
    this.drop.className = 'drop-line'
    this.shade.className = 'drag-shade'
    view.scrollDOM.append(this.box, this.drop, this.shade)
    view.scrollDOM.addEventListener('mousemove', this.move)
    view.scrollDOM.addEventListener('mouseleave', this.leave)
  }

  private button(label: string, glyph: string, run: () => void) {
    const b = document.createElement('button')
    b.type = 'button'
    b.tabIndex = -1
    b.title = label
    b.setAttribute('aria-label', label)
    b.innerHTML = icon(glyph)
    b.onmousedown = (e) => e.preventDefault()
    b.onclick = run
    return b
  }

  private toLocal(y: number) { return y - this.view.scrollDOM.getBoundingClientRect().top + this.view.scrollDOM.scrollTop }

  private move = (e: MouseEvent) => {
    if (this.held || this.view.state.readOnly || this.box.contains(e.target as Node)) return
    const { view } = this
    const y = e.clientY - view.documentTop
    if (y < 0 || y > view.contentHeight) return this.hide()
    const pos = view.lineBlockAtHeight(y).from
    let block: Block | null = null
    try { block = blockAt(view.state, pos) } catch { /* the page is mid-update */ }
    if (!block || block.kind === 'frontmatter') return
    if (this.block?.from === block.from && this.block.to === block.to && this.box.classList.contains('is-on')) return
    this.block = block
    this.place()
  }

  private place() {
    const { view, block } = this
    if (!block) return
    const line = view.state.doc.lineAt(block.from)
    const at = view.lineBlockAt(line.from)
    const start = lineStart(view.state, line)
    const coords = ['table', 'html', 'math', 'toggle', 'divider'].includes(block.kind) ? null : view.coordsAtPos(start.pos, 1)
    const content = view.contentDOM.getBoundingClientRect()
    const pad = parseFloat(getComputedStyle(view.contentDOM).paddingLeft)
    const outer = view.scrollDOM.getBoundingClientRect()
    const depth = start.parts.filter((p) => p.type === 'list').length
    const li = view.domAtPos(line.from).node
    const el = (li instanceof HTMLElement ? li : li.parentElement)?.closest<HTMLElement>('.cm-line')
    const nest = block.kind === 'item' && el ? Math.max(0, parseFloat(getComputedStyle(el).getPropertyValue('--d')) - 1) * 26 : 0
    const x = content.left - outer.left + pad + (depth ? nest : 0)
    const mid = coords ? (coords.top + coords.bottom) / 2 : view.documentTop + at.top + 18
    this.box.style.transform = `translate(${x}px, ${this.toLocal(mid)}px)`
    this.box.classList.add('is-on')
  }

  private leave = () => { if (!this.held) this.hide() }
  private hide() { this.box.classList.remove('is-on'); this.block = null }

  private add() {
    if (!this.block) return
    const { view } = this
    const block = topBlocks(view.state).find((b) => b.from <= this.block!.from && this.block!.to <= b.to) ?? this.block
    view.dispatch({ selection: { anchor: block.to } })
    view.dispatch(insertBlock(view.state, '/‸'))
    view.dispatch({ effects: openSlash.of(view.state.selection.main.head - 1) })
    view.focus()
  }

  private menu() {
    const { view, block } = this
    if (!block || this.dragged) return
    const start = lineStart(view.state, view.state.doc.lineAt(block.from)).pos
    const turns = ['heading', 'paragraph', 'quote', 'item', 'code'].includes(block.kind)
    const run = (f: () => any) => () => { const s = f(); if (s) view.dispatch(s); view.focus() }
    view.dispatch({ selection: { anchor: block.kind === 'code' ? view.state.doc.lineAt(block.from).to + 1 : start } })
    const items: MenuItem[] = [
      { label: 'Duplicate', icon: 'copy', run: run(() => duplicateBlock(view.state, block)) },
      { label: 'Copy as Markdown', icon: 'file', run: () => {
        void navigator.clipboard.writeText(view.state.sliceDoc(block.from, block.to)).then(() => view.state.facet(editorHost).toast('Copied'))
      } },
      { label: 'Delete', icon: 'trash', danger: true, run: run(() => deleteBlock(view.state, block)) },
      ...(turns ? turnItems(view).map((t, i) => ({ ...t, section: i === 0 })) : []),
    ]
    this.held = true
    view.state.facet(editorHost).menu(this.box.getBoundingClientRect(), items, () => { this.held = false; this.hide() })
  }

  private press(e: PointerEvent) {
    if (e.button !== 0 || !this.block) return
    const { view } = this
    const block = this.block
    const sibs = siblings(view.state, block)
    const from = e.clientY
    let gap = -1, dragging = false, y = from, frame = 0
    const grip = e.currentTarget as HTMLElement
    grip.setPointerCapture(e.pointerId)
    const edges = () => {
      const tops = sibs.map((s) => view.lineBlockAt(s.from).top)
      const last = sibs[sibs.length - 1]
      return [...tops, view.lineBlockAt(last.to).bottom]
    }
    const step = () => {
      const r = view.scrollDOM.getBoundingClientRect()
      if (y < r.top + 50) view.scrollDOM.scrollTop -= 9
      else if (y > r.bottom - 50) view.scrollDOM.scrollTop += 9
      const at = y - view.documentTop
      const list = edges()
      gap = list.reduce((best, top, i) => (Math.abs(top - at) < Math.abs(list[best] - at) ? i : best), 0)
      const content = view.contentDOM.getBoundingClientRect()
      const pad = parseFloat(getComputedStyle(view.contentDOM).paddingLeft)
      const left = content.left - r.left + pad
      this.drop.style.cssText = `left:${left}px;width:${content.width - pad * 2}px;top:${this.toLocal(view.documentTop + list[gap]) - 1}px`
      frame = requestAnimationFrame(step)
    }
    const move = (ev: PointerEvent) => {
      y = ev.clientY
      if (dragging || Math.abs(y - from) < 5) return
      dragging = this.held = true
      const a = view.lineBlockAt(block.from).top, b = view.lineBlockAt(block.to).bottom
      const content = view.contentDOM.getBoundingClientRect(), r = view.scrollDOM.getBoundingClientRect()
      const pad = parseFloat(getComputedStyle(view.contentDOM).paddingLeft)
      this.shade.style.cssText = `left:${content.left - r.left + pad - 8}px;width:${content.width - pad * 2 + 16}px;top:${this.toLocal(view.documentTop + a)}px;height:${b - a}px`
      this.shade.classList.add('is-on')
      this.drop.classList.add('is-on')
      document.documentElement.classList.add('is-dragging')
      step()
    }
    const end = (ev: Event) => {
      grip.removeEventListener('pointermove', move)
      grip.removeEventListener('pointerup', end)
      grip.removeEventListener('pointercancel', end)
      cancelAnimationFrame(frame)
      this.shade.classList.remove('is-on')
      this.drop.classList.remove('is-on')
      document.documentElement.classList.remove('is-dragging')
      if (!dragging) return
      this.dragged = true
      setTimeout(() => { this.held = this.dragged = false }, 50)
      if (ev.type === 'pointerup' && gap >= 0) {
        const spec = moveBlock(view.state, block, gap)
        if (spec) view.dispatch(spec)
      }
      this.hide()
      view.focus()
    }
    grip.addEventListener('pointermove', move)
    grip.addEventListener('pointerup', end)
    grip.addEventListener('pointercancel', end)
  }

  update(u: ViewUpdate) { if (u.docChanged && !this.held) this.hide() }
  destroy() {
    this.view.scrollDOM.removeEventListener('mousemove', this.move)
    this.view.scrollDOM.removeEventListener('mouseleave', this.leave)
    this.box.remove()
    this.drop.remove()
    this.shade.remove()
  }
}
export const blockHandles = ViewPlugin.define((v) => new Handles(v))

/* ---------- change bars in the margin ---------- */

/** The text as last opened, which edits are compared with. */
export const setOriginal = StateEffect.define<string>()
export interface Changes { original: string; lines: { from: number; to: number; removed: boolean }[]; count: number }
export const originalText = Facet.define<string, string>({ combine: (v) => v[0] ?? '' })

const compare = (original: string, doc: Text): Changes => {
  const now = doc.toString()
  if (now === original) return { original, lines: [], count: 0 }
  const lines = lineHunks(original, now).map((h) => h.bTo > h.bFrom
    ? { from: doc.line(h.bFrom + 1).from, to: doc.line(h.bTo).to, removed: false }
    : { from: doc.line(Math.min(doc.lines, h.bFrom + 1)).from, to: doc.line(Math.min(doc.lines, h.bFrom + 1)).from, removed: true })
  return { original, lines, count: lines.length }
}
export const changes = StateField.define<Changes>({
  create: (s) => compare(s.facet(originalText), s.doc),
  update(v, tr) {
    let { original } = v
    for (const e of tr.effects) if (e.is(setOriginal)) original = e.value
    return tr.docChanged || original !== v.original ? compare(original, tr.state.doc) : v
  },
})

export const changeBars = layer({
  above: false,
  class: 'md-bars',
  update: (u) => u.docChanged || u.geometryChanged || u.viewportChanged || u.startState.field(changes) !== u.state.field(changes),
  markers(view) {
    const { from, to } = view.viewport
    const content = view.contentDOM.getBoundingClientRect(), scroll = view.scrollDOM.getBoundingClientRect()
    const pad = parseFloat(getComputedStyle(view.contentDOM).paddingLeft)
    const x = content.left - scroll.left + view.scrollDOM.scrollLeft + pad - 18
    const shift = view.documentTop - scroll.top + view.scrollDOM.scrollTop
    return view.state.field(changes).lines.filter((l) => l.to >= from && l.from <= to).map((l) => {
      const a = view.lineBlockAt(Math.max(l.from, from)), b = view.lineBlockAt(Math.min(l.to, to))
      return l.removed
        ? new RectangleMarker('md-bar md-bar-removed', x, shift + a.top - 1, 9, 2)
        : new RectangleMarker('md-bar', x, shift + a.top + 3, 3, Math.max(4, b.bottom - a.top - 6))
    })
  },
})
