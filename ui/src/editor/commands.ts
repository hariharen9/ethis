import { EditorSelection, Facet, findClusterBreak, type EditorState, type Line, type StateCommand, type TransactionSpec } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { atomAt, exact, markedNodes } from './inline'
import { ancestor, RAW_BLOCKS, treeOf } from './language'
import { continuation, isBlank, lineStart, type LineStart } from './lines'
import { counts, isLoose, isOrdered, itemIndex, itemsOf, markOf, numberOf, renumber, type Edit } from './lists'

/** GitHub comments show every newline as a line break; files do not. */
export const hardBreaks = Facet.define<boolean, boolean>({ combine: (v) => v.some(Boolean) })

type Target = Parameters<StateCommand>[0]
const send = ({ state, dispatch }: Target, spec: TransactionSpec, event: string): true => {
  dispatch(state.update({ annotations: exact.of(true), userEvent: event, scrollIntoView: true, ...spec }))
  return true
}

export const rawAt = (state: EditorState, pos: number) => {
  const line = state.doc.lineAt(pos)
  if (isBlank(state, line) && !line.length) {
    const n = ancestor(treeOf(state, pos).resolveInner(pos, 0), ...RAW_BLOCKS)
    return n && n.from < line.from && n.to > line.to ? n : null
  }
  const at = Math.min(lineStart(state, line).pos, line.to)
  return ancestor(treeOf(state, line.to).resolveInner(at, 1), ...RAW_BLOCKS) ?? ancestor(treeOf(state, line.to).resolveInner(line.to, -1), ...RAW_BLOCKS)
}

export const itemAt = (state: EditorState, pos: number): SyntaxNode | null => {
  const line = state.doc.lineAt(pos)
  const start = lineStart(state, line)
  const mark = [...start.parts].reverse().find((p) => p.type === 'list')
  const tree = treeOf(state, line.to)
  return mark ? ancestor(tree.resolveInner(mark.mark, 1), 'ListItem') : ancestor(tree.resolveInner(Math.min(start.pos, line.to), start.pos < line.to ? 1 : -1), 'ListItem')
}

const nextTextLine = (state: EditorState, line: Line): Line | null => {
  for (let n = line.number + 1; n <= state.doc.lines; n++) if (!isBlank(state, state.doc.line(n))) return state.doc.line(n)
  return null
}
const prevTextLine = (state: EditorState, line: Line): Line | null => {
  for (let n = line.number - 1; n > 0; n--) if (!isBlank(state, state.doc.line(n))) return state.doc.line(n)
  return null
}

/** Column where an item's marker sits, counted from the start of its line. */
const itemCol = (state: EditorState, item: SyntaxNode) => item.from - state.doc.lineAt(item.from).from
const contentCol = (state: EditorState, item: SyntaxNode) => {
  const line = state.doc.lineAt(item.from)
  const p = lineStart(state, line).parts.find((x) => x.type === 'list' && x.mark === item.from)
  return (p ? p.to : markOf(state, item).to + 1) - line.from
}

function itemLines(state: EditorState, item: SyntaxNode): Line[] {
  const out: Line[] = []
  for (let l = state.doc.lineAt(item.from); ; l = state.doc.line(l.number + 1)) {
    out.push(l)
    if (l.to >= item.to || l.number === state.doc.lines) return out
  }
}

/* ---------- Tab ---------- */

function selectedItems(state: EditorState): SyntaxNode[] {
  const { from, to } = state.selection.main
  const out: SyntaxNode[] = []
  for (let l = state.doc.lineAt(from); ; l = state.doc.line(l.number + 1)) {
    const item = itemAt(state, l.from)
    if (item && !out.some((o) => o.from <= item.from && item.to <= o.to)) out.push(item)
    if (l.to >= to || l.number === state.doc.lines) return out
  }
}

export const indent: StateCommand = (t) => {
  const { state } = t
  const items = selectedItems(state)
  if (!items.length) return false
  const index = itemIndex(items[0])
  const prev = itemsOf(items[0].parent!)[index - 1]
  if (!prev) return true
  const moved = items.filter((i) => i.parent!.from === items[0].parent!.from)
  const edits: Edit[] = []
  const sub = prev.getChild('OrderedList')
  let next = sub ? numberOf(state, itemsOf(sub).at(-1)!) + 1 : 1
  for (const item of moved) {
    const at = itemCol(state, item)
    const width = contentCol(state, prev) - itemCol(state, prev)
    const tabbed = /\t/.test(state.sliceDoc(state.doc.lineAt(item.from).from, item.from))
    for (const l of itemLines(state, item)) if (l.length > at) edits.push({ from: l.from + at, insert: tabbed ? '\t' : ' '.repeat(width) })
    if (isOrdered(item) && counts(state, item.parent!)) {
      const m = markOf(state, item)
      edits.push({ from: m.from, to: m.to, insert: `${next++}${m.text.slice(-1)}` })
    }
  }
  edits.push(...renumber(state, items[0].parent!, index + moved.length, isOrdered(items[0]) ? numberOf(state, items[0]) : 0))
  return send(t, { changes: edits, selection: mapped(state, edits, 1) }, 'input.indent')
}

export const outdent: StateCommand = (t) => {
  const { state } = t
  const items = selectedItems(state)
  if (!items.length) return false
  const parent = ancestor(items[0].parent, 'ListItem')
  if (!parent) return true
  const edits: Edit[] = []
  const moved = items.filter((i) => i.parent!.from === items[0].parent!.from)
  const list = parent.parent!
  moved.forEach((item, i) => {
    const at = itemCol(state, item), to = itemCol(state, parent)
    for (const l of itemLines(state, item)) {
      const gap = /^[ \t]*/.exec(l.text.slice(to))![0].length
      const n = Math.min(at - to, gap)
      if (n > 0) edits.push({ from: l.from + to, to: l.from + to + n })
    }
    const m = markOf(state, item), pm = markOf(state, parent)
    const mark = isOrdered(parent) ? `${numberOf(state, parent) + (counts(state, list) ? i + 1 : 0)}${pm.text.slice(-1)}` : pm.text
    if (mark !== m.text && (isOrdered(parent) || isOrdered(item))) edits.push({ from: m.from, to: m.to, insert: mark })
  })
  if (isOrdered(parent)) edits.push(...renumber(state, list, itemIndex(parent) + 1, numberOf(state, parent) + 1 + moved.length))
  if (isOrdered(items[0])) edits.push(...renumber(state, items[0].parent!, itemIndex(items[0]) + moved.length, 1))
  return send(t, { changes: edits, selection: mapped(state, edits, 1) }, 'delete.dedent')
}

const mapped = (state: EditorState, edits: Edit[], assoc: number) => state.selection.map(state.changes(edits), assoc)

/* ---------- Enter ---------- */

function splitMarks(state: EditorState, pos: number): { pos: number; close: string; open: string } {
  for (let moved = true; moved; ) {
    moved = false
    for (const n of markedNodes(state, pos)) {
      if (n.closeFrom === pos) { pos = n.to; moved = true }
      else if (n.openTo === pos) { pos = n.from; moved = true }
    }
  }
  let close = '', open = ''
  for (const n of markedNodes(state, pos)) {
    if (n.openTo < pos && pos < n.closeFrom) {
      open += state.sliceDoc(n.from, n.openTo)
      close = state.sliceDoc(n.closeFrom, n.to) + close
    }
  }
  return { pos, close, open }
}

const withoutSelection = (t: Target): Target => {
  let state = t.state
  if (state.selection.main.empty) return t
  const tr = state.update(state.replaceSelection(''), { userEvent: 'delete.selection' })
  t.dispatch(tr)
  return { state: tr.state, dispatch: t.dispatch }
}

/** Replace a line's text so that it starts a new plain block, blank lines around it. */
function breakOut(t: Target, line: Line, prefix: string, text: string, rest: Edit[] = []): true {
  const { state } = t
  const above = line.number > 1 && !isBlank(state, state.doc.line(line.number - 1))
  const below = line.number < state.doc.lines && !isBlank(state, state.doc.line(line.number + 1))
  const gap = prefix.trimEnd() + '\n'
  const head = (above ? gap : '') + prefix
  return send(t, {
    changes: [{ from: line.from, to: line.to, insert: head + text + (below ? '\n' + prefix.trimEnd() : '') }, ...rest],
    selection: { anchor: line.from + head.length },
  }, 'input')
}

const parentPrefix = (state: EditorState, line: Line, start: LineStart, dropFrom: number) =>
  continuation(state, line, { pos: start.pos, parts: start.parts.slice(0, dropFrom) })

export const enter: StateCommand = (target) => {
  const t = withoutSelection(target)
  const { state } = t
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  const start = lineStart(state, line)

  if (rawAt(state, head)) {
    const lead = /^[ \t]*(?:>[ \t]?)*[ \t]*/.exec(line.text)![0].slice(0, head - line.from)
    return send(t, { ...state.replaceSelection('\n' + lead) }, 'input')
  }

  const listIndex = start.parts.findLastIndex((p) => p.type === 'list')
  const item = listIndex >= 0 ? itemAt(state, line.from) : null
  if (item && start.pos >= line.to) {
    if (ancestor(item.parent, 'ListItem')) return outdent(t)
    return breakOut(t, line, parentPrefix(state, line, start, listIndex), '')
  }

  const quoteIndex = start.parts.findLastIndex((p) => p.type === 'quote')
  if (quoteIndex >= 0 && start.pos >= line.to && listIndex < 0) {
    const prefix = parentPrefix(state, line, start, quoteIndex)
    const prev = prevTextLine(state, line)
    const next = line.number < state.doc.lines && state.doc.line(line.number + 1).length > 0
    const from = prev ? prev.to : line.from
    const lead = prev ? '\n' + prefix.trimEnd() + '\n' + prefix : prefix
    return send(t, { changes: { from, to: line.to, insert: lead + (next ? '\n' : '') }, selection: { anchor: from + lead.length } }, 'input')
  }

  const split = splitMarks(state, Math.max(head, start.pos))
  const after = /^[ \t]*/.exec(state.sliceDoc(split.pos, line.to))![0].length
  const empty = start.pos >= line.to
  let lead: string
  const rest: Edit[] = []
  if (item) {
    const part = start.parts[listIndex]
    const list = item.parent!
    const m = markOf(state, item)
    let mark = m.text
    if (isOrdered(item) && counts(state, list)) {
      mark = `${numberOf(state, item) + 1}${m.text.slice(-1)}`
      rest.push(...renumber(state, list, itemIndex(item) + 1, numberOf(state, item) + 2))
    }
    const prefix = parentPrefix(state, line, start, listIndex) + state.sliceDoc(part.from, part.mark)
    lead = (isLoose(state, list) ? '\n' + prefix.trimEnd() : '') + '\n' + prefix + mark + (state.sliceDoc(m.to, part.to) || ' ') +
      (start.parts.some((p) => p.type === 'task') ? '[ ] ' : '')
  } else {
    const prefix = continuation(state, line, start)
    lead = empty ? '\n' + prefix : '\n' + prefix.trimEnd() + '\n' + prefix
  }
  const insert = split.close + lead + split.open
  return send(t, {
    changes: [{ from: split.pos, to: split.pos + after, insert }, ...rest],
    selection: { anchor: split.pos + insert.length },
  }, 'input')
}

export const softEnter: StateCommand = (target) => {
  if (rawAt(target.state, target.state.selection.main.head)) return enter(target)
  const t = withoutSelection(target)
  const { state } = t
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  const after = /^[ \t]*/.exec(state.sliceDoc(head, line.to))![0].length
  const insert = (state.facet(hardBreaks) ? '\n' : '\\\n') + continuation(state, line)
  return send(t, { changes: { from: head, to: head + after, insert }, selection: { anchor: head + insert.length } }, 'input')
}

/* ---------- Backspace and Delete ---------- */

function backAtStart(t: Target, line: Line, start: LineStart): true {
  const { state } = t
  const tree = treeOf(state, line.to)
  const last = start.parts.findLast((p) => p.type !== 'indent')

  if (last?.type === 'heading') return send(t, { changes: { from: last.mark, to: last.to } }, 'delete.backward')
  const setext = ancestor(tree.resolveInner(start.pos, 1), 'SetextHeading1', 'SetextHeading2')
  if (setext && state.doc.lineAt(setext.from).number === line.number) {
    return send(t, { changes: { from: state.doc.lineAt(setext.to).from - 1, to: setext.to } }, 'delete.backward')
  }

  if (last?.type === 'list' || last?.type === 'task') {
    const item = itemAt(state, line.from)!
    if (ancestor(item.parent, 'ListItem')) { outdent(t); return true }
    const index = start.parts.findLastIndex((p) => p.type === 'list')
    const prefix = parentPrefix(state, line, start, index)
    const width = contentCol(state, item) - prefix.length
    const rest: Edit[] = itemLines(state, item).slice(1).flatMap((l) => {
      const n = Math.min(width, /^[ \t]*/.exec(l.text.slice(prefix.length))![0].length)
      return n ? [{ from: l.from + prefix.length, to: l.from + prefix.length + n }] : []
    })
    return breakOut(t, line, prefix, state.sliceDoc(start.pos, line.to), rest)
  }

  const prev = prevTextLine(state, line)
  const blanks = line.number - 1 - (prev?.number ?? 0)

  if (last?.type === 'quote') {
    const index = start.parts.findLastIndex((p) => p.type === 'quote')
    const quoted = (l: Line | null) => !!l && lineStart(state, l).parts.filter((p) => p.type === 'quote').length > index
    if (!quoted(prev) || (blanks > 0 && !isQuotedBlank(state, line.number - 1))) {
      const prefix = parentPrefix(state, line, start, index)
      const edits: Edit[] = []
      let l = line
      for (; ; l = state.doc.line(l.number + 1)) {
        const s = lineStart(state, l)
        if (s.parts[index]?.type === 'quote') edits.push({ from: s.parts[index].from, to: s.parts[index].to })
        if (l.number === state.doc.lines || isBlank(state, state.doc.line(l.number + 1))) break
      }
      if (l.number < state.doc.lines) {
        const gap = state.doc.line(l.number + 1)
        const s = lineStart(state, gap)
        if (s.parts[index]) edits.push({ from: s.parts[index].from, to: gap.to, insert: prefix.trimEnd() })
      }
      return send(t, { changes: edits }, 'delete.backward')
    }
    if (/^[ \t>]*\[!\w+\]\s*$/.test(prev!.text) && blanks === 0) {
      return send(t, { changes: { from: prev!.from, to: line.from } }, 'delete.backward')
    }
  }

  if (!prev) return blanks ? send(t, { changes: { from: line.from - 1, to: line.from } }, 'delete.backward') : true
  const pos = start.pos
  if (blanks === 0) {
    const brk = /(\\| {2,})$/.exec(prev.text)
    return send(t, { changes: { from: prev.to - (brk ? brk[0].length : 0), to: pos } }, 'delete.backward')
  }
  const empty = isBlank(state, line)
  if ((empty && blanks >= 2) || (!empty && blanks >= 3)) {
    return send(t, { changes: { from: state.doc.line(line.number - (empty ? 1 : 2)).from, to: line.from } }, 'delete.backward')
  }
  const at = treeOf(state, prev.to).resolveInner(prev.to, -1)
  if (ancestor(at, 'HorizontalRule')) return send(t, { changes: { from: prev.from, to: line.from } }, 'delete.backward')
  if (ancestor(at, ...RAW_BLOCKS, 'SetextHeading1', 'SetextHeading2')) return true
  return send(t, { changes: { from: prev.to, to: pos } }, 'delete.backward')
}

const isQuotedBlank = (state: EditorState, n: number) => /^[ \t]*>/.test(state.doc.line(n).text)

export const deleteBack: StateCommand = (t) => {
  const { state } = t
  const { from, to, empty } = state.selection.main
  const plain = { annotations: [], userEvent: 'delete.backward' }
  if (!empty) return send(t, { changes: { from, to }, selection: { anchor: from }, ...plain }, 'delete')
  const line = state.doc.lineAt(from)
  const start = lineStart(state, line)
  const raw = rawAt(state, from)
  if (raw) {
    const first = state.doc.lineAt(raw.from).number
    if (from > start.pos) {
      const q = line.from + findClusterBreak(line.text, from - line.from, false)
      return send(t, { changes: { from: q, to: from } }, 'delete.backward')
    }
    if (line.number <= first + 1 && raw.name === 'FencedCode') {
      const inner = state.doc.lineAt(raw.to).number - first - 1
      if (inner === 1 && start.pos >= line.to) {
        const a = state.doc.line(first)
        return send(t, { changes: { from: lineStart(state, a).pos, to: raw.to }, selection: { anchor: lineStart(state, a).pos } }, 'delete.backward')
      }
      return true
    }
    return line.number > 1 ? send(t, { changes: { from: line.from - 1, to: from } }, 'delete.backward') : true
  }
  if (from <= start.pos) return backAtStart(t, line, start)
  let p = from
  for (let moved = true; moved; ) {
    moved = false
    for (const n of markedNodes(state, p)) {
      if (n.to === p && n.closeFrom < p) { p = n.closeFrom; moved = true }
      else if (n.openTo === p) { p = n.from; moved = true }
    }
  }
  if (p <= start.pos) return backAtStart(t, line, start)
  const atom = atomAt(state, p, -1)
  const q = atom ? atom.from : line.from + findClusterBreak(line.text, p - line.from, false)
  return send(t, { changes: { from: q, to: p }, selection: { anchor: q }, ...plain }, 'delete')
}

export const deleteForward: StateCommand = (t) => {
  const { state } = t
  const { from, empty } = state.selection.main
  if (!empty) return deleteBack(t)
  const line = state.doc.lineAt(from)
  const plain = { annotations: [], userEvent: 'delete.forward' }
  if (rawAt(state, from)) {
    if (from >= line.to) {
      return line.number < state.doc.lines && rawAt(state, line.to + 1) ? send(t, { changes: { from, to: line.to + 1 } }, 'delete.forward') : true
    }
    return send(t, { changes: { from, to: line.from + findClusterBreak(line.text, from - line.from) } }, 'delete.forward')
  }
  let p = Math.max(from, lineStart(state, line).pos)
  for (let moved = true; moved; ) {
    moved = false
    for (const n of markedNodes(state, p)) {
      if (n.from === p) { p = n.openTo; moved = true }
      else if (n.closeFrom === p) { p = n.to; moved = true }
    }
  }
  if (p < line.to) {
    const atom = atomAt(state, p, 1)
    const q = atom ? atom.to : line.from + findClusterBreak(line.text, p - line.from)
    return send(t, { changes: { from: p, to: q }, selection: { anchor: p }, ...plain }, 'delete')
  }
  const next = nextTextLine(state, line)
  if (!next) return line.number < state.doc.lines ? send(t, { changes: { from: line.to, to: line.to + 1 } }, 'delete.forward') : true
  if (isBlank(state, line)) return send(t, { changes: { from: line.from, to: line.to + 1 } }, 'delete.forward')
  const start = lineStart(state, next)
  const at = treeOf(state, next.to).resolveInner(start.pos, 1)
  if (ancestor(at, 'HorizontalRule')) return send(t, { changes: { from: line.to, to: next.to } }, 'delete.forward')
  if (ancestor(at, ...RAW_BLOCKS)) return true
  return send(t, { changes: { from: line.to, to: start.pos } }, 'delete.forward')
}

/* ---------- moving the cursor past things that are not drawn ---------- */

export const selectAllInBlock: StateCommand = ({ state, dispatch }) => {
  const raw = rawAt(state, state.selection.main.head)
  if (raw?.name !== 'FencedCode') return false
  const a = state.doc.lineAt(raw.from), b = state.doc.lineAt(raw.to)
  if (b.number - a.number < 2) return false
  const from = a.to + 1, to = b.from - 1
  const { main } = state.selection
  if (main.from === from && main.to === to) return false
  dispatch(state.update({ selection: EditorSelection.single(from, to) }))
  return true
}
