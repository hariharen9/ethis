import type { EditorState } from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'

export interface Edit { from: number; to?: number; insert?: string }

export const itemsOf = (list: SyntaxNode) => list.getChildren('ListItem')
export const isOrdered = (item: SyntaxNode) => item.parent!.name === 'OrderedList'
export const markOf = (state: EditorState, item: SyntaxNode) => {
  const m = item.getChild('ListMark')!
  return { from: m.from, to: m.to, text: state.sliceDoc(m.from, m.to) }
}
export const numberOf = (state: EditorState, item: SyntaxNode) => parseInt(markOf(state, item).text)

/** Whether a numbered list counts up. Lists written "1. 1. 1." do not, and are left that way. */
export function counts(state: EditorState, list: SyntaxNode): boolean {
  const n = itemsOf(list).slice(0, 2).map((i) => numberOf(state, i))
  return list.name === 'OrderedList' && (n.length < 2 || n[1] === n[0] + 1)
}

/** Renumber the items of a counting list from `index`, starting at `start`. */
export function renumber(state: EditorState, list: SyntaxNode, index: number, start: number): Edit[] {
  if (!counts(state, list)) return []
  return itemsOf(list).slice(index).flatMap((item, i) => {
    const m = markOf(state, item)
    const text = `${start + i}${m.text.slice(-1)}`
    return text === m.text ? [] : [{ from: m.from, to: m.to, insert: text }]
  })
}

export const itemIndex = (item: SyntaxNode) => itemsOf(item.parent!).findIndex((i) => i.from === item.from)
/** Blank lines between items. */
export function isLoose(state: EditorState, list: SyntaxNode): boolean {
  const items = itemsOf(list)
  return items.some((it, i) => i > 0 && /\n[ \t>]*\n/.test(state.sliceDoc(items[i - 1].to, it.from)))
}
