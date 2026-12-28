import { expect, test } from 'vitest'
import { reviewChanges } from '../src/core/review'

const undo = (a: string, b: string, i = 0) => {
  const u = reviewChanges(a, b)[i].undo
  return b.slice(0, u.from) + u.insert + b.slice(u.to)
}

test('a change is shown as its whole block, with only the words marked', () => {
  const [c, ...rest] = reviewChanges('# T\n\n## Setup\n\none old\nline\n', '# T\n\n## Setup\n\none new\nline\n')
  expect(rest).toEqual([])
  expect([c.section, c.line, c.old.text, c.now.text]).toEqual(['Setup', 5, 'one old\nline', 'one new\nline'])
  expect(c.now.text.slice(c.now.marks[0].from, c.now.marks[0].to)).toBe('new')
})
test('two edits in one paragraph are one change', () => {
  expect(reviewChanges('a\nb\nc\n', 'A\nb\nC\n')).toHaveLength(1)
  expect(reviewChanges('a\n\nb\n\nc\n', 'A\n\nb\n\nC\n')).toHaveLength(2)
})
test('undoing any single change restores the text', () => {
  const cases = [
    ['a\nb\nc', 'a\nX\nc'], ['a\n\nb', 'a\n\nb\n\nc'], ['a\n\nb\n\nc', 'a\n\nb'], ['a\n\nb\n', 'b\n'], ['b\n', 'a\n\nb\n'],
    ['a\nb\nc', 'A\nb\nC'], ['', 'x'], ['x', ''], ['a\n', 'a'], ['a', 'a\n'], ['a\nb', 'a\nc\nd'], ['a\nc\nd', 'a\nb'], ['a\nb\n', 'a\n'],
  ]
  for (const [a, b] of cases) expect(undo(a, b), JSON.stringify([a, b])).toBe(a)
})
