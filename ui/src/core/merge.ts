import { diffArrays, diffWordsWithSpace } from 'diff'
import { diff3Merge } from 'node-diff3'

export interface TextChange { from: number; to: number; insert: string }
export interface Range { from: number; to: number }
/** Half-open line ranges, zero based, on the old (a) and new (b) side. */
export interface Hunk { aFrom: number; aTo: number; bFrom: number; bTo: number }

const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? []

/** Combine two edits of the same text, or null when they touch the same place. */
export function merge3(base: string, mine: string, theirs: string): string | null {
  let out = ''
  for (const part of diff3Merge(lines(mine), lines(base), lines(theirs), { excludeFalseConflicts: true })) {
    if (!part.ok) return null
    out += part.ok.join('')
  }
  return out
}

function hunksOf(a: string[], b: string[]): Hunk[] {
  const hunks: Hunk[] = []
  let i = 0, j = 0
  let open: Hunk | null = null
  for (const part of diffArrays(a, b)) {
    const n = part.value.length
    if (!part.added && !part.removed) {
      open = null
      i += n
      j += n
      continue
    }
    if (!open) hunks.push((open = { aFrom: i, aTo: i, bFrom: j, bTo: j }))
    if (part.removed) open.aTo = i += n
    else open.bTo = j += n
  }
  return hunks
}

export const lineHunks = (a: string, b: string) => hunksOf(a.split('\n'), b.split('\n'))

/** Line-sized replacements that turn a into b, so cursors and undo survive a reload. */
export function minimalChanges(a: string, b: string): TextChange[] {
  const al = lines(a), bl = lines(b)
  const starts = [0]
  for (const l of al) starts.push(starts[starts.length - 1] + l.length)
  return hunksOf(al, bl).map((h) => ({
    from: starts[h.aFrom], to: starts[h.aTo], insert: bl.slice(h.bFrom, h.bTo).join(''),
  }))
}

export function wordDiff(a: string, b: string): { removed: Range[]; added: Range[] } {
  const removed: Range[] = [], added: Range[] = []
  let i = 0, j = 0
  for (const part of diffWordsWithSpace(a, b)) {
    const n = part.value.length
    if (part.removed) removed.push({ from: i, to: (i += n) })
    else if (part.added) added.push({ from: j, to: (j += n) })
    else { i += n; j += n }
  }
  return { removed, added }
}
