import { describe, expect, test } from 'vitest'
import { after, mk, run, show, spec } from './helpers'
import { toggleMark, setLink, typeText, activeMarks } from '../src/editor/inline'
import { deleteBack, deleteForward } from '../src/editor/commands'

const bold = toggleMark('strong'), italic = toggleMark('em'), code = toggleMark('code')

describe('toggling marks', () => {
  test('wraps a selection, leaving outer spaces outside', () => {
    expect(after('a« b »c', bold)).toBe('a **«b»** c')
  })
  test('unwraps when the whole selection already has it', () => {
    expect(after('**«foo»**', bold)).toBe('«foo»')
    expect(after('«**foo**»', bold)).toBe('«foo»')
  })
  test('splits when part of it is unwrapped', () => {
    expect(after('**foo «bar» baz**', bold)).toBe('**foo** «bar» **baz**')
  })
  test('joins an overlapping run of the same mark', () => {
    expect(run(mk('**fo«o** bar»'), bold).doc.toString()).toBe('**foo bar**')
  })
  test('never crosses into another mark', () => {
    expect(run(mk('*foo b«ar* baz»'), bold).doc.toString()).toBe('*foo b**ar*** **baz**')
  })
  test('formats each line of a multi-line selection separately', () => {
    expect(run(mk('- «one\n- two»'), bold).doc.toString()).toBe('- **one**\n- **two**')
  })
  test('nests', () => {
    expect(run(mk('**«foo»**'), italic).doc.toString()).toBe('***foo***')
  })
  test('code holding a backtick uses a longer fence', () => {
    expect(run(mk('«a`b»'), code).doc.toString()).toBe('``a`b``')
  })
  test('with no selection, the next typed text gets the mark', () => {
    expect(show(typeText(run(mk('a ‸'), bold), 'x'))).toBe('a **x‸**')
    expect([...activeMarks(run(mk('a ‸'), bold))]).toEqual(['strong'])
  })
  test('turning it off at the end of a run continues in plain text', () => {
    expect(show(typeText(run(mk('**foo‸**'), bold), 'x'))).toBe('**foo**x‸')
  })
})

describe('typing at the end of a mark', () => {
  test('a space keeps the mark valid, and more text carries on inside it', () => {
    const s = typeText(mk('**foo‸**'), ' ')
    expect(show(s)).toBe('**foo** ‸')
    expect(show(typeText(s, 'b'))).toBe('**foo b‸**')
  })
})

describe('deleting next to hidden marks', () => {
  test('backspace after a mark removes the letter, not the mark', () => {
    expect(after('**bold**‸ x', deleteBack)).toBe('**bol‸** x')
  })
  test('backspace just inside a mark removes the letter before it', () => {
    expect(after('ab**‸bold**', deleteBack)).toBe('a‸**bold**')
  })
  test('removing the last letter removes the mark', () => {
    expect(after('a **b**‸', deleteBack)).toBe('a ‸')
  })
  test('delete forward skips an opening mark', () => {
    expect(after('a‸**bold**', deleteForward)).toBe('a**‸old**')
  })
  test('a selection covering half a mark keeps both ends', () => {
    expect(after('**bo«ld** tex»t', deleteBack)).toBe('**bo‸**t')
    expect(after('fo«o **bo»ld**', deleteBack)).toBe('fo‸**ld**')
  })
  test('typing over half a mark keeps both ends', () => {
    expect(show(typeText(mk('**bo«ld** tex»t'), 'x'))).toBe('**box‸**t')
  })
  test('links lose letters, not their address', () => {
    expect(after('[site](http://x.y)‸', deleteBack)).toBe('[sit‸](http://x.y)')
  })
  test('an image goes in one step', () => {
    expect(after('a ![x](y.png)‸', deleteBack)).toBe('a ‸')
  })
  test('an escaped character goes with its backslash', () => {
    expect(after('a\\*‸', deleteBack)).toBe('a‸')
  })
})

describe('links', () => {
  test('add, change and remove', () => {
    expect(spec('see «this» now', (s) => setLink(s, 'http://a.b'))).toBe('see [«this»](http://a.b) now')
    expect(spec('see [th‸is](http://a.b)', (s) => setLink(s, 'http://c.d'))).toBe('see [th‸is](http://c.d)')
    expect(spec('see [th‸is](http://a.b)', (s) => setLink(s, ''))).toBe('see th‸is')
  })
  test('an address with spaces or brackets is still valid', () => {
    expect(spec('«a»', (s) => setLink(s, 'my file (1).md'))).toBe('[«a»](<my file (1).md>)')
  })
  test('with nothing selected the address becomes the text', () => {
    expect(spec('go ‸', (s) => setLink(s, 'http://a.b'))).toBe('go [http://a.b](http://a.b)‸')
  })
})
