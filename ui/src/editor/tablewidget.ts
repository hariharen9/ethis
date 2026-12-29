import { defaultKeymap, redo, undo } from '@codemirror/commands'
import { markdown, commonmarkLanguage } from '@codemirror/lang-markdown'
import { findNext, findPrevious, openSearchPanel } from '@codemirror/search'
import { EditorSelection, EditorState, Prec, type StateCommand } from '@codemirror/state'
import { drawSelection, EditorView, keymap, WidgetType, type Command } from '@codemirror/view'
import { cellValue, deleteColumn, deleteRow, editCell, encodeCell, insertColumn, insertRow, moveColumn, moveRow, parseTable, setAlign, type Align, type Change, type Table } from '../core/table'
import { icon } from '../components/icons'
import { deleteBack, deleteForward } from './commands'
import { editorHost, type MenuItem } from './host'
import { exact, pendingMarks, protectMarks, toggleMark, typeSpec } from './inline'
import { inlineOnly, renderInline } from './render'

interface Mark { from: number; to: number; cls: string }
const controllers = new WeakMap<HTMLElement, TableController>()
/** The cell editor that has focus, so the toolbar can act on it. */
export let activeCell: EditorView | null = null

export class TableWidget extends WidgetType {
  constructor(readonly text: string, readonly depth: number, readonly marks: Mark[]) { super() }
  eq(o: TableWidget) { return o.text === this.text && o.depth === this.depth && JSON.stringify(o.marks) === JSON.stringify(this.marks) }
  toDOM(view: EditorView) {
    const root = document.createElement('div')
    root.className = 'md-table'
    root.contentEditable = 'false'
    root.style.setProperty('--d', String(this.depth))
    controllers.set(root, new TableController(view, root, this.text, this.marks))
    return root
  }
  updateDOM(root: HTMLElement) {
    const c = controllers.get(root)
    if (!c) return false
    c.update(this.text, this.marks)
    return true
  }
  destroy(root: HTMLElement) { controllers.get(root)?.destroy() }
  get estimatedHeight() { return this.text.split('\n').length * 40 }
  ignoreEvent() { return true }
}

export function focusTable(view: EditorView, pos: number, where: 'first' | 'last'): boolean {
  for (const root of view.contentDOM.querySelectorAll<HTMLElement>('.md-table')) {
    const from = view.posAtDOM(root)
    const c = controllers.get(root)
    if (c && from <= pos && pos <= from + c.text.length) {
      if (where === 'first') c.edit(0, 0, 'start')
      else c.edit(c.table.rows.length - 1, 0, 'end')
      return true
    }
  }
  return false
}

class TableController {
  table!: Table
  cells: HTMLElement[][] = []
  active: { r: number; c: number; view: EditorView } | null = null
  private syncing = false

  constructor(readonly outer: EditorView, readonly root: HTMLElement, public text: string, private marks: Mark[]) {
    this.table = parseTable(text)!
    this.render()
  }

  get host() { return this.outer.state.facet(editorHost) }

  render() {
    this.stop()
    const { rows, cols, aligns } = this.table
    const table = document.createElement('table')
    const locked = this.outer.state.readOnly
    this.cells = rows.map((_, r) => {
      const tr = document.createElement('tr')
      const list: HTMLElement[] = []
      for (let c = 0; c < cols; c++) {
        const td = document.createElement(r === 0 ? 'th' : 'td')
        if (aligns[c]) td.style.textAlign = aligns[c]!
        const body = document.createElement('div')
        body.className = 'md-cell'
        td.append(body)
        this.fill(body, r, c)
        if (!locked) {
          td.onmousedown = (e) => {
            if (this.active?.r === r && this.active.c === c) return
            if ((e.target as HTMLElement).closest('.md-grip')) return
            e.preventDefault()
            this.edit(r, c, { x: e.clientX, y: e.clientY })
          }
          if (r === 0) td.append(this.grip('md-grip md-grip-col', 'Column options', (el) => this.columnMenu(el, c)))
          if (c === 0) td.append(this.grip('md-grip md-grip-row', r === 0 ? 'Table options' : 'Row options', (el) => this.rowMenu(el, r)))
        }
        tr.append(td)
        list.push(body)
      }
      table.append(tr)
      return list
    })
    const scroll = document.createElement('div')
    scroll.className = 'md-table-scroll'
    scroll.append(table)
    this.root.replaceChildren(scroll)
    if (!locked) {
      this.root.append(
        this.grip('md-table-add md-table-add-col', 'Add column', () => this.change(insertColumn(this.text, this.table, cols - 1), 0, cols), 'plus'),
        this.grip('md-table-add md-table-add-row', 'Add row', () => this.change(insertRow(this.text, this.table, rows.length - 1), rows.length, 0), 'plus'),
      )
    }
  }

  private grip(cls: string, label: string, run: (el: HTMLElement) => void, glyph = 'more') {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = cls
    b.tabIndex = -1
    b.title = label
    b.setAttribute('aria-label', label)
    b.innerHTML = icon(glyph)
    b.onmousedown = (e) => { e.preventDefault(); e.stopPropagation() }
    b.onclick = () => run(b)
    return b
  }

  private value(r: number, c: number) {
    const cell = this.table.rows[r]?.cells[c]
    return cell ? cellValue(this.text, cell) : ''
  }

  private fill(el: HTMLElement, r: number, c: number) {
    el.replaceChildren(renderInline(this.value(r, c), this.host.resolve))
    const cell = this.table.rows[r].cells[c]
    const td = el.parentElement!
    td.classList.remove('md-added', 'md-removed', 'cm-searchMatch', 'cm-searchMatch-selected')
    if (!cell) return
    const end = Math.max(cell.to, cell.from + 1)
    let selected = false
    for (const m of this.marks) {
      if (m.from < end && m.to > cell.from) {
        for (const cls of m.cls.split(/\s+/)) {
          if (cls) td.classList.add(cls)
          if (cls === 'cm-searchMatch-selected') selected = true
        }
      }
    }
    if (selected) td.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  update(text: string, marks: Mark[]) {
    const old = this.table, before = this.text
    const marksChanged = JSON.stringify(this.marks) !== JSON.stringify(marks)
    this.text = text
    this.marks = marks
    this.table = parseTable(text)!
    const same = old.rows.length === this.table.rows.length && old.cols === this.table.cols && old.aligns.join() === this.table.aligns.join()
    if (!same) return this.render()
    this.table.rows.forEach((row, r) => {
      for (let c = 0; c < this.table.cols; c++) {
        const was = old.rows[r].cells[c]
        const next = this.value(r, c)
        if (this.active?.r === r && this.active.c === c) {
          const inner = this.active.view
          if (encodeCell(inner.state.doc.toString()) !== encodeCell(next)) {
            this.syncing = true
            inner.dispatch({ changes: { from: 0, to: inner.state.doc.length, insert: next }, selection: { anchor: next.length } })
            this.syncing = false
          }
        } else if (marksChanged || (was ? cellValue(before, was) : '') !== next || row.cells[c] === undefined) this.fill(this.cells[r][c], r, c)
      }
    })
  }

  private get base() { return this.outer.posAtDOM(this.root) }

  /** Apply table edits to the document, then move to a cell. */
  private change(edits: Change[], r?: number, c?: number) {
    if (edits.length) {
      const base = this.base
      this.stop()
      this.outer.dispatch({
        changes: edits.map((e) => ({ from: e.from + base, to: e.to + base, insert: e.insert })),
        annotations: exact.of(true), userEvent: 'input.table',
      })
    }
    if (r !== undefined) this.edit(Math.min(r, this.table.rows.length - 1), Math.min(c!, this.table.cols - 1), 'end')
  }

  edit(r: number, c: number, where: 'start' | 'end' | 'all' | { x: number; y: number }) {
    this.stop()
    const host = this.cells[r]?.[c]
    if (!host) return
    const doc = this.value(r, c)
    const row = this.table.rows[r]
    const at = this.base + (row.cells[c]?.from ?? row.to)
    this.outer.dispatch({ selection: { anchor: at }, annotations: exact.of(true) })
    const move = (dr: number, dc: number, where: 'start' | 'end' | 'all' = 'end'): Command => () => { this.step(r + dr, c + dc, where); return true }
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: where === 'end' ? { anchor: doc.length } : where === 'all' ? EditorSelection.single(0, doc.length) : { anchor: 0 },
        extensions: [
          Prec.highest(keymap.of([
            { key: 'Tab', run: move(0, 1, 'all'), shift: move(0, -1, 'all') },
            { key: 'Enter', run: move(1, 0) },
            { key: 'Shift-Enter', run: (v) => { v.dispatch(v.state.replaceSelection('<br>'), { userEvent: 'input' }); return true } },
            { key: 'Escape', run: () => { this.leave(1); return true } },
            { key: 'ArrowUp', run: (v) => atEdge(v, false) && move(-1, 0)(v) },
            { key: 'ArrowDown', run: (v) => atEdge(v, true) && move(1, 0)(v) },
            { key: 'ArrowLeft', run: (v) => v.state.selection.main.empty && v.state.selection.main.head === 0 && move(0, -1)(v) },
            { key: 'ArrowRight', run: (v) => v.state.selection.main.empty && v.state.selection.main.head === v.state.doc.length && move(0, 1, 'start')(v) },
            { key: 'Mod-z', run: () => undo(this.outer), preventDefault: true },
            { key: 'Mod-y', run: () => redo(this.outer), preventDefault: true },
            { key: 'Mod-Shift-z', run: () => redo(this.outer), preventDefault: true },
            { key: 'Mod-f', run: () => openSearchPanel(this.outer), preventDefault: true },
            { key: 'Mod-g', run: () => findNext(this.outer), shift: () => findPrevious(this.outer), preventDefault: true },
            { key: 'F3', run: () => findNext(this.outer), shift: () => findPrevious(this.outer), preventDefault: true },
            { key: 'Mod-b', run: toggleMark('strong') },
            { key: 'Mod-i', run: toggleMark('em') },
            { key: 'Mod-e', run: toggleMark('code') },
            { key: 'Mod-Shift-x', run: toggleMark('strike') },
            { key: 'Backspace', run: deleteBack as StateCommand },
            { key: 'Delete', run: deleteForward as StateCommand },
          ])),
          keymap.of(defaultKeymap.filter((k) => !/Enter|Alt-Arrow/.test(k.key ?? ''))),
          cellExtensions(),
          EditorState.transactionFilter.of((tr) => {
            if (!tr.docChanged || tr.newDoc.lines === 1) return tr
            const flat = tr.newDoc.toString().replace(/\s*\n\s*/g, '<br>')
            return { changes: { from: 0, to: tr.startState.doc.length, insert: flat }, selection: { anchor: flat.length } }
          }),
          editorHost.of(this.host),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !this.syncing) this.commit(u.state.doc.toString())
            this.outer.dom.dispatchEvent(new CustomEvent('cellupdate'))
          }),
          EditorView.domEventHandlers({
            blur: () => { setTimeout(() => { if (this.active?.view === view && !view.hasFocus && document.hasFocus()) this.stop() }) },
          }),
          EditorView.contentAttributes.of({ 'aria-label': `Row ${r + 1}, column ${c + 1}` }),
        ],
      }),
    })
    this.active = { r, c, view }
    activeCell = view
    host.replaceChildren(view.dom)
    host.parentElement!.classList.add('is-active')
    view.focus()
    if (typeof where === 'object') {
      const pos = view.posAtCoords(where)
      view.dispatch({ selection: { anchor: pos ?? doc.length } })
    }
    host.parentElement!.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }

  private commit(value: string) {
    const { r, c } = this.active!
    const base = this.base
    const edits = editCell(this.text, this.table, r, c, value)
    if (!edits.length) return
    this.outer.dispatch({
      changes: edits.map((e) => ({ from: e.from + base, to: e.to + base, insert: e.insert })),
      annotations: exact.of(true), userEvent: 'input.type.table',
    })
  }

  private step(r: number, c: number, where: 'start' | 'end' | 'all') {
    const { rows, cols } = this.table
    if (c >= cols) {
      if (r === rows.length - 1 && where === 'all') return this.change(insertRow(this.text, this.table, r), r + 1, 0)
      r++; c = 0
    } else if (c < 0) { r--; c = cols - 1 }
    if (r < 0) return this.leave(-1)
    if (r >= rows.length) return this.leave(1)
    this.edit(r, c, where)
  }

  /** Put the cursor on the text line before or after the table, making one if needed. */
  leave(dir: -1 | 1) {
    const { outer } = this
    const base = this.base
    this.stop()
    const doc = outer.state.doc
    const first = doc.lineAt(base), last = doc.lineAt(base + this.text.length)
    if (dir < 0) {
      if (first.number === 1) outer.dispatch({ changes: { from: 0, insert: '\n\n' }, selection: { anchor: 0 }, annotations: exact.of(true), userEvent: 'input' })
      else outer.dispatch({ selection: { anchor: doc.line(Math.max(1, first.number - (doc.line(first.number - 1).length || first.number < 3 ? 1 : 2))).to } })
    } else if (last.number + 2 <= doc.lines) outer.dispatch({ selection: { anchor: doc.line(last.number + (doc.line(last.number + 1).length ? 1 : 2)).from } })
    else {
      const have = doc.lines - last.number
      const insert = '\n'.repeat(2 - have)
      outer.dispatch({ changes: { from: doc.length, insert }, selection: { anchor: doc.length + insert.length }, annotations: exact.of(true), userEvent: 'input' })
    }
    outer.focus()
  }

  stop() {
    const a = this.active
    if (!a) return
    this.active = null
    if (activeCell === a.view) activeCell = null
    a.view.destroy()
    const cell = this.cells[a.r]?.[a.c]
    if (cell) {
      cell.parentElement!.classList.remove('is-active')
      if (this.table.rows[a.r]) this.fill(cell, a.r, a.c)
    }
    this.outer.dom.dispatchEvent(new CustomEvent('cellupdate'))
  }

  destroy() {
    if (this.active) {
      if (activeCell === this.active.view) activeCell = null
      this.active.view.destroy()
      this.active = null
    }
  }

  private columnMenu(el: HTMLElement, c: number) {
    const t = this.table, s = this.text
    const align = (label: string, a: Align, glyph: string, section = false): MenuItem => ({
      label, icon: glyph, section, active: t.aligns[c] === a || (a === 'left' && t.aligns[c] === null),
      run: () => this.change(setAlign(s, t, c, a === 'left' ? null : a)),
    })
    const items: MenuItem[] = [
      { label: 'Insert left', icon: 'left', run: () => this.change(insertColumn(s, t, c - 1), 0, c) },
      { label: 'Insert right', icon: 'right', run: () => this.change(insertColumn(s, t, c), 0, c + 1) },
      ...(c > 0 ? [{ label: 'Move left', icon: 'left', section: true, run: () => this.change(moveColumn(s, t, c, c - 1), 0, c - 1) }] : []),
      ...(c < t.cols - 1 ? [{ label: 'Move right', icon: 'right', section: c === 0, run: () => this.change(moveColumn(s, t, c, c + 1), 0, c + 1) }] : []),
      align('Align left', 'left', 'alignleft', true), align('Align center', 'center', 'aligncenter'), align('Align right', 'right', 'alignright'),
      ...(t.cols > 1 ? [{ label: 'Delete column', icon: 'trash', danger: true, section: true, run: () => this.change(deleteColumn(s, t, c), 0, Math.max(0, c - 1)) }] : []),
    ]
    this.host.menu(el.getBoundingClientRect(), items)
  }

  private rowMenu(el: HTMLElement, r: number) {
    const t = this.table, s = this.text
    const items: MenuItem[] = r === 0
      ? [
          { label: 'Insert row below', icon: 'downward', run: () => this.change(insertRow(s, t, 0), 1, 0) },
          { label: 'Delete table', icon: 'trash', danger: true, section: true, run: () => {
            const base = this.base
            this.stop()
            const doc = this.outer.state.doc
            const next = doc.lineAt(base + s.length)
            const to = next.number < doc.lines && !doc.line(next.number + 1).length ? next.to + 1 : next.to
            this.outer.dispatch({ changes: { from: base, to }, selection: { anchor: base }, annotations: exact.of(true), userEvent: 'delete' })
            this.outer.focus()
          } },
        ]
      : [
          ...(r > 1 ? [{ label: 'Insert above', icon: 'up', run: () => this.change(insertRow(s, t, r - 1), r, 0) }] : []),
          { label: 'Insert below', icon: 'downward', run: () => this.change(insertRow(s, t, r), r + 1, 0) },
          ...(r > 1 ? [{ label: 'Move up', icon: 'up', section: true, run: () => this.change(moveRow(s, t, r, r - 1), r - 1, 0) }] : []),
          ...(r < t.rows.length - 1 ? [{ label: 'Move down', icon: 'downward', section: r === 1, run: () => this.change(moveRow(s, t, r, r + 1), r + 1, 0) }] : []),
          { label: 'Delete row', icon: 'trash', danger: true, section: true, run: () => this.change(deleteRow(s, t, r), Math.max(0, r - 1), 0) },
        ]
    this.host.menu(el.getBoundingClientRect(), items)
  }
}

function atEdge(v: EditorView, down: boolean): boolean {
  const { main } = v.state.selection
  if (!main.empty) return false
  return v.moveVertically(main, down).head === (down ? v.state.doc.length : 0) || v.moveVertically(main, down).head === main.head
}

let extra: () => any[] = () => []
/** The live view is supplied from outside to avoid a circular import. */
export const setCellView = (f: () => any[]) => { extra = f }
const cellExtensions = () => [
  markdown({ base: commonmarkLanguage, extensions: inlineOnly, addKeymap: false, completeHTMLTags: false, pasteURLAsLink: false }),
  pendingMarks, protectMarks, drawSelection(), EditorView.lineWrapping, extra(),
  EditorView.inputHandler.of((view, from, to, text) => {
    const spec = view.composing ? null : typeSpec(view.state, from, to, text)
    if (!spec) return false
    view.dispatch(spec)
    return true
  }),
]
