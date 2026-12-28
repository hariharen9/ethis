import { describe, expect, test } from 'vitest'
import { htmlToMarkdown, pasteSpec } from '../src/editor/paste'
import { spec } from './helpers'

const md = htmlToMarkdown

describe('rich text to Markdown', () => {
  test('the basics', () => {
    expect(md('<h2><b>Title</b></h2><p>a <b>b</b> <i>c</i> <a href="http://x.y">d</a></p>')).toBe('## Title\n\na **b** *c* [d](http://x.y)')
    expect(md('<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>')).toBe('- a\n  - b\n- c')
    expect(md('<ol><li><p>a</p></li><li><p>b</p></li></ol>')).toBe('1. a\n2. b')
  })
  test('Google Docs: wrapper, styled spans and sibling nested lists', () => {
    expect(md('<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p><span style="font-weight:700">Hi</span><span style="font-weight:400;font-style:italic"> there</span></p></b>')).toBe('**Hi** *there*')
    expect(md('<ul><li><p>a</p></li><ul><li><p>b</p></li></ul></ul>')).toBe('- a\n  - b')
  })
  test('Word lists', () => {
    const li = (t: string, n: number, m: string) => `<p class=MsoListParagraph style="mso-list:l0 level${n} lfo1"><span style="mso-list:Ignore">${m}<span>&nbsp;&nbsp;</span></span>${t}<o:p></o:p></p>`
    expect(md(li('a', 1, '·') + li('b', 2, 'o') + li('c', 1, '·'))).toBe('- a\n  - b\n- c')
    expect(md(li('a', 1, '1.') + li('b', 1, '2.'))).toBe('1. a\n2. b')
  })
  test('tables, with pipes escaped', () => {
    expect(md('<table><tr><td>a</td><td>b</td></tr><tr><td>1|2</td><td><b>x</b></td></tr></table>')).toBe('| a | b |\n| --- | --- |\n| 1\\|2 | **x** |')
  })
  test('code blocks from AI chats keep their language and lose their buttons', () => {
    expect(md('<pre><div>python<button>Copy code</button></div><code class="hljs language-python">x = 1\ny = 2\n</code></pre>')).toBe('```python\nx = 1\ny = 2\n```')
  })
  test('formulas come back as source', () => {
    expect(md('<p>so <span class="katex"><math><semantics><mi>x</mi><annotation encoding="application/x-tex">x^2</annotation></semantics></math><span>x2</span></span> ok</p>')).toBe('so $x^2$ ok')
  })
  test('ordinary punctuation is not escaped', () => {
    expect(md('<p>snake_case, 2 * 3, [x] and 1.5 - ok!</p>')).toBe('snake_case, 2 * 3, [x] and 1.5 - ok!')
  })
  test('text that would turn into syntax is escaped', () => {
    expect(md('<p># not a heading</p><p>*stars* here</p>')).toBe('\\# not a heading\n\n\\*stars\\* here')
  })
  test('task lists', () => {
    expect(md('<ul><li><input type="checkbox" checked> a</li><li><input type="checkbox"> b</li></ul>')).toBe('- [x] a\n- [ ] b')
  })
})

describe('placing pasted text', () => {
  const paste = (s: string, t: string) => spec(s, (st) => pasteSpec(st, t))
  test('a phrase goes inline', () => expect(paste('a ‸ c', 'b')).toBe('a b‸ c'))
  test('blocks get blank lines around them', () => {
    expect(paste('one‸two', '# H\n\ntext')).toBe('one\n\n# H\n\ntext‸\n\ntwo')
    expect(paste('‸', '- a\n- b')).toBe('- a\n- b‸')
  })
  test('stays inside a quote', () => expect(paste('> a‸', 'b\nc')).toBe('> ab\n> c‸'))
  test('list items join the list they are pasted into', () => expect(paste('- a\n- ‸', '- b\n- c')).toBe('- a\n- b\n- c‸'))
  test('an address over a selection makes a link', () => expect(paste('see «this»', 'https://a.b')).toBe('see [«this»](https://a.b)'))
  test('is left alone inside code', () => expect(paste('```\n‸\n```', '# x\ny')).toBe('```\n# x\ny‸\n```'))
})
