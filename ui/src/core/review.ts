import { EditorState } from '@codemirror/state'
import { blockAt } from '../editor/blocks'
import { ethisLanguage } from '../editor/language'
import { lineHunks, wordDiff, type Hunk, type Range } from './merge'

export interface Side { text: string; from: number; to: number; marks: Range[] }
/** One change to show and undo. Ranges are offsets into the old and new text. */
export interface Change { section: string; line: number; old: Side; now: Side; undo: { from: number; to: number; insert: string } }

const parse = (doc: string) => EditorState.create({ doc, extensions: ethisLanguage() })

/** Grow a line range to whole blocks, so each side can be drawn on its own. */
function grow(state: EditorState, a: number, b: number): { from: number; to: number } | null {
  if (a >= b) return null
  let from = state.doc.line(a + 1).from, to = state.doc.line(b).to
  for (let n = a + 1; n <= b; n++) {
    const block = blockAt(state, state.doc.line(n).from)
    if (block) { from = Math.min(from, block.from); to = Math.max(to, block.to) }
  }
  return { from, to }
}

export function reviewChanges(before: string, after: string, plain = false): Change[] {
  const a = parse(before), b = parse(after)
  const cards: { hunks: Hunk[]; old: { from: number; to: number } | null; now: { from: number; to: number } | null }[] = []
  for (const h of lineHunks(before, after)) {
    const lineRange = (s: EditorState, x: number, y: number) => (x >= y ? null : { from: s.doc.line(x + 1).from, to: s.doc.line(y).to })
    const old = plain ? lineRange(a, h.aFrom, h.aTo) : grow(a, h.aFrom, h.aTo)
    const now = plain ? lineRange(b, h.bFrom, h.bTo) : grow(b, h.bFrom, h.bTo)
    const last = cards.at(-1)
    const meets = (x: typeof old, y: typeof old) => !!x && !!y && y.from <= x.to
    if (!plain && last && (meets(last.old, old) || meets(last.now, now))) {
      last.hunks.push(h)
      last.old = last.old && old ? { from: last.old.from, to: Math.max(last.old.to, old.to) } : last.old ?? old
      last.now = last.now && now ? { from: last.now.from, to: Math.max(last.now.to, now.to) } : last.now ?? now
    } else cards.push({ hunks: [h], old, now })
  }
  return cards.map(({ hunks, old, now }) => {
    const first = hunks[0], last = hunks[hunks.length - 1]
    const o = old ? before.slice(old.from, old.to) : '', n = now ? after.slice(now.from, now.to) : ''
    const d = wordDiff(o, n)
    const line = Math.min(b.doc.lines, first.bFrom + 1)
    let section = ''
    if (!plain) {
      for (let i = line; i > 0 && !section; i--) {
        const block = /^\s{0,3}#{1,6}\s/.test(b.doc.line(i).text) ? blockAt(b, b.doc.line(i).from) : null
        if (block?.kind === 'heading') section = b.doc.line(i).text.replace(/^[\s#]+|[\s#]+$/g, '').replace(/[*_`]|\]\([^)]*\)|\[/g, '')
      }
    }
    // Undo by whole lines, taking a line break along when lines were only added or only removed.
    const startOf = (s: EditorState, i: number) => (i < s.doc.lines ? s.doc.line(i + 1).from : s.doc.length)
    let from = startOf(b, first.bFrom), to = startOf(b, last.bTo)
    let insert = before.slice(startOf(a, first.aFrom), startOf(a, last.aTo))
    if (last.bTo >= b.doc.lines && last.aTo < a.doc.lines && insert.endsWith('\n')) insert = insert.slice(0, -1)
    if (first.bFrom >= b.doc.lines) insert = '\n' + insert
    if (first.aFrom === first.aTo && hunks.length === 1 && last.bTo >= b.doc.lines && from > 0) from -= 1
    else if (last.aTo >= a.doc.lines && last.bTo < b.doc.lines && !insert.endsWith('\n')) insert += '\n'
    return {
      section, line,
      old: { text: o, from: old?.from ?? 0, to: old?.to ?? 0, marks: d.removed },
      now: { text: n, from: now?.from ?? 0, to: now?.to ?? 0, marks: d.added },
      undo: { from, to, insert },
    }
  })
}
