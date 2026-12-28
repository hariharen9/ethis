import { expect, test } from 'vitest'
import { ensureSyntaxTree } from '@codemirror/language'
import { mk } from './helpers'

const names = (s: string) => {
  const st = mk(s)
  const out: string[] = []
  ensureSyntaxTree(st, st.doc.length, 1000)!.iterate({ enter: (n) => { out.push(n.name) } })
  return out
}

test('front matter is its own block, only at the very top', () => {
  expect(names('---\na: 1\n---\n\n# T')).toContain('FrontMatter')
  expect(names('x\n\n---\na: 1\n---\n')).not.toContain('FrontMatter')
  expect(names('---\nno end')).not.toContain('FrontMatter')
})
test('inline and block maths', () => {
  expect(names('so $x^2$ is')).toContain('InlineMath')
  expect(names('$$\nx\n$$\n')).toContain('BlockMath')
})
test('prices are not maths', () => {
  expect(names('costs $5 and $10 today')).not.toContain('InlineMath')
  expect(names('a `$x$` b')).not.toContain('InlineMath')
})
test('a single tilde pair is left as text', () => {
  expect(names('a ~b~ c')).not.toContain('Subscript')
})
