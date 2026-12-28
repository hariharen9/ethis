import { Annotation, EditorSelection, EditorState, StateEffect, StateField, type ChangeSpec, type StateCommand, type TransactionSpec } from '@codemirror/state'
import type { SyntaxNodeRef } from '@lezer/common'
import { ancestor, RAW_BLOCKS, treeOf } from './language'
import { lineStart } from './lines'

export type Mark = 'strong' | 'em' | 'strike' | 'code'
const NODE: Record<Mark, string> = { strong: 'StrongEmphasis', em: 'Emphasis', strike: 'Strikethrough', code: 'InlineCode' }
const SYNTAX: Record<Mark, string> = { strong: '**', em: '*', strike: '~~', code: '`' }
const KINDS = Object.keys(NODE) as Mark[]
const kindOf = (name: string) => KINDS.find((k) => NODE[k] === name)

/** Set on edits that already account for hidden marks. */
export const exact = Annotation.define<boolean>()

/** Text with a hidden opening and closing mark around it. */
export interface Marked { name: string; from: number; openTo: number; closeFrom: number; to: number }

export function markedNode(n: SyntaxNodeRef): Marked | null {
  const node = n.node
  if (kindOf(n.name) || n.name === 'Autolink') {
    const a = node.firstChild, b = node.lastChild
    return a && b && a.from !== b.from ? { name: n.name, from: n.from, openTo: a.to, closeFrom: b.from, to: n.to } : null
  }
  if (n.name === 'Link') {
    const marks = node.getChildren('LinkMark')
    if (marks.length < 2 || !(node.getChild('URL') || node.getChild('LinkLabel') || marks.length > 2)) return null
    return { name: n.name, from: n.from, openTo: marks[0].to, closeFrom: marks[1].from, to: n.to }
  }
  return null
}

export function markedNodes(state: EditorState, from: number, to = from): Marked[] {
  const out: Marked[] = []
  treeOf(state, to).iterate({ from, to, enter: (n) => { const m = markedNode(n); if (m) out.push(m) } })
  return out
}

/** Things that show as one unit, so they are deleted as one. */
export function atomAt(state: EditorState, pos: number, side: -1 | 1): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null
  treeOf(state, pos).iterate({
    from: pos, to: pos,
    enter(n) {
      const unit = ['Escape', 'Entity', 'Image', 'HardBreak', 'InlineMath', 'HorizontalRule'].includes(n.name) ||
        (n.name === 'HTMLTag' && /^<br/i.test(state.sliceDoc(n.from, n.to)))
      if (unit && !found && (side < 0 ? n.to : n.from) === pos) found = { from: n.from, to: n.to }
    },
  })
  return found
}

/* ---------- deleting around hidden marks ---------- */

/** Shrink or grow a deletion so it never leaves half a pair of marks behind. */
function balance(state: EditorState, from: number, to: number, replacing: boolean): { from: number; to: number }[] {
  const keep: { from: number; to: number }[] = []
  const nodes = markedNodes(state, from, to).sort((a, b) => a.to - a.from - (b.to - b.from))
  for (const n of nodes) {
    if (n.to <= from || n.from >= to) continue
    const open = from < n.openTo && to > n.from, close = to > n.closeFrom && from < n.to
    if (from <= n.openTo && to >= n.closeFrom) {
      if (open && close && from <= n.from && to >= n.to) continue
      if (!replacing) {
        from = Math.min(from, n.from)
        to = Math.max(to, n.to)
      } else {
        if (open) keep.push({ from: n.from, to: n.openTo })
        if (close) keep.push({ from: n.closeFrom, to: n.to })
      }
    } else if (open) keep.push({ from: n.from, to: n.openTo })
    else if (close) keep.push({ from: n.closeFrom, to: n.to })
  }
  const out: { from: number; to: number }[] = []
  let p = from
  for (const k of keep.sort((a, b) => a.from - b.from)) {
    if (k.from > p) out.push({ from: p, to: k.from })
    p = Math.max(p, k.to)
  }
  if (p < to) out.push({ from: p, to })
  return out
}

export const protectMarks = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || tr.annotation(exact) || !(tr.isUserEvent('delete') || tr.isUserEvent('input'))) return tr
  const state = tr.startState
  let altered = false
  const changes: ChangeSpec[] = []
  let cursor = -1, typed = 0
  tr.changes.iterChanges((from, to, _f, _t, inserted) => {
    if (from === to) {
      changes.push({ from, insert: inserted })
      return
    }
    const parts = balance(state, from, to, inserted.length > 0)
    if (parts.length !== 1 || parts[0].from !== from || parts[0].to !== to) altered = true
    const at = parts[0]?.from ?? to
    if (cursor < 0) { cursor = at; typed = inserted.length }
    if (inserted.length) changes.push({ from: at, insert: inserted })
    changes.push(...parts)
  })
  if (!altered) return tr
  const set = state.changes(changes)
  return {
    changes: set,
    selection: { anchor: set.mapPos(cursor, -1) + typed },
    annotations: exact.of(true),
    userEvent: tr.isUserEvent('delete') ? 'delete' : 'input',
    scrollIntoView: true,
  }
})

/* ---------- marks waiting for the next typed character ---------- */

interface Pending { kinds: Mark[]; join?: { from: number; to: number } }
const setPending = StateEffect.define<Pending | null>()
export const pendingMarks = StateField.define<Pending | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setPending)) return e.value
    return tr.docChanged || tr.selection ? null : value
  },
})

/** How typed text should be inserted when marks are involved, or null for the ordinary way. */
export function typeSpec(state: EditorState, from: number, to: number, text: string): TransactionSpec | null {
  if (from !== to || text.includes('\n')) return null
  const pending = state.field(pendingMarks, false)
  const space = !text.trim()
  const base = { userEvent: 'input.type', annotations: exact.of(true), scrollIntoView: true }
  if (pending) {
    if (space) {
      return { ...base, changes: { from, insert: text }, selection: { anchor: from + text.length }, effects: setPending.of(pending) }
    }
    if (pending.join) {
      const close = state.sliceDoc(pending.join.from, pending.join.to)
      const inner = state.sliceDoc(pending.join.to, from) + text
      return {
        ...base,
        changes: { from: pending.join.from, to: from, insert: inner + close },
        selection: { anchor: pending.join.from + inner.length },
      }
    }
    const open = pending.kinds.map((k) => SYNTAX[k]).join('')
    return {
      ...base,
      changes: { from, insert: open + text + [...open].reverse().join('') },
      selection: { anchor: from + open.length + text.length },
    }
  }
  if (space) {
    let end = from
    const kinds: Mark[] = []
    for (const n of markedNodes(state, from).reverse()) {
      const k = kindOf(n.name)
      if (n.closeFrom === end && n.openTo < end && k && k !== 'code') {
        end = n.to
        kinds.push(k)
      }
    }
    if (end > from) {
      return {
        ...base,
        changes: { from: end, insert: text },
        selection: { anchor: end + text.length },
        effects: setPending.of({ kinds, join: { from, to: end } }),
      }
    }
  }
  return null
}

/** Type into a state as the editor would. */
export function typeText(state: EditorState, text: string): EditorState {
  const { from, to } = state.selection.main
  return state.update(typeSpec(state, from, to, text) ?? {
    changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.type',
  }).state
}

export function activeMarks(state: EditorState): Set<Mark | 'link'> {
  const pending = state.field(pendingMarks, false)
  if (pending) return new Set(pending.kinds)
  const { from, to, empty } = state.selection.main
  const out = new Set<Mark | 'link'>()
  for (const n of markedNodes(state, from, to)) {
    const inside = empty ? n.openTo <= from && to <= n.closeFrom : n.from <= from && to <= n.to
    if (inside) out.add(n.name === 'Link' ? 'link' : kindOf(n.name)!)
  }
  out.delete(undefined as any)
  return out
}

/* ---------- toggling ---------- */

interface Seg { from: number; to: number }

function trim(state: EditorState, s: Seg): Seg | null {
  const text = state.sliceDoc(s.from, s.to)
  if (!text.trim()) return null
  return { from: s.from + text.length - text.trimStart().length, to: s.to - (text.length - text.trimEnd().length) }
}

function segments(state: EditorState, from: number, to: number): Seg[] {
  const out: Seg[] = []
  for (let line = state.doc.lineAt(from); ; line = state.doc.line(line.number + 1)) {
    const seg = trim(state, { from: Math.max(from, lineStart(state, line).pos), to: Math.min(to, line.to) })
    if (seg && seg.to > seg.from && !ancestor(treeOf(state, line.to).resolveInner(seg.from, 1), ...RAW_BLOCKS)) out.push(seg)
    if (line.to >= to || line.number === state.doc.lines) return out
  }
}

/** Cut a segment so that it never crosses the edge of a different mark. */
function pieces(state: EditorState, seg: Seg, kind: Mark): Seg[] {
  let { from, to } = seg
  for (const n of markedNodes(state, from, to)) {
    if (n.name === NODE[kind] || n.to <= from || n.from >= to) continue
    if (n.name === 'InlineCode') {
      from = Math.min(from, n.from)
      to = Math.max(to, n.to)
      continue
    }
    if (from >= n.openTo && to <= n.closeFrom) continue
    if (from <= n.openTo && to >= n.closeFrom) {
      from = Math.min(from, n.from)
      to = Math.max(to, n.to)
    } else if (from < n.openTo) {
      if (to <= n.openTo) to = n.from
      else return [...pieces(state, { from, to: n.from }, kind), ...pieces(state, { from: n.openTo, to }, kind)]
    } else if (from >= n.closeFrom) from = n.to
    else return [...pieces(state, { from, to: n.closeFrom }, kind), ...pieces(state, { from: n.to, to }, kind)]
  }
  const t = from < to ? trim(state, { from, to }) : null
  return t ? [t] : []
}

export const toggleMark = (kind: Mark): StateCommand => ({ state, dispatch }) => {
  const { from, to, empty } = state.selection.main
  const name = NODE[kind]
  if (empty) {
    if (ancestor(treeOf(state, from).resolveInner(from, -1), ...RAW_BLOCKS)) return false
    const pending = state.field(pendingMarks, false)
    const node = markedNodes(state, from).find((n) => n.name === name && n.openTo <= from && from <= n.closeFrom)
    if (pending?.join) dispatch(state.update({ effects: setPending.of(null) }))
    else if (node && !pending) {
      dispatch(state.update(node.closeFrom === from
        ? { selection: { anchor: node.to } }
        : { changes: [{ from: node.from, to: node.openTo }, { from: node.closeFrom, to: node.to }], annotations: exact.of(true), userEvent: 'format' }))
    } else {
      const kinds = pending?.kinds ?? []
      const next = kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind]
      dispatch(state.update({ effects: setPending.of(next.length ? { kinds: next } : null) }))
    }
    return true
  }

  const segs = segments(state, from, to)
  if (!segs.length) return false
  const covering = segs.map((s) => markedNodes(state, s.from, s.to).find((n) => n.name === name && n.from <= s.from && s.to <= n.to))
  const changes: { from: number; to?: number; insert?: string }[] = []
  let start = segs[0].from, end = segs[segs.length - 1].to
  if (covering.every(Boolean)) {
    segs.forEach((s, i) => {
      const n = covering[i]!
      const a = Math.min(Math.max(s.from, n.openTo), n.closeFrom), b = Math.max(Math.min(s.to, n.closeFrom), n.openTo)
      const left = state.sliceDoc(n.openTo, a), right = state.sliceDoc(b, n.closeFrom)
      if (left.trim()) changes.push({ from: n.openTo + left.trimEnd().length, insert: state.sliceDoc(n.closeFrom, n.to) })
      else changes.push({ from: n.from, to: n.openTo })
      if (right.trim()) changes.push({ from: n.closeFrom - right.trimStart().length, insert: state.sliceDoc(n.from, n.openTo) })
      else changes.push({ from: n.closeFrom, to: n.to })
      if (i === 0) start = a
      if (i === segs.length - 1) end = b
    })
  } else {
    const all: Seg[] = []
    segs.forEach((s, i) => {
      if (covering[i]) return
      let { from: a, to: b } = s
      for (const n of markedNodes(state, a, b)) {
        const same = n.name === name
        const inside = n.from >= a && n.to <= b
        if (n.to <= a || n.from >= b || !(same || (kind === 'code' && inside))) continue
        changes.push({ from: n.from, to: n.openTo }, { from: n.closeFrom, to: n.to })
        a = Math.min(a, n.from)
        b = Math.max(b, n.to)
      }
      all.push(...(kind === 'code' ? [{ from: a, to: b }] : pieces(state, { from: a, to: b }, kind)))
    })
    if (!all.length) return false
    for (const p of all) {
      const mark = kind === 'code' && state.sliceDoc(p.from, p.to).includes('`') ? '``' : SYNTAX[kind]
      changes.push({ from: p.from, insert: mark }, { from: p.to, insert: mark })
    }
    start = all[0].from
    end = all[all.length - 1].to
  }
  const set = state.changes(changes)
  dispatch(state.update({
    changes: set,
    selection: EditorSelection.single(set.mapPos(start, 1), set.mapPos(end, -1)),
    annotations: exact.of(true), userEvent: 'format', scrollIntoView: true,
  }))
  return true
}

/* ---------- links ---------- */

export const linkTarget = (url: string) => {
  url = url.trim()
  return /[\s()<>]/.test(url) ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url
}

export interface LinkInfo { node: Marked; url: string; urlFrom: number; urlTo: number; text: string }
export function linkAt(state: EditorState, pos: number): LinkInfo | null {
  const link = ancestor(treeOf(state, pos).resolveInner(pos, 1), 'Link') ?? ancestor(treeOf(state, pos).resolveInner(pos, -1), 'Link')
  const node = link && markedNode(link)
  const url = link?.getChild('URL')
  if (!link || !node || !url) return null
  return { node, url: state.sliceDoc(url.from, url.to).replace(/^<|>$/g, ''), urlFrom: url.from, urlTo: url.to, text: state.sliceDoc(node.openTo, node.closeFrom) }
}

/** Link the selection, change the link under the cursor, or remove it when url is empty. */
export function setLink(state: EditorState, url: string): TransactionSpec {
  const { from, to, empty } = state.selection.main
  const base = { annotations: exact.of(true), userEvent: 'format' }
  const found = linkAt(state, from)
  if (found && to <= found.node.to) {
    return url.trim()
      ? { ...base, changes: { from: found.urlFrom, to: found.urlTo, insert: linkTarget(url) } }
      : { ...base, changes: [{ from: found.node.from, to: found.node.openTo }, { from: found.node.closeFrom, to: found.node.to }] }
  }
  if (!url.trim()) return {}
  const close = `](${linkTarget(url)})`
  if (empty) {
    const insert = `[${url.trim()}${close}`
    return { ...base, changes: { from, insert }, selection: { anchor: from + insert.length } }
  }
  return {
    ...base,
    changes: [{ from, insert: '[' }, { from: to, insert: close }],
    selection: EditorSelection.single(from + 1, to + 1),
  }
}
