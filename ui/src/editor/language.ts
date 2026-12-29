import { commonmarkLanguage, markdown } from '@codemirror/lang-markdown'
import { ensureSyntaxTree, LanguageDescription, syntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import type { EditorState } from '@codemirror/state'
import type { SyntaxNode, Tree } from '@lezer/common'
import { tags } from '@lezer/highlight'
import { GFM, type BlockContext, type MarkdownConfig } from '@lezer/markdown'

/** Text from the current line on. Block parsers may only look ahead through the input. */
const ahead = (cx: BlockContext): string => {
  const input = (cx as any).input
  return input.read(cx.lineStart, Math.min(input.length, cx.lineStart + 20000))
}

const FrontMatter: MarkdownConfig = {
  defineNodes: [{ name: 'FrontMatter', block: true }],
  parseBlock: [{
    name: 'FrontMatter',
    before: 'HorizontalRule',
    parse(cx, line) {
      if (cx.lineStart !== 0 || !/^---\s*$/.test(line.text) || !/^---[ \t]*\n(?:[^]*?\n)?---[ \t]*(?:\n|$)/.test(ahead(cx))) return false
      while (cx.nextLine() && !/^---\s*$/.test(line.text)) { /* read to the closing line */ }
      const end = cx.lineStart + line.text.length
      cx.nextLine()
      cx.addElement(cx.elt('FrontMatter', 0, end))
      return true
    },
  }],
}

const DOLLAR = 36
export const Maths: MarkdownConfig = {
  defineNodes: [{ name: 'BlockMath', block: true }, { name: 'InlineMath' }, { name: 'MathMark', style: tags.processingInstruction }],
  parseBlock: [{
    name: 'BlockMath',
    before: 'HTMLBlock',
    parse(cx, line) {
      if (line.next !== DOLLAR || !line.text.startsWith('$$', line.pos)) return false
      const block = ahead(cx).split(/\n[ \t>]*(?:\n|$)/)[0]
      if (!/^[ \t>]*(?:[-*+][ \t]+|\d+[.)][ \t]+)?\$\$[^]*?\$\$[ \t]*(?:\n|$)/.test(block)) return false
      const from = cx.lineStart + line.pos
      let rest = line.text.slice(line.pos + 2)
      while (!/\$\$\s*$/.test(rest)) {
        if (!cx.nextLine()) break
        rest = line.text
      }
      const end = cx.lineStart + line.text.trimEnd().length
      cx.nextLine()
      cx.addElement(cx.elt('BlockMath', from, end, [cx.elt('MathMark', from, from + 2), cx.elt('MathMark', end - 2, end)]))
      return true
    },
  }],
  parseInline: [{
    name: 'InlineMath',
    before: 'Emphasis',
    parse(cx, next, pos) {
      if (next !== DOLLAR) return -1
      const n = cx.char(pos + 1) === DOLLAR ? 2 : 1
      const text = cx.slice(pos, cx.end)
      const m = n === 2 ? /^\$\$([^$]+)\$\$/.exec(text) : /^\$(?!\s)((?:\\[^]|[^\\$])*?(?:\\[^]|[^\\$\s]))\$(?!\d)/.exec(text)
      if (!m) return -1
      const end = pos + m[0].length
      return cx.addElement(cx.elt('InlineMath', pos, end, [cx.elt('MathMark', pos, pos + n), cx.elt('MathMark', end - n, end)]))
    },
  }],
}

export const ethisLanguage = () => markdown({
  base: commonmarkLanguage,
  extensions: [GFM, FrontMatter, Maths],
  codeLanguages: languages,
  addKeymap: false,
  completeHTMLTags: false,
  pasteURLAsLink: false,
})

/** Find a CodeMirror language description for a file name (e.g. "main.go", "Dockerfile", ".env"). */
export function detectLanguage(filename: string): LanguageDescription | null {
  return LanguageDescription.matchFilename(languages, filename)
}

const trees = new WeakMap<EditorState, { tree: Tree; tried: boolean }>()

/**
 * The syntax tree, parsed at least as far as `upto` when that is quick enough.
 * Asking CodeMirror costs milliseconds even when nothing is left to parse, so each state asks once.
 */
export function treeOf(state: EditorState, upto = state.doc.length): Tree {
  const known = trees.get(state)
  if (known && (known.tried || known.tree.length >= upto)) return known.tree
  const live = syntaxTree(state)
  const tree = live.length >= upto ? live : ensureSyntaxTree(state, state.doc.length, 80) ?? syntaxTree(state)
  trees.set(state, { tree, tried: tree !== live })
  return tree
}

export function ancestor(node: SyntaxNode | null, ...names: string[]): SyntaxNode | null {
  for (let n = node; n; n = n.parent) if (names.includes(n.name)) return n
  return null
}

/** Blocks whose text is not Markdown prose. */
export const RAW_BLOCKS = ['FencedCode', 'CodeBlock', 'HTMLBlock', 'CommentBlock', 'ProcessingInstructionBlock', 'BlockMath', 'FrontMatter', 'Table', 'LinkReference']
