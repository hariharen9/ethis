import { describe, expect, test } from 'vitest'
import { mk, spec } from './helpers'
import { blockAt, topBlocks, moveBlock, nudgeBlock, turnInto, deleteBlock, duplicateBlock } from '../src/editor/blocks'

const doc = '# T\n\none\n\n- a\n- b\n\n```\nx\n```\n'
const kinds = (s: string) => topBlocks(mk(s)).map((b) => b.kind)

describe('finding blocks', () => {
  test('lists the blocks of a page', () => {
    expect(kinds(doc)).toEqual(['heading', 'paragraph', 'list', 'code'])
  })
  test('a toggle is one block, including what is inside', () => {
    expect(kinds('a\n\n<details>\n<summary>S</summary>\n\nx\n\ny\n\n</details>\n\nb')).toEqual(['paragraph', 'toggle', 'paragraph'])
  })
  test('inside a list the block is the item', () => {
    const b = blockAt(mk('- a\n- b\n  - c‸'), 11)!
    expect([b.kind, b.from, b.to]).toEqual(['item', 8, 13])
  })
})

describe('moving blocks', () => {
  const move = (s: string, from: number, to: number) => spec(s + '‸', (st) => moveBlock(st, topBlocks(st)[from], to))!.replace('‸', '')
  test('up and down, blank lines staying put', () => {
    expect(move('a\n\nb\n\nc', 2, 0)).toBe('c\n\na\n\nb')
    expect(move('a\n\nb\n\nc', 0, 2)).toBe('b\n\na\n\nc')
    expect(move('a\n\nb\n\nc', 0, 3)).toBe('b\n\nc\n\na')
  })
  test('blocks that sat on touching lines do not fuse', () => {
    expect(move('# T\na\n\nb', 2, 1)).toBe('# T\nb\n\na')
    expect(move('```\nx\n```\na\n\nb', 0, 2)).toBe('a\n\n```\nx\n```\n\nb')
  })
  test('list items move within their list and are renumbered', () => {
    expect(spec('1. a\n2. b\n3. c‸', (s) => nudgeBlock(s, -1))).toBe('1. a\n2. c‸\n3. b')
  })
  test('nudging past the edge does nothing', () => {
    expect(spec('a‸\n\nb', (s) => nudgeBlock(s, -1))).toBeNull()
  })
})

describe('turning a block into another kind', () => {
  const turn = (s: string, k: any) => spec(s, (st) => turnInto(st, k))!.replace('‸', '')
  test('text to and from headings', () => {
    expect(turn('a‸', 'h2')).toBe('## a')
    expect(turn('## a‸', 'h1')).toBe('# a')
    expect(turn('## a‸', 'text')).toBe('a')
    expect(turn('T‸\n===', 'h2')).toBe('## T')
  })
  test('a wrapped paragraph becomes a one-line heading', () => {
    expect(turn('a‸\nb', 'h1')).toBe('# a b')
  })
  test('lists', () => {
    expect(turn('a‸', 'bullet')).toBe('- a')
    expect(turn('- a‸\n- b', 'number')).toBe('1. a\n2. b')
    expect(turn('- a‸\n- b', 'todo')).toBe('- [ ] a\n- b')
    expect(turn('- [x] a‸', 'bullet')).toBe('- a')
    expect(turn('- a\n- b‸', 'h2')).toBe('- a\n\n## b')
  })
  test('quotes, callouts and code', () => {
    expect(turn('a‸\nb', 'quote')).toBe('> a\n> b')
    expect(turn('> a‸', 'text')).toBe('a')
    expect(turn('a‸', 'callout')).toBe('> [!NOTE]\n> a')
    expect(turn('> [!TIP]\n> a‸', 'quote')).toBe('> a')
    expect(turn('a‸', 'code')).toBe('```\na\n```')
    expect(turn('```js\na‸\n```', 'text')).toBe('a')
  })
})

test('deleting a block takes one gap with it', () => {
  expect(spec('a\n\nb‸\n\nc', (s) => deleteBlock(s, blockAt(s, 3)!))!.replace('‸', '')).toBe('a\n\nc')
  expect(spec('a\n\nb‸\n', (s) => deleteBlock(s, blockAt(s, 3)!))!.replace('‸', '')).toBe('a\n')
  expect(spec('- a\n- b‸\n- c', (s) => deleteBlock(s, blockAt(s, 6)!))!.replace('‸', '')).toBe('- a\n- c')
})
test('duplicating a block', () => {
  expect(spec('a‸\n\nb', (s) => duplicateBlock(s, blockAt(s, 0)!))!.replace('‸', '')).toBe('a\n\na\n\nb')
  expect(spec('- a‸\n- b', (s) => duplicateBlock(s, blockAt(s, 2)!))!.replace('‸', '')).toBe('- a\n- a\n- b')
})
