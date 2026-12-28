import { readFileSync } from 'node:fs'
import { EditorState, type StateCommand } from '@codemirror/state'
import { expect, test } from 'vitest'
import { moveBlock, topBlocks, turnInto, type TurnKind } from '../src/editor/blocks'
import { deleteBack, deleteForward, enter, indent, outdent, softEnter } from '../src/editor/commands'
import { toggleMark, type Mark } from '../src/editor/inline'
import { mdthisLanguage } from '../src/editor/language'
import { drawn, liveView } from '../src/editor/live'

// Whatever someone does in one block, every line of the blocks further away must survive exactly.
test('random commands never crash and never touch distant lines', () => {
  const doc = readFileSync('../testdata/tour.md', 'utf8').replace(/\r\n/g, '\n')
  let seed = 11
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const commands: StateCommand[] = [enter, softEnter, deleteBack, deleteForward, indent, outdent]
  const marks: Mark[] = ['strong', 'em', 'strike', 'code']
  const kinds: TurnKind[] = ['text', 'h1', 'h2', 'bullet', 'number', 'todo', 'quote', 'callout', 'code']
  let changed = 0
  for (let i = 0; i < 1500; i++) {
    let state = EditorState.create({ doc, extensions: [mdthisLanguage(), liveView] })
    const blocks = topBlocks(state)
    const b = rnd(blocks.length)
    const at = blocks[b].from + rnd(blocks[b].to - blocks[b].from + 1)
    const head = rnd(3) ? at : Math.min(blocks[b].to, at + rnd(12))
    state = state.update({ selection: { anchor: at, head } }).state
    const kind = rnd(8)
    const what = kind < 6 ? commands[kind].name : kind === 6 ? 'mark' : 'turn'
    if (kind < 7) (commands[kind] ?? toggleMark(marks[rnd(marks.length)]))({ state, dispatch: (tr) => { state = tr.state } })
    else {
      const spec = turnInto(state, kinds[rnd(kinds.length)])
      if (spec) state = state.update(spec).state
    }
    state.field(drawn)
    const now = state.doc.toString()
    if (now !== doc) changed++
    const before = doc.slice(0, blocks[Math.max(0, b - 1)].from), after = doc.slice(blocks[Math.min(blocks.length - 1, b + 1)].to)
    if (b > 0) expect(now.startsWith(before), `${what} at ${at} changed text above`).toBe(true)
    if (b < blocks.length - 1) expect(now.endsWith(after), `${what} at ${at} changed text below`).toBe(true)
  }
  expect(changed).toBeGreaterThan(700)
}, 40000)

test('moving blocks keeps every line', () => {
  const doc = readFileSync('../testdata/tour.md', 'utf8').replace(/\r\n/g, '\n')
  const sorted = (s: string) => s.split('\n').filter((l) => l.trim()).sort()
  const start = EditorState.create({ doc, extensions: [mdthisLanguage(), liveView] })
  const n = topBlocks(start).length
  for (let a = 0; a < n; a++) for (let to = 0; to <= n; to += 3) {
    const spec = moveBlock(start, topBlocks(start)[a], to)
    if (spec) expect(sorted(start.update(spec).state.doc.toString())).toEqual(sorted(doc))
  }
})
