import { expect, test } from 'vitest'
import { merge3, lineHunks, minimalChanges, wordDiff } from '../src/core/merge'

const apply = (s: string, ch: { from: number; to: number; insert: string }[]) =>
  [...ch].sort((a, b) => b.from - a.from).reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), s)

test('edits in different places merge', () => {
  expect(merge3('a\nb\nc\nd\ne\n', 'A\nb\nc\nd\ne\n', 'a\nb\nc\nd\nE\n')).toBe('A\nb\nc\nd\nE\n')
})

test('the same edit on both sides merges to one', () => {
  expect(merge3('a\nb\n', 'a\nX\n', 'a\nX\n')).toBe('a\nX\n')
})

test('overlapping edits do not merge', () => {
  expect(merge3('a\nb\nc\n', 'a\nmine\nc\n', 'a\ntheirs\nc\n')).toBeNull()
})

test('hunks report the line ranges that differ', () => {
  expect(lineHunks('a\nb\nc\nd', 'a\nB\nc\nd\ne')).toEqual([
    { aFrom: 1, aTo: 2, bFrom: 1, bTo: 2 },
    { aFrom: 4, aTo: 4, bFrom: 4, bTo: 5 },
  ])
})

test('minimal changes turn one text into the other', () => {
  const cases = [
    ['a\nb\nc', 'a\nc'], ['a\nb', 'a\nb\nc'], ['', 'x\ny'], ['x\ny', ''], ['a\nb\nc\n', 'z\na\nB\nc\n'],
    ['a', 'b\na'], ['a\nb', 'b'], ['a\n', 'a'],
  ]
  for (const [a, b] of cases) expect(apply(a, minimalChanges(a, b))).toBe(b)
})

test('minimal changes leave untouched lines alone', () => {
  const ch = minimalChanges('one\ntwo\nthree\n', 'one\n2\nthree\n')
  expect(ch).toEqual([{ from: 4, to: 8, insert: '2\n' }])
})

test('word diff gives ranges on each side', () => {
  expect(wordDiff('the old cat', 'the new cat')).toEqual({ removed: [{ from: 4, to: 7 }], added: [{ from: 4, to: 7 }] })
})
