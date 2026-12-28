import { EditorSelection, EditorState, type Transaction, type TransactionSpec } from '@codemirror/state'
import { mdthisLanguage } from '../src/editor/language'
import { protectMarks, pendingMarks } from '../src/editor/inline'

/** "‸" is the cursor; "«" and "»" are the two ends of a selection. */
export function mk(marked: string, extra: any[] = []): EditorState {
  const cursor = marked.indexOf('‸')
  let a = marked.indexOf('«'), h = marked.indexOf('»')
  const doc = marked.replace(/[‸«»]/g, '')
  if (cursor >= 0) a = h = cursor
  else if (a >= 0) h -= 1
  return EditorState.create({
    doc,
    selection: EditorSelection.single(Math.max(a, 0), Math.max(h, 0)),
    extensions: [mdthisLanguage(), pendingMarks, protectMarks, ...extra],
  })
}

export function show(state: EditorState): string {
  const { from, to, empty } = state.selection.main
  const s = state.doc.toString()
  return empty ? s.slice(0, from) + '‸' + s.slice(from) : s.slice(0, from) + '«' + s.slice(from, to) + '»' + s.slice(to)
}

type Cmd = (t: { state: EditorState; dispatch: (tr: Transaction) => void }) => boolean
export function run(state: EditorState, ...cmds: Cmd[]): EditorState {
  for (const cmd of cmds) cmd({ state, dispatch: (tr) => (state = tr.state) })
  return state
}
export const after = (marked: string, ...cmds: Cmd[]) => show(run(mk(marked), ...cmds))
export const spec = (marked: string, f: (s: EditorState) => TransactionSpec | null) => {
  const s = mk(marked)
  const t = f(s)
  return t ? show(s.update(t).state) : null
}
