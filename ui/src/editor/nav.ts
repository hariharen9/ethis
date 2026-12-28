import { cursorCharLeft, cursorCharRight, cursorGroupLeft, cursorGroupRight, cursorLineDown, cursorLineUp } from '@codemirror/commands'
import { EditorState, type TransactionSpec } from '@codemirror/state'
import type { Command, EditorView } from '@codemirror/view'
import { rawAt } from './commands'
import { exact, markedNodes } from './inline'
import { ancestor, treeOf } from './language'
import { isBlank, lineStart } from './lines'
import { drawn } from './live'
import { focusTable } from './tablewidget'

const isTable = (state: EditorState, n: number) => {
  const line = state.doc.line(n)
  return !!ancestor(treeOf(state, line.to).resolveInner(line.to, -1), 'Table')
}

/** The small gap between two blocks, as opposed to an empty paragraph someone made. */
function isGap(state: EditorState, n: number): boolean {
  const { doc } = state
  if (n === doc.lines || !isBlank(state, doc.line(n)) || rawAt(state, doc.line(n).from)) return false
  let a = n, b = n
  while (a > 1 && isBlank(state, doc.line(a - 1))) a--
  while (b < doc.lines && isBlank(state, doc.line(b + 1))) b++
  return b - a < 2 || n === a || n === b
}

/** The next line in a direction where the cursor can rest, or a table to enter. */
function restingLine(state: EditorState, from: number, dir: -1 | 1): { line: number; table: boolean } | null {
  const { closed, joined } = state.field(drawn)
  for (let n = from; n >= 1 && n <= state.doc.lines; n += dir) {
    if (isTable(state, n)) return { line: n, table: true }
    if (!closed.has(n) && !joined.has(n) && !isGap(state, n)) return { line: n, table: false }
    if (dir < 0 && joined.has(n)) return { line: n, table: false }
  }
  return null
}

function go(view: EditorView, pos: number): true {
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true, annotations: exact.of(true), userEvent: 'select' })
  return true
}

const vertical = (dir: -1 | 1): Command => (view) => {
  const { state } = view
  const { main } = state.selection
  if (!main.empty) return (dir > 0 ? cursorLineDown : cursorLineUp)(view)
  const here = state.doc.lineAt(main.head)
  const next = view.moveVertically(main, dir > 0)
  const there = state.doc.lineAt(next.head)
  if (there.number === here.number && next.head !== main.head) return (dir > 0 ? cursorLineDown : cursorLineUp)(view)
  const { joined } = state.field(drawn)
  let n = here.number + dir
  if (dir > 0) while (n <= state.doc.lines && joined.has(n) && n < there.number) n++
  if (joined.has(there.number) && there.number !== here.number && Math.abs(there.number - here.number) <= 1) return (dir > 0 ? cursorLineDown : cursorLineUp)(view)
  const rest = restingLine(state, n, dir)
  if (!rest) return go(view, dir > 0 ? state.doc.length : lineStart(state, state.doc.line(1)).pos)
  const line = state.doc.line(rest.line)
  if (rest.table) return focusTable(view, line.from, dir > 0 ? 'first' : 'last') || go(view, line.from)
  if ((dir > 0 && there.number >= rest.line) || (dir < 0 && there.number <= rest.line)) {
    if (there.number === rest.line) return (dir > 0 ? cursorLineDown : cursorLineUp)(view)
  }
  const x = main.goalColumn !== undefined ? view.contentDOM.getBoundingClientRect().left + main.goalColumn : view.coordsAtPos(main.head)?.left
  const start = lineStart(state, line).pos
  const at = view.coordsAtPos(dir > 0 ? start : line.to)
  const pos = x !== undefined && at ? view.posAtCoords({ x, y: (at.top + at.bottom) / 2 }) : null
  return go(view, pos !== null && pos >= start && pos <= line.to ? pos : dir > 0 ? start : line.to)
}

const horizontal = (dir: -1 | 1, normal: Command): Command => (view) => {
  const { state } = view
  const { main } = state.selection
  if (!main.empty) return normal(view)
  const line = state.doc.lineAt(main.head)
  const { joined } = state.field(drawn)
  let p = main.head
  for (let moved = true; moved; ) {
    moved = false
    for (const n of markedNodes(state, p)) {
      if (dir < 0 ? n.openTo === p : n.closeFrom === p) { p = dir < 0 ? n.from : n.to; moved = true }
    }
  }
  if (dir < 0 ? p > lineStart(state, line).pos || joined.has(line.number) : p < line.to || joined.has(line.number + 1)) return normal(view)
  const rest = restingLine(state, line.number + dir, dir)
  if (!rest) return true
  const next = state.doc.line(rest.line)
  if (rest.table) return focusTable(view, next.from, dir > 0 ? 'first' : 'last') || normal(view)
  return go(view, dir > 0 ? lineStart(state, next).pos : next.to)
}

export const up = vertical(-1), down = vertical(1)
export const left = horizontal(-1, cursorCharLeft), right = horizontal(1, cursorCharRight)
export const wordLeft = horizontal(-1, cursorGroupLeft), wordRight = horizontal(1, cursorGroupRight)

/** Keep the cursor out of syntax that is not drawn, such as heading marks and code fences. */
export const snapCursor = EditorState.transactionFilter.of((tr) => {
  if (!tr.selection || tr.docChanged || tr.annotation(exact) || !tr.selection.main.empty) return tr
  const state = tr.startState
  const d = state.field(drawn, false)
  if (!d) return tr
  const head = tr.selection.main.head
  const dir = head >= state.selection.main.head ? 1 : -1
  let line = state.doc.lineAt(head)
  let pos = head
  if (d.closed.has(line.number)) {
    if (isTable(state, line.number)) return tr
    const rest = restingLine(state, line.number, dir) ?? restingLine(state, line.number, dir > 0 ? -1 : 1)
    if (!rest || rest.table) return tr
    line = state.doc.line(rest.line)
    pos = dir > 0 ? lineStart(state, line).pos : line.to
  } else if (!d.joined.has(line.number)) pos = Math.max(head, lineStart(state, line).pos)
  return pos === head ? tr : [tr, { selection: { anchor: pos }, sequential: true } as TransactionSpec]
})
