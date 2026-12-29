import { EditorState } from '@codemirror/state'
import { search, SearchQuery, setSearchQuery } from '@codemirror/search'
import { expect, test } from 'vitest'
import { countSearchMatches, formatMatchCount } from '../src/editor/searchcount'

test('counts matches and tracks active selection index', () => {
  let state = EditorState.create({ doc: 'foo bar foo baz foo\n', extensions: [search()] })
  state = state.update({ effects: setSearchQuery.of(new SearchQuery({ search: 'foo' })) }).state
  expect(countSearchMatches(state)).toEqual({ current: 0, total: 3, capped: false })
  expect(formatMatchCount(countSearchMatches(state)!)).toBe('3 matches')

  state = state.update({ selection: { anchor: 8, head: 11 } }).state
  expect(countSearchMatches(state)).toEqual({ current: 2, total: 3, capped: false })
  expect(formatMatchCount(countSearchMatches(state)!)).toBe('2 / 3')

  state = state.update({ effects: setSearchQuery.of(new SearchQuery({ search: 'missing' })) }).state
  expect(formatMatchCount(countSearchMatches(state)!)).toBe('No matches')
})

test('formats capped match counts', () => {
  expect(formatMatchCount({ current: 5, total: 1000, capped: true })).toBe('5 / 1000+')
  expect(formatMatchCount({ current: 0, total: 1, capped: false })).toBe('1 match')
})
