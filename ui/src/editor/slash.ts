import { StateEffect, StateField, type EditorState, type TransactionSpec } from '@codemirror/state'
import { insertBlock, turnInto, type TurnKind } from './blocks'
import { rawAt } from './commands'
import { exact } from './inline'
import { lineStart } from './lines'

export interface Slash { from: number; query: string }
export const openSlash = StateEffect.define<number>()
export const closeSlash = StateEffect.define<null>()

function read(state: EditorState, from: number): Slash | null {
  const { head, empty } = state.selection.main
  if (!empty || head <= from || head > from + 24 || state.sliceDoc(from, from + 1) !== '/') return null
  const query = state.sliceDoc(from + 1, head)
  return /^[\w ]*$/.test(query) && !/ $/.test(query) ? { from, query } : null
}

export const slash = StateField.define<Slash | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) {
      if (e.is(closeSlash)) return null
      if (e.is(openSlash)) return read(tr.state, e.value)
    }
    if (v) return tr.docChanged || tr.selection ? read(tr.state, tr.changes.mapPos(v.from, -1)) : v
    if (!tr.docChanged || !tr.isUserEvent('input.type')) return null
    const { head } = tr.state.selection.main
    const line = tr.state.doc.lineAt(head)
    const before = tr.state.sliceDoc(lineStart(tr.state, line).pos, head)
    return /(^|\s)\/$/.test(before) && !rawAt(tr.state, head) ? read(tr.state, head - 1) : null
  },
})

export interface SlashItem { label: string; hint: string; icon: string; words: string; turn?: TurnKind; insert?: string; image?: boolean; section?: string }
export const SLASH: SlashItem[] = [
  { label: 'Text', hint: 'Plain paragraph', icon: 'text', words: 'paragraph plain', turn: 'text' },
  { label: 'Heading 1', hint: '#', icon: 'h1', words: 'h1 title', turn: 'h1' },
  { label: 'Heading 2', hint: '##', icon: 'h2', words: 'h2 subtitle', turn: 'h2' },
  { label: 'Heading 3', hint: '###', icon: 'h3', words: 'h3', turn: 'h3' },
  { label: 'Bulleted list', hint: '-', icon: 'bullet', words: 'unordered ul points', turn: 'bullet', section: 'Lists' },
  { label: 'Numbered list', hint: '1.', icon: 'number', words: 'ordered ol', turn: 'number' },
  { label: 'To-do list', hint: '[ ]', icon: 'todo', words: 'task checkbox checklist', turn: 'todo' },
  { label: 'Table', hint: '| |', icon: 'table', words: 'grid columns rows', insert: '| Column | Column |\n| ------ | ------ |\n|        |        |', section: 'Blocks' },
  { label: 'Code', hint: '```', icon: 'code', words: 'snippet fence pre', turn: 'code' },
  { label: 'Quote', hint: '>', icon: 'quote', words: 'blockquote cite', turn: 'quote' },
  { label: 'Callout', hint: '[!NOTE]', icon: 'callout', words: 'note tip warning important alert admonition', turn: 'callout' },
  { label: 'Toggle', hint: '<details>', icon: 'toggle', words: 'collapse details summary fold', insert: '<details>\n<summary>Toggle</summary>\n\n‸\n\n</details>' },
  { label: 'Divider', hint: '---', icon: 'divider', words: 'line hr rule separator', insert: '---\n\n‸' },
  { label: 'Image', hint: '![ ]', icon: 'image', words: 'picture photo screenshot', image: true, section: 'Media' },
  { label: 'Diagram', hint: 'mermaid', icon: 'diagram', words: 'mermaid flowchart chart graph', insert: '```mermaid\nflowchart LR\n  A[Start] --> B[Finish]‸\n```' },
  { label: 'Formula', hint: '$$', icon: 'math', words: 'math latex katex equation', insert: '$$\ne = mc^2‸\n$$' },
]

export function matchSlash(query: string): SlashItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return SLASH
  const score = (i: SlashItem) => {
    const label = i.label.toLowerCase()
    return label.startsWith(q) ? 0 : i.words.split(' ').some((w) => w.startsWith(q)) || label.split(' ').some((w) => w.startsWith(q)) ? 1 : label.includes(q) ? 2 : 9
  }
  return SLASH.map((i) => [score(i), i] as const).filter(([s]) => s < 9).sort((a, b) => a[0] - b[0]).map(([, i]) => i)
}

/** Remove the typed "/query" and add the chosen block. */
export function runSlash(state: EditorState, s: Slash, item: SlashItem): TransactionSpec[] {
  const to = s.from + 1 + s.query.length
  const cut = state.sliceDoc(s.from - 1, s.from) === ' ' && to === state.doc.lineAt(to).to ? s.from - 1 : s.from
  const clear: TransactionSpec = { changes: { from: cut, to }, selection: { anchor: cut }, annotations: exact.of(true), userEvent: 'input.slash' }
  const next = state.update(clear).state
  const line = next.doc.lineAt(cut)
  const empty = !next.sliceDoc(lineStart(next, line).pos, line.to).trim()
  const spec = item.insert ? insertBlock(next, item.insert)
    : item.turn && (empty || item.turn !== 'code') ? turnInto(next, item.turn)
    : item.turn ? insertBlock(next, '```\n‸\n```') : null
  return spec ? [clear, spec] : [clear]
}
