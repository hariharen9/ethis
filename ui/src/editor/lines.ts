import type { EditorState, Line } from '@codemirror/state'
import { ancestor, RAW_BLOCKS, treeOf } from './language'

export type PartType = 'quote' | 'list' | 'task' | 'heading' | 'indent'
/** A piece of block syntax at the start of a line. `mark` is where the visible marker begins. */
export interface Part { type: PartType; from: number; mark: number; to: number }
export interface LineStart { pos: number; parts: Part[] }

/** Where the text of a line begins, after quote marks, bullets, checkboxes and heading marks. */
export function lineStart(state: EditorState, line: Line): LineStart {
  const tree = treeOf(state, line.to)
  const parts: Part[] = []
  let p = line.from
  const spaces = (at: number) => /^[ \t]*/.exec(line.text.slice(at - line.from))![0].length
  while (true) {
    const q = p + spaces(p)
    if (q >= line.to) {
      if (q > p) parts.push({ type: 'indent', from: p, mark: p, to: q })
      return { pos: q, parts }
    }
    const node = tree.resolveInner(q, 1)
    const push = (type: PartType, to: number) => { parts.push({ type, from: p, mark: q, to }); p = to }
    if (node.from === q && node.name === 'QuoteMark') {
      push('quote', node.to + (line.text[node.to - line.from] === ' ' ? 1 : 0))
    } else if (line.text[q - line.from] === '>' && !ancestor(node, ...RAW_BLOCKS) && parts.every((x) => x.type === 'quote')) {
      push('quote', q + 1 + (line.text[q + 1 - line.from] === ' ' ? 1 : 0))
    } else if (node.from === q && node.name === 'ListMark') {
      const n = spaces(node.to)
      push('list', node.to + (n > 4 && node.to + n < line.to ? 1 : n))
      const task = /^\[[ xX]\](?:[ \t]|$)/.exec(line.text.slice(p - line.from))
      if (task) {
        parts.push({ type: 'task', from: p, mark: p, to: p + task[0].length })
        p += task[0].length
      }
    } else if (node.from === q && node.name === 'HeaderMark' && node.parent!.name.startsWith('ATX')) {
      push('heading', node.to + spaces(node.to))
      return { pos: p, parts }
    } else {
      let skip = q - p
      const raw = ancestor(node, ...RAW_BLOCKS)
      if (raw) {
        const first = state.doc.lineAt(raw.from)
        skip = first.from === line.from ? raw.from - p : raw.name === 'CodeBlock' ? 0 : Math.min(skip, Math.max(0, raw.from - first.from - (p - line.from)))
      }
      if (skip > 0) parts.push({ type: 'indent', from: p, mark: p, to: p + skip })
      return { pos: p + Math.max(0, skip), parts }
    }
  }
}

/** What a further line in the same container starts with: quote marks kept, bullets as spaces. */
export function continuation(state: EditorState, line: Line, start = lineStart(state, line)): string {
  let s = ''
  for (const p of start.parts) {
    if (p.type === 'quote' || p.type === 'indent') s += state.sliceDoc(p.from, p.to)
    else if (p.type === 'list') {
      const lead = state.sliceDoc(p.from, p.mark)
      s += lead + ' '.repeat(Math.max(2, p.to - p.mark))
    }
  }
  return s
}

export const isBlank = (state: EditorState, line: Line) => lineStart(state, line).pos >= line.to && !lineStart(state, line).parts.some((p) => p.type === 'list' || p.type === 'heading')
