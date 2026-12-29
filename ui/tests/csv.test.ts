import { expect, test } from 'vitest'
import { deleteDelimitedRow, editDelimitedCell, encodeDelimitedField, insertDelimitedRow, parseDelimited } from '../src/core/csv'

const apply = (text: string, c: { from: number; to: number; insert: string }) => text.slice(0, c.from) + c.insert + text.slice(c.to)

test('parses quoted CSV fields and escaped quotes', () => {
  const text = 'name,note\n"Ada, L.","says ""hi"""\nBob,plain\n'
  const t = parseDelimited(text, ',')
  expect(t.cols).toBe(2)
  expect(t.rows.length).toBe(3)
  expect(t.rows[1].fields.map((f) => f.value)).toEqual(['Ada, L.', 'says "hi"'])
  expect(t.rows[1].fields[0].quoted).toBe(true)
  expect(t.rows[2].fields[1].quoted).toBe(false)
})

test('editing one cell leaves every other row byte-for-byte identical', () => {
  const text = 'name,city\n"Ada, L.",London\nBob,"New York"\n'
  const t = parseDelimited(text, ',')
  const [ch] = editDelimitedCell(t, 2, 0, 'Robert')
  expect(apply(text, ch)).toBe('name,city\n"Ada, L.",London\nRobert,"New York"\n')
})

test('quotes automatically when edited value contains delimiter or quote', () => {
  expect(encodeDelimitedField('a,b', ',', false)).toBe('"a,b"')
  expect(encodeDelimitedField('a"b', ',', false)).toBe('"a""b"')
  expect(encodeDelimitedField('a\tb', '\t', false)).toBe('"a\tb"')
  expect(encodeDelimitedField('plain', ',', true)).toBe('"plain"')
})

test('supports TSV insert and delete row', () => {
  const text = 'a\tb\n1\t2\n3\t4\n'
  const t = parseDelimited(text, '\t')
  const ins = insertDelimitedRow(text, t, 2)
  expect(apply(text, ins)).toBe('a\tb\n1\t2\n3\t4\n\t\n')
  const del = deleteDelimitedRow(text, t, 1)!
  expect(apply(text, del)).toBe('a\tb\n3\t4\n')
})
