import { readFileSync } from 'node:fs'
import { EditorState } from '@codemirror/state'
import type { DecorationSet } from '@codemirror/view'
import { expect, test } from 'vitest'
import { mdthisLanguage, treeOf } from '../src/editor/language'
import { draw, drawn, liveView, partial } from '../src/editor/live'

const show = (set: DecorationSet) => {
  const out: string[] = []
  set.between(0, 1e9, (from, to, d) => {
    const { widget, class: cls, attributes, block, side } = d.spec
    out.push(JSON.stringify([from, to, cls, attributes, block, side, widget?.constructor.name, widget && Object.values(widget).filter((v) => typeof v !== 'function')]))
  })
  return out.sort()
}

test('typing redraws one block and gives the same page as redrawing everything', () => {
  const doc = readFileSync('../testdata/tour.md', 'utf8').replace(/\r\n/g, '\n')
  let seed = 7
  const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const bits = ['a', ' ', 'word', '*', '`', '$', '<', '#', '- ', '> ', '|', '[', '](x)', '\\', '&amp;', '!', '**b**', '\n', '~~~', '1. ']
  let quick = 0
  for (let round = 0; round < 40; round++) {
    let state = EditorState.create({ doc, extensions: [mdthisLanguage(), liveView] })
    state.field(drawn)
    for (let i = 0; i < 25; i++) {
      const at = rnd(state.doc.length + 1), del = rnd(4) ? 0 : Math.min(rnd(3), state.doc.length - at)
      state = state.update({ changes: { from: at, to: at + del, insert: del ? '' : bits[rnd(rnd(2) ? 3 : bits.length)] }, selection: { anchor: at } }).state
      const after = state.update({ changes: { from: at, insert: 'z' }, selection: { anchor: at + 1 } })
      treeOf(after.state)
      if (partial(state.field(drawn), after)) quick++
      state = after.state
      const got = state.field(drawn), want = draw(state)
      expect(show(got.deco)).toEqual(show(want.deco))
      expect(show(got.atoms)).toEqual(show(want.atoms))
      expect([...got.closed].sort()).toEqual([...want.closed].sort())
      expect([...got.joined].sort()).toEqual([...want.joined].sort())
      expect([...got.inside].sort()).toEqual([...want.inside].sort())
      expect(got.key).toBe(want.key)
    }
  }
  // The quick way has to be the usual one, or this test proves nothing.
  expect(quick).toBeGreaterThan(300)
}, 40000)
