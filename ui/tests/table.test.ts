import { describe, expect, test } from 'vitest'
import * as T from '../src/core/table'

const apply = (s: string, ch: T.Change[]) =>
  [...ch].sort((a, b) => b.from - a.from).reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), s)
const parse = (s: string) => T.parseTable(s)!
const set = (s: string, r: number, c: number, v: string) => apply(s, T.editCell(s, parse(s), r, c, v))
const values = (s: string) => parse(s).rows.map((r) => r.cells.map((c) => T.cellValue(s, c)))

const plain = '| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |'

describe('reading', () => {
  test('cells, with and without outer pipes', () => {
    expect(values(plain)).toEqual([['a', 'b'], ['1', '2'], ['3', '4']])
    expect(values('a | b\n--|--\n1 | 2')).toEqual([['a', 'b'], ['1', '2']])
  })
  test('empty cells keep their place', () => {
    expect(values('| a | b | c |\n|--|--|--|\n| | x ||')).toEqual([['a', 'b', 'c'], ['', 'x', '']])
  })
  test('escaped pipes belong to the cell', () => {
    expect(values('| a |\n|---|\n| x \\| y |')).toEqual([['a'], ['x | y']])
  })
  test('alignment', () => {
    expect(parse('|a|b|c|d|\n|:--|--:|:-:|---|').aligns).toEqual(['left', 'right', 'center', null])
  })
  test('rows inside a quote', () => {
    expect(values('| a | b |\n> |---|---|\n> | 1 | 2 |')).toEqual([['a', 'b'], ['1', '2']])
  })
  test('text without a delimiter row is not a table', () => {
    expect(T.parseTable('| a | b |\n| 1 | 2 |')).toBeNull()
  })
})

describe('editing a cell', () => {
  test('changes only that row', () => {
    expect(set(plain, 1, 1, 'two')).toBe('| a | b |\n|---|---|\n| 1 | two |\n| 3 | 4 |')
  })
  test('uses up spare padding so aligned tables stay aligned', () => {
    const s = '| name     | x |\n|----------|---|\n| ab       | 1 |'
    expect(set(s, 1, 0, 'abcd')).toBe('| name     | x |\n|----------|---|\n| abcd     | 1 |')
    expect(set(s, 1, 0, 'a')).toBe('| name     | x |\n|----------|---|\n| a        | 1 |')
    expect(set(s, 1, 0, 'abcdefghijk')).toBe('| name     | x |\n|----------|---|\n| abcdefghijk | 1 |')
  })
  test('does not add padding a compact table never had', () => {
    expect(set('|a|b|\n|-|-|\n|1|2|', 1, 0, '10')).toBe('|a|b|\n|-|-|\n|10|2|')
    expect(set('|a|b|\n|-|-|\n|100|2|', 1, 0, '1')).toBe('|a|b|\n|-|-|\n|1|2|')
  })
  test('escapes pipes and turns line breaks into <br>', () => {
    expect(set(plain, 1, 0, 'x|y\nz')).toContain('| x\\|y<br>z | 2 |')
  })
  test('fills an empty cell', () => {
    expect(set('| a | b |\n|---|---|\n| 1 | |', 1, 1, 'x')).toBe('| a | b |\n|---|---|\n| 1 | x |')
    expect(set('| a | b |\n|---|---|\n| 1 ||', 1, 1, 'x')).toBe('| a | b |\n|---|---|\n| 1 | x |')
  })
  test('adds cells a short row is missing', () => {
    expect(set('| a | b | c |\n|---|---|---|\n| 1 |', 1, 2, 'x')).toBe('| a | b | c |\n|---|---|---|\n| 1 |  | x |')
  })
  test('a backslash at the end of a cell does not swallow the next one', () => {
    for (const s of ['|a|b|\n|-|-|\n|aa|bb|', 'a|b\n-|-\naa|bb']) {
      expect(values(set(s, 1, 0, 'aa\\'))[1]).toEqual(['aa\\', 'bb'])
      const last = set(s, 1, 1, 'bb\\')
      expect(values(last)[1]).toEqual(['aa', 'bb\\'])
      expect(values(apply(last, T.moveColumn(last, parse(last), 1, 0)))[1]).toEqual(['bb\\', 'aa'])
      expect(values(apply(last, T.insertColumn(last, parse(last), 1)))[1]).toEqual(['aa', 'bb\\', ''])
    }
  })
  test('setting the same value changes nothing', () => {
    expect(T.editCell(plain, parse(plain), 1, 0, '1')).toEqual([])
  })
})

describe('changing shape', () => {
  test('add a row after another', () => {
    expect(apply(plain, T.insertRow(plain, parse(plain), 1))).toBe('| a | b |\n|---|---|\n| 1 | 2 |\n|   |   |\n| 3 | 4 |')
    expect(apply(plain, T.insertRow(plain, parse(plain), 0))).toBe('| a | b |\n|---|---|\n|   |   |\n| 1 | 2 |\n| 3 | 4 |')
  })
  test('a row added inside a quote keeps the quote mark', () => {
    const s = '| a |\n> |---|\n> | 1 |'
    expect(apply(s, T.insertRow(s, parse(s), 1))).toBe('| a |\n> |---|\n> | 1 |\n> |   |')
  })
  test('delete a row, but never the header', () => {
    expect(apply(plain, T.deleteRow(plain, parse(plain), 2))).toBe('| a | b |\n|---|---|\n| 1 | 2 |')
    expect(T.deleteRow(plain, parse(plain), 0)).toEqual([])
  })
  test('move a row', () => {
    expect(apply(plain, T.moveRow(plain, parse(plain), 2, 1))).toBe('| a | b |\n|---|---|\n| 3 | 4 |\n| 1 | 2 |')
  })
  test('add and delete a column', () => {
    const wide = apply(plain, T.insertColumn(plain, parse(plain), 0))
    expect(values(wide)).toEqual([['a', '', 'b'], ['1', '', '2'], ['3', '', '4']])
    expect(values(apply(plain, T.deleteColumn(plain, parse(plain), 0)))).toEqual([['b'], ['2'], ['4']])
    const bare = 'a | b\n--|--\n1 | 2'
    expect(values(apply(bare, T.insertColumn(bare, parse(bare), 1)))).toEqual([['a', 'b', ''], ['1', '2', '']])
  })
  test('move a column', () => {
    const s = '|a|b|\n|:-|-:|\n|1|2|'
    expect(apply(s, T.moveColumn(s, parse(s), 0, 1))).toBe('|b|a|\n|-:|:-|\n|2|1|')
  })
  test('set alignment changes only the delimiter row', () => {
    expect(apply(plain, T.setAlign(plain, parse(plain), 1, 'center'))).toBe('| a | b |\n|---|:-:|\n| 1 | 2 |\n| 3 | 4 |')
    expect(apply('|a|\n|:---:|', T.setAlign('|a|\n|:---:|', parse('|a|\n|:---:|'), 0, null))).toBe('|a|\n|-----|')
  })
})
