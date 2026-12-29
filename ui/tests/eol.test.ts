import { expect, test } from 'vitest'
import { openText, closeText, eolLabel, needsEolChange, withEol } from '../src/core/eol'

test('an unedited file is returned byte for byte, whatever its line endings', () => {
  for (const raw of ['', '\n', 'a', 'a\n', 'a\r\nb\r\n', '\uFEFF# T\r\n\nx\ry\n', 'a\r\n\r\nb\n\nc']) {
    const src = openText(raw)
    expect(closeText(src, src.text)).toBe(raw)
  }
})

test('the byte order mark is hidden from the editor', () => {
  expect(openText('\uFEFFhi').text).toBe('hi')
})

test('editing one line of a mixed file keeps every other ending', () => {
  const src = openText('one\r\ntwo\nthree\r\nfour\n')
  expect(closeText(src, 'one\ntwo!\nthree\nfour\n')).toBe('one\r\ntwo!\nthree\r\nfour\n')
})

test('new lines use the ending most of the file uses', () => {
  const src = openText('one\r\ntwo\r\nthree\n')
  expect(closeText(src, 'one\nnew\nnewer\ntwo\nthree\n')).toBe('one\r\nnew\r\nnewer\r\ntwo\r\nthree\n')
})

test('a missing final newline stays missing after an edit elsewhere', () => {
  const src = openText('one\r\ntwo')
  expect(closeText(src, 'ONE\ntwo')).toBe('ONE\r\ntwo')
})

test('a file with no line endings gets plain newlines', () => {
  expect(closeText(openText('one'), 'one\ntwo')).toBe('one\ntwo')
})

test('detects EOL label and converts explicitly', () => {
  expect(eolLabel(openText('a\nb\n'))).toBe('LF')
  expect(eolLabel(openText('a\r\nb\r\n'))).toBe('CRLF')
  expect(eolLabel(openText('a\r\nb\nc\n'))).toBe('Mixed')
  const crlf = openText('\uFEFFa\r\nb\r\n')
  expect(needsEolChange(crlf, '\n')).toBe(true)
  expect(needsEolChange(crlf, '\r\n')).toBe(false)
  const lf = withEol(crlf, '\n')
  expect(eolLabel(lf)).toBe('LF')
  expect(closeText(lf, lf.text)).toBe('\uFEFFa\nb\n')
})
