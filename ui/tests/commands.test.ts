import { describe, expect, test } from 'vitest'
import { after } from './helpers'
import { deleteBack as back, deleteForward as del, enter, softEnter, indent, outdent } from '../src/editor/commands'

describe('Enter', () => {
  test('starts a new paragraph', () => {
    expect(after('one‸', enter)).toBe('one\n\n‸')
    expect(after('one‸ two', enter)).toBe('one\n\n‸two')
    expect(after('# T‸\n\nx', enter)).toBe('# T\n\n‸\n\nx')
  })
  test('splits a bold run into two', () => {
    expect(after('**fo‸o**', enter)).toBe('**fo**\n\n**‸o**')
    expect(after('**foo‸**', enter)).toBe('**foo**\n\n‸')
  })
  test('continues lists, numbers and tasks', () => {
    expect(after('- a‸', enter)).toBe('- a\n- ‸')
    expect(after('1. a‸\n2. b', enter)).toBe('1. a\n2. ‸\n3. b')
    expect(after('- [x] a‸', enter)).toBe('- [x] a\n- [ ] ‸')
    expect(after('* a\n  * b‸', enter)).toBe('* a\n  * b\n  * ‸')
  })
  test('lists numbered all ones stay that way', () => {
    expect(after('1. a\n1. b‸\n1. c', enter)).toBe('1. a\n1. b\n1. ‸\n1. c')
  })
  test('on an empty item leaves the list, with a blank line so it is not swallowed', () => {
    expect(after('- a\n- ‸', enter)).toBe('- a\n\n‸')
    expect(after('- a\n- ‸\n- b', enter)).toBe('- a\n\n‸\n\n- b')
  })
  test('on an empty nested item steps out one level', () => {
    expect(after('- a\n  - b\n  - ‸', enter)).toBe('- a\n  - b\n- ‸')
  })
  test('stays inside a quote, then leaves it', () => {
    expect(after('> a‸', enter)).toBe('> a\n>\n> ‸')
    expect(after('> a\n>\n> ‸', enter)).toBe('> a\n\n‸')
  })
  test('is a plain new line inside code', () => {
    expect(after('```js\n  a‸\n```', enter)).toBe('```js\n  a\n  ‸\n```')
  })
  test('with shift makes a line break', () => {
    expect(after('one‸ two', softEnter)).toBe('one\\\n‸two')
  })
})

describe('Backspace at the start of a block', () => {
  test('turns a heading into text', () => expect(after('## ‸T', back)).toBe('‸T'))
  test('joins paragraphs', () => {
    expect(after('a\n\n‸b', back)).toBe('a‸b')
    expect(after('a\n\n‸\n\nb', back)).toBe('a‸\n\nb')
  })
  test('turns a list item into text', () => {
    expect(after('- ‸a', back)).toBe('‸a')
    expect(after('- a\n- ‸b\n- c', back)).toBe('- a\n\n‸b\n\n- c')
    expect(after('- [ ] ‸a', back)).toBe('‸a')
  })
  test('steps a nested item out', () => expect(after('- a\n  - ‸b', back)).toBe('- a\n- ‸b'))
  test('turns a quote into text', () => {
    expect(after('> ‸a', back)).toBe('‸a')
    expect(after('> ‸a\n>\n> b', back)).toBe('‸a\n\n> b')
  })
  test('removes a divider above', () => expect(after('a\n\n---\n\n‸b', back)).toBe('a\n\n‸b'))
  test('never eats into a table or code above', () => {
    expect(after('```\nx\n```\n\n‸b', back)).toBe('```\nx\n```\n\n‸b')
    expect(after('|a|\n|-|\n|1|\n\n‸b', back)).toBe('|a|\n|-|\n|1|\n\n‸b')
  })
})

test('Delete at the end of a block joins the next one', () => {
  expect(after('a‸\n\nb', del)).toBe('a‸b')
  expect(after('a‸\n\n## b', del)).toBe('a‸b')
  expect(after('a‸\n\n```\nx\n```', del)).toBe('a‸\n\n```\nx\n```')
})

describe('Tab in lists', () => {
  test('nests under the item above, by that list’s own width', () => {
    expect(after('- a\n- b‸', indent)).toBe('- a\n  - b‸')
    expect(after('1. a\n2. b‸\n3. c', indent)).toBe('1. a\n   1. b‸\n2. c')
  })
  test('the first item has nothing to nest under', () => expect(after('- a‸', indent)).toBe('- a‸'))
  test('takes its own children along', () => {
    expect(after('- a\n- b‸\n  - c', indent)).toBe('- a\n  - b‸\n    - c')
    expect(after('- a\n  - b‸\n    - c', outdent)).toBe('- a\n- b‸\n  - c')
  })
})
