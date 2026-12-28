import { EditorSelection, type EditorState, type TransactionSpec } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { minimalChanges } from '../core/merge'
import { itemAt } from './commands'
import { exact } from './inline'
import { ancestor, treeOf } from './language'
import { isBlank, lineStart } from './lines'
import { counts, isLoose, isOrdered, itemIndex, itemsOf, markOf, numberOf, renumber } from './lists'

export type BlockKind = 'heading' | 'paragraph' | 'list' | 'code' | 'quote' | 'table' | 'divider' | 'html' | 'math' | 'reference' | 'frontmatter' | 'toggle' | 'item'
export type TurnKind = 'text' | 'h1' | 'h2' | 'h3' | 'h4' | 'bullet' | 'number' | 'todo' | 'quote' | 'callout' | 'code'

/** A movable piece of the page. Always whole lines. */
export interface Block { kind: BlockKind; from: number; to: number; node: SyntaxNode }

const KIND: Record<string, BlockKind> = {
  Paragraph: 'paragraph', BulletList: 'list', OrderedList: 'list', FencedCode: 'code', CodeBlock: 'code', Blockquote: 'quote',
  Table: 'table', HorizontalRule: 'divider', HTMLBlock: 'html', CommentBlock: 'html', ProcessingInstructionBlock: 'html',
  BlockMath: 'math', LinkReference: 'reference', FrontMatter: 'frontmatter',
}

const count = (s: string, re: RegExp) => (s.match(re) ?? []).length

export function topBlocks(state: EditorState): Block[] {
  const out: Block[] = []
  let depth = 0
  for (let n = treeOf(state).topNode.firstChild; n; n = n.nextSibling) {
    const kind = n.name.includes('Heading') ? 'heading' : KIND[n.name]
    if (!kind) continue
    const from = state.doc.lineAt(n.from).from
    let last = state.doc.lineAt(n.to)
    if (last.from === n.to && last.number > 1 && n.to > n.from) last = state.doc.line(last.number - 1)
    const text = kind === 'html' ? state.sliceDoc(n.from, n.to) : ''
    const change = count(text, /<details\b/gi) - count(text, /<\/details>/gi)
    if (depth > 0) {
      out[out.length - 1].to = last.to
      depth = Math.max(0, depth + change)
      continue
    }
    if (change > 0) depth = change
    out.push({ kind: change > 0 ? 'toggle' : kind, from, to: last.to, node: n })
  }
  return out
}

export function blockAt(state: EditorState, pos: number): Block | null {
  const line = state.doc.lineAt(pos)
  const top = topBlocks(state).find((b) => b.from <= line.from && line.to <= b.to)
  if (!top) return null
  if (top.kind === 'list' || top.kind === 'quote' || top.kind === 'toggle') {
    const item = isBlank(state, line) ? null : itemAt(state, line.from)
    if (item) return { kind: 'item', from: state.doc.lineAt(item.from).from, to: state.doc.lineAt(item.to).to, node: item }
  }
  return top
}

export const siblings = (state: EditorState, b: Block): Block[] =>
  b.kind === 'item'
    ? itemsOf(b.node.parent!).map((n) => ({ kind: 'item', from: state.doc.lineAt(n.from).from, to: state.doc.lineAt(n.to).to, node: n }))
    : topBlocks(state).filter((x) => x.kind !== 'frontmatter')

const base = { annotations: exact.of(true), scrollIntoView: true }

/** Move a block to a gap between its siblings: 0 is before the first. */
export function moveBlock(state: EditorState, block: Block, gap: number): TransactionSpec | null {
  const sibs = siblings(state, block)
  const i = sibs.findIndex((s) => s.from === block.from)
  if (i < 0 || gap === i || gap === i + 1 || gap < 0 || gap > sibs.length) return null
  const lo = Math.min(i, gap), hi = Math.max(i + 1, gap)
  const region = sibs.slice(lo, hi)
  const seps = region.slice(1).map((s, k) => state.sliceDoc(region[k].to, s.from))
  const order = region.slice()
  const [moved] = order.splice(i - lo, 1)
  order.splice(gap > i ? order.length : 0, 0, moved)
  const list = block.kind === 'item' ? block.node.parent! : null
  const ordered = list && counts(state, list)
  const first = ordered ? numberOf(state, sibs[lo].node) : 0

  let text = '', at = 0
  order.forEach((b, k) => {
    if (k) {
      const sep = seps[k - 1]
      const fuses = block.kind !== 'item' && !/\n[ \t]*\n/.test(sep) && order[k - 1].kind !== 'heading'
      text += fuses ? '\n\n' : sep
    }
    let body = state.sliceDoc(b.from, b.to)
    if (b === moved) at = text.length
    if (ordered) body = body.replace(/^([ \t>]*)\d+/, `$1${first + k}`)
    text += body
  })
  const from = region[0].from
  const old = state.sliceDoc(from, region[region.length - 1].to)
  const head = state.selection.main.head
  const offset = head >= block.from && head <= block.to ? head - block.from : block.to - block.from
  return {
    ...base,
    changes: minimalChanges(old, text).map((c) => ({ from: c.from + from, to: c.to + from, insert: c.insert })),
    selection: { anchor: from + at + offset },
    userEvent: 'move',
  }
}

export function nudgeBlock(state: EditorState, dir: -1 | 1): TransactionSpec | null {
  const block = blockAt(state, state.selection.main.head)
  if (!block) return null
  const i = siblings(state, block).findIndex((s) => s.from === block.from)
  return i < 0 ? null : moveBlock(state, block, dir < 0 ? i - 1 : i + 2)
}

export function deleteBlock(state: EditorState, block: Block): TransactionSpec {
  const sibs = siblings(state, block)
  const i = sibs.findIndex((s) => s.from === block.from)
  const next = sibs[i + 1], prev = sibs[i - 1]
  let from = block.from, to = block.to
  if (next) to = next.from
  else if (prev) from = prev.to
  else if (block.kind === 'item' && from > 0) from -= 1
  const rest = block.kind === 'item' && isOrdered(block.node)
    ? renumber(state, block.node.parent!, i + 1, numberOf(state, block.node)) : []
  const anchor = next ? lineStart(state, state.doc.lineAt(next.from)).pos - (to - from) : from
  return { ...base, changes: [{ from, to }, ...rest], selection: { anchor: Math.max(0, anchor) }, userEvent: 'delete' }
}

export function duplicateBlock(state: EditorState, block: Block): TransactionSpec {
  const item = block.kind === 'item'
  const sep = item && !isLoose(state, block.node.parent!) ? '\n' : '\n\n'
  let body = state.sliceDoc(block.from, block.to)
  const rest = []
  if (item && counts(state, block.node.parent!)) {
    const n = numberOf(state, block.node)
    body = body.replace(/^([ \t>]*)\d+/, `$1${n + 1}`)
    rest.push(...renumber(state, block.node.parent!, itemIndex(block.node) + 1, n + 2))
  }
  return { ...base, changes: [{ from: block.to, insert: sep + body }, ...rest], selection: { anchor: block.to + sep.length + body.length }, userEvent: 'input' }
}

/* ---------- turning one kind into another ---------- */

const CALLOUT = /^\[!\w+\]\s*$/
const HEAD: Partial<Record<TurnKind, string>> = { h1: '# ', h2: '## ', h3: '### ', h4: '#### ' }

function plainLines(state: EditorState, b: Block): string[] | null {
  const lines = state.sliceDoc(b.from, b.to).split('\n')
  switch (b.kind) {
    case 'paragraph': return lines.map((l) => l.trimStart())
    case 'heading':
      return b.node.name.startsWith('Setext') ? lines.slice(0, -1) : [lines[0].replace(/^\s*#{1,6}[ \t]*/, '').replace(/[ \t]+#+[ \t]*$/, '')]
    case 'quote': {
      const inner = lines.map((l) => l.replace(/^[ \t]*> ?/, ''))
      return CALLOUT.test(inner[0]) ? inner.slice(1) : inner
    }
    case 'code':
      if (b.node.name === 'CodeBlock') return lines.map((l) => l.replace(/^( {4}|\t)/, ''))
      return lines.slice(1, b.node.getChildren('CodeMark').length > 1 ? -1 : undefined)
    case 'item': {
      const line = state.doc.lineAt(b.from)
      const start = lineStart(state, line)
      const mark = start.parts.find((p) => p.type === 'list' && p.mark === b.node.from)!
      const col = mark.to - line.from
      return [line.text.slice(start.pos - line.from), ...lines.slice(1).map((l) => l.replace(new RegExp(`^[ \\t>]{0,${col}}`), ''))]
    }
    default: return null
  }
}

function build(kind: TurnKind, lines: string[]): string {
  const hang = (mark: string, pad: string) => lines.map((l, i) => (i === 0 ? mark + l : l && pad + l)).join('\n')
  const quote = (ls: string[]) => ls.map((l) => (l ? '> ' + l : '>')).join('\n')
  switch (kind) {
    case 'text': return lines.join('\n')
    case 'bullet': return hang('- ', '  ')
    case 'number': return hang('1. ', '   ')
    case 'todo': return hang('- [ ] ', '  ')
    case 'quote': return quote(lines)
    case 'callout': return '> [!NOTE]\n' + quote(lines)
    case 'code': {
      const ticks = Math.max(3, ...lines.map((l) => (/^\s*(`{3,})/.exec(l)?.[1].length ?? 0) + 1))
      return '`'.repeat(ticks) + '\n' + lines.join('\n') + '\n' + '`'.repeat(ticks)
    }
    default: {
      const gap = lines.findIndex((l) => !l.trim())
      const head = gap > 0 ? lines.slice(0, gap) : lines
      return HEAD[kind] + head.map((l) => l.replace(/(\\| {2,})$/, '').trim()).join(' ').trim() + (gap > 0 ? '\n' + lines.slice(gap).join('\n') : '')
    }
  }
}

interface Edit { from: number; to: number; insert: string }

/** Give an item a new marker, shifting its children when the width changes. */
function remark(state: EditorState, item: SyntaxNode, mark: string): Edit[] {
  const line = state.doc.lineAt(item.from)
  const parts = lineStart(state, line).parts
  const i = parts.findIndex((p) => p.type === 'list' && p.mark === item.from)
  const task = parts[i + 1]?.type === 'task' ? parts[i + 1] : null
  const width = parts[i].to - item.from
  const next = mark.replace(/\[ \] $/, '')
  const keepBox = task && mark.endsWith('[ ] ')
  const edits: Edit[] = [{ from: item.from, to: task && !keepBox ? task.to : parts[i].to, insert: keepBox ? next : mark }]
  const shift = next.length - width
  if (shift) {
    for (let l = line; l.to < item.to; ) {
      l = state.doc.line(l.number + 1)
      const at = l.from + (item.from - line.from)
      if (l.length > item.from - line.from) edits.push(shift > 0 ? { from: at, to: at, insert: ' '.repeat(shift) } : { from: at, to: at - shift, insert: '' })
    }
  }
  return edits
}

function turnOne(state: EditorState, b: Block, kind: TurnKind): Edit[] {
  if (b.kind === 'item' && (kind === 'bullet' || kind === 'number' || kind === 'todo')) {
    if (isOrdered(b.node) === (kind === 'number')) {
      const mark = kind === 'number' ? markOf(state, b.node).text + ' ' : '- '
      return remark(state, b.node, kind === 'todo' ? mark + '[ ] ' : mark)
    }
    return itemsOf(b.node.parent!).flatMap((it, i) => remark(state, it, kind === 'number' ? `${i + 1}. ` : kind === 'todo' ? '- [ ] ' : '- '))
  }
  const lines = plainLines(state, b)
  if (!lines) return []
  let from = b.from, text = build(kind, lines)
  if (b.kind === 'item') {
    const outer = ancestor(b.node.parent, 'ListItem')
    const pad = state.sliceDoc(b.from, b.node.from)
    from = b.node.from
    text = text.split('\n').join('\n' + pad)
    const sibs = siblings(state, b)
    const i = sibs.findIndex((s) => s.from === b.from)
    if ((i > 0 || outer) && !isBlank(state, state.doc.line(state.doc.lineAt(b.from).number - 1))) {
      const gap = pad.trimEnd() + '\n' + pad
      text = gap + text
      from = b.from
    }
    const last = state.doc.lineAt(b.to)
    if (last.number < state.doc.lines && !isBlank(state, state.doc.line(last.number + 1))) text += '\n' + pad.trimEnd()
  }
  return [{ from, to: b.to, insert: text }]
}

/** Every block the selection touches. */
export function selectedBlocks(state: EditorState): Block[] {
  const { from, to } = state.selection.main
  const out: Block[] = []
  for (let l = state.doc.lineAt(from); ; l = state.doc.line(l.number + 1)) {
    const b = blockAt(state, l.from)
    if (b && !out.some((o) => o.from <= b.from && b.to <= o.to)) out.push(b)
    if (l.to >= to || l.number === state.doc.lines) return out
  }
}

export function turnInto(state: EditorState, kind: TurnKind): TransactionSpec | null {
  const blocks = selectedBlocks(state)
  const { from, to } = state.selection.main
  if (!blocks.length) {
    const line = state.doc.lineAt(from)
    const insert = build(kind, [''])
    return { ...base, changes: { from: line.from, to: line.to, insert }, selection: { anchor: line.from + (kind === 'code' ? 4 : insert.length) }, userEvent: 'format' }
  }
  const seen = new Set<number>()
  const edits = blocks.flatMap((b) => turnOne(state, b, kind)).filter((e) => !seen.has(e.from) && seen.add(e.from))
  if (!edits.length) return null
  const set = state.changes(edits)
  const next = set.apply(state.doc)
  // Keep the cursor on the same letter by counting back from the end of the block.
  const place = (pos: number) => {
    const b = blocks.findLast((x) => x.from <= pos) ?? blocks[0]
    if (b.kind === 'item' && edits.length > 1) return set.mapPos(pos, 1)
    const tail = kind === 'code' ? 4 : 0
    const was = b.kind === 'code' && b.node.name === 'FencedCode' ? 4 : 0
    const end = set.mapPos(b.to, 1)
    return Math.min(next.length, Math.max(set.mapPos(b.from, -1), end - tail - Math.max(0, b.to - pos - was)))
  }
  return { ...base, changes: set, selection: EditorSelection.single(place(from), place(to)), userEvent: 'format' }
}

/** What kind the block under the cursor is, in the words of the "turn into" menu. */
export function turnKindAt(state: EditorState): TurnKind | null {
  const b = blockAt(state, state.selection.main.head)
  if (!b) return 'text'
  switch (b.kind) {
    case 'paragraph': return 'text'
    case 'heading': return (`h${Math.min(4, +b.node.name.slice(-1))}`) as TurnKind
    case 'quote': return CALLOUT.test(plainFirst(state, b)) ? 'callout' : 'quote'
    case 'code': return 'code'
    case 'item': return isOrdered(b.node) ? 'number' : lineStart(state, state.doc.lineAt(b.from)).parts.some((p) => p.type === 'task') ? 'todo' : 'bullet'
    default: return null
  }
}
const plainFirst = (state: EditorState, b: Block) => state.doc.lineAt(b.from).text.replace(/^[ \t]*> ?/, '')

/** Insert a new block at the cursor. "‸" in the text marks where the cursor goes. */
export function insertBlock(state: EditorState, template: string): TransactionSpec {
  const line = state.doc.lineAt(state.selection.main.head)
  const start = lineStart(state, line)
  const blank = start.pos >= line.to && !start.parts.some((p) => p.type === 'list' || p.type === 'task' || p.type === 'heading')
  const quote = start.parts.filter((p) => p.type === 'quote').map((p) => state.sliceDoc(p.from, p.to)).join('')
  const block = blank ? null : blockAt(state, line.from)
  const top = block?.kind === 'item' ? topBlocks(state).find((b) => b.from <= block.from && block.to <= b.to)! : block
  const from = blank ? line.from : top ? top.to : line.to
  const to = blank ? line.to : from
  const endLine = state.doc.lineAt(to)
  const gap = '\n' + quote.trimEnd() + '\n'
  const before = blank ? (line.number > 1 && !isBlank(state, state.doc.line(line.number - 1)) ? quote.trimEnd() + '\n' : '') : gap
  const after = endLine.number < state.doc.lines && !isBlank(state, state.doc.line(endLine.number + 1)) ? '\n' + quote.trimEnd() : ''
  const body = template.split('\n').map((l) => (quote + l).replace(/[ \t]+$/, (s) => (l.endsWith('‸') ? s : ''))).join('\n')
  const insert = before + body + after
  const cursor = insert.indexOf('‸')
  const clean = insert.replace('‸', '')
  return { ...base, changes: { from, to, insert: clean }, selection: { anchor: from + (cursor < 0 ? clean.length : cursor) }, userEvent: 'input' }
}
