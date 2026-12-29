import { getSearchQuery, searchPanelOpen, setSearchQuery } from '@codemirror/search'
import { EditorState, Facet, RangeSet, StateField, type Extension, type Range, type Transaction } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import type { SyntaxNode } from '@lezer/common'
import { hardBreaks } from './commands'
import { markedNode } from './inline'
import { ancestor, treeOf } from './language'
import { lineStart, type LineStart } from './lines'
import { CLASS, decodeEntity, imageParts, INLINE_TAGS } from './render'
import { TableWidget } from './tablewidget'
import {
  BreakWidget, CalloutWidget, CALLOUTS, CodeHeadWidget, ImageWidget, MarkerWidget, MathWidget, PreviewWidget, RuleWidget, SpaceWidget, TextWidget, toggleFold, ToggleWidget,
} from './widgets'

/** Parts of the text to mark as added or removed, used by the review screen. */
export interface Highlight { from: number; to: number; cls: string }
export const highlights = Facet.define<Highlight[], Highlight[]>({ combine: (v) => v.flat() })

interface Folds { open: Set<number> }
/** Start positions of closed toggles. */
export const folds = StateField.define<Folds>({
  create: () => ({ open: new Set() }),
  update(v, tr) {
    let set = v.open
    if (tr.docChanged && set.size) set = new Set([...set].map((p) => tr.changes.mapPos(p, 1)))
    for (const e of tr.effects) {
      if (!e.is(toggleFold)) continue
      set = new Set(set)
      if (!set.delete(e.value)) set.add(e.value)
    }
    return set === v.open ? v : { open: set }
  },
})

interface LineInfo { cls: string[]; quote: number; depth: number; attrs?: Record<string, string>; skip?: boolean }
interface Drawn { deco: DecorationSet; atoms: DecorationSet; key: string; /** Lines the cursor should not rest on. */ closed: Set<number>; /** Lines drawn as part of the line above. */ joined: Set<number>; /** Lines inside an open toggle. */ inside: Set<number> }

const hide = Decoration.replace({})
const soft = Decoration.replace({ widget: new SpaceWidget() })
const TOGGLE = /^[ \t]*<details\b([^>]*)>\s*<summary>([^<]*(?:<\/?(?:b|i|em|strong|code)>[^<]*)*)<\/summary>\s*$/i

/** Source blocks that open for editing when the cursor is in them. */
function openBlock(state: EditorState): SyntaxNode | null {
  const { head } = state.selection.main
  if (state.readOnly) return null
  const tree = treeOf(state, head)
  const names = ['BlockMath', 'HTMLBlock', 'CommentBlock', 'FencedCode', 'InlineMath']
  return ancestor(tree.resolveInner(head, 1), ...names) ?? ancestor(tree.resolveInner(head, -1), ...names)
}

function searchState(state: EditorState) {
  if (state.readOnly || !searchPanelOpen(state)) return null
  const q = getSearchQuery(state)
  return q.valid && q.search ? q : null
}

function tableSearchMarks(state: EditorState, lo: number, hi: number): { from: number; to: number; cls: string }[] {
  const q = searchState(state)
  if (!q) return []
  const sel = state.selection.main
  const out: { from: number; to: number; cls: string }[] = []
  const cur = q.getCursor(state.doc, lo, hi)
  for (let step = cur.next(); !step.done; step = cur.next()) {
    const { from, to } = step.value
    const selected = sel.from === from && sel.to === to
    out.push({ from: from - lo, to: to - lo, cls: selected ? 'cm-searchMatch cm-searchMatch-selected' : 'cm-searchMatch' })
  }
  return out
}

function keyOf(state: EditorState): string {
  const { head, anchor, empty } = state.selection.main
  const node = openBlock(state)
  const line = state.doc.lineAt(head)
  const sq = searchState(state)
  const sk = sq ? `|${sq.search}:${+sq.caseSensitive}:${+sq.regexp}:${+sq.wholeWord}:${anchor}:${head}` : ''
  return `${node ? node.from : ''}/${empty && lineStart(state, line).pos >= line.to ? line.number : ''}${sk}`
}

interface Part { a: number; b: number; inside: Set<number> }

/** Work out how the page looks, or only lines `a` to `b` of it when `part` is given. */
export function draw(state: EditorState, part?: Part): Drawn {
  const out: Range<Decoration>[] = []
  const atoms: Range<Decoration>[] = []
  const doc = state.doc
  const tree = treeOf(state)
  const info = new Map<number, LineInfo>()
  const at = (n: number) => {
    let i = info.get(n)
    if (!i) info.set(n, (i = { cls: [], quote: 0, depth: 0 }))
    return i
  }
  const lineNo = (pos: number) => doc.lineAt(pos).number
  const lastLine = (node: { from: number; to: number }) => {
    const l = doc.lineAt(node.to)
    return l.from === node.to && node.to > node.from ? l.number - 1 : l.number
  }
  const replace = (from: number, to: number, d: Decoration = hide) => {
    if (from >= to) return
    const r = d.range(from, to)
    out.push(r)
    atoms.push(r)
  }
  const mark = (from: number, to: number, cls: string) => { if (from < to) out.push(Decoration.mark({ class: cls }).range(from, to)) }
  const cursor = state.selection.main
  const opened = openBlock(state)
  const breaks = state.facet(hardBreaks)
  const closed = new Set<number>()
  const joined = new Set<number>()
  const inside = new Set<number>()
  const folded = state.field(folds, false)?.open
  const starts = new Map<number, LineStart>()
  const startOf = (n: number) => {
    let s = starts.get(n)
    if (!s) starts.set(n, (s = lineStart(state, doc.line(n))))
    return s
  }
  if (part) for (let n = part.a; n <= part.b; n++) if (part.inside.has(n)) at(n).cls.push('md-in-toggle')
  const block = (a: number, b: number, d: Decoration) => {
    out.push(d.range(doc.line(a).from, doc.line(b).to))
    for (let n = a; n <= b; n++) at(n).skip = true
  }
  const preview = (node: SyntaxNode, kind: 'math' | 'mermaid' | 'html', code: string, offset: number) => {
    const a = lineNo(node.from), b = lastLine(node)
    const open = opened?.from === node.from
    const v = { kind, code, depth: at(a).depth, open, offset: offset - doc.line(a).from }
    if (!open) {
      block(a, b, Decoration.replace({ widget: new PreviewWidget(v), block: true }))
      return
    }
    for (let n = a; n <= b; n++) at(n).cls.push('md-src', ...(n === a ? ['md-src-first'] : []), ...(n === b ? ['md-src-last'] : []))
    out.push(Decoration.widget({ widget: new PreviewWidget(v), block: true, side: 1 }).range(doc.line(b).to))
  }
  /** Toggles waiting for their closing tag. */
  const toggles: { from: number; line: number; end: number }[] = []
  let foldedUntil = -1

  tree.iterate({
    from: part && doc.line(part.a).from,
    to: part && doc.line(part.b).to,
    enter(ref) {
      const node = ref.node
      const { name, from, to } = node
      if (from < foldedUntil && name !== 'Document') return false
      const a = lineNo(from)
      const text = () => state.sliceDoc(from, to)
      switch (name) {
        case 'ListItem':
          for (let n = a, e = lastLine(node); n <= e; n++) at(n).depth++
          return
        case 'Blockquote': {
          const first = node.getChild('Paragraph')
          const line = doc.lineAt(first?.from ?? from)
          const kind = first && lineNo(first.from) === a ? /^\[!(\w+)\]\s*$/.exec(state.sliceDoc(first.from, line.to))?.[1] : undefined
          const callout = kind && CALLOUTS[kind.toUpperCase()] ? kind : null
          for (let n = a, e = lastLine(node); n <= e; n++) {
            const i = at(n)
            i.quote++
            if (callout) i.cls.push('md-callout', `md-callout-${callout.toLowerCase()}`, ...(n === a ? ['md-callout-first'] : []), ...(n === e ? ['md-callout-last'] : []))
          }
          if (callout) {
            replace(first!.from, line.to, Decoration.replace({ widget: new CalloutWidget(callout.toUpperCase()) }))
            closed.add(a)
          }
          return
        }
        case 'ATXHeading1': case 'ATXHeading2': case 'ATXHeading3': case 'ATXHeading4': case 'ATXHeading5': case 'ATXHeading6': {
          at(a).cls.push('md-h', `md-h${name.slice(-1)}`)
          const marks = node.getChildren('HeaderMark')
          if (marks.length > 1) {
            const m = marks[1]
            const lead = /[ \t]*$/.exec(state.sliceDoc(from, m.from))![0].length
            if (m.from - lead > startOf(a).pos) replace(m.from - lead, to)
          }
          return
        }
        case 'SetextHeading1': case 'SetextHeading2': {
          const under = node.getChild('HeaderMark')!
          const u = lineNo(under.from)
          for (let n = a; n < u; n++) at(n).cls.push('md-h', `md-h${name.slice(-1)}`)
          for (let n = a + 1; n < u; n++) { replace(doc.line(n - 1).to, startOf(n).pos, soft); at(n).skip = true; joined.add(n) }
          replace(doc.line(u - 1).to, doc.line(u).to)
          at(u).skip = true
          closed.add(u)
          return
        }
        case 'Paragraph': {
          for (let n = a + 1, e = lastLine(node); n <= e; n++) {
            const prev = doc.line(n - 1), start = startOf(n)
            if (closed.has(n - 1)) continue
            const hard = /(\\| {2,})$/.exec(prev.text)
            if (hard && hard[0] !== '\\') replace(prev.to - hard[0].length, prev.to)
            else if (hard) replace(prev.to - 1, prev.to)
            if (hard || breaks) at(n).cls.push('md-cont')
            else {
              const ws = /[ \t]*$/.exec(prev.text)![0].length
              replace(prev.to - ws, start.pos, soft)
              at(n).skip = true
              joined.add(n)
            }
          }
          return
        }
        case 'FencedCode': {
          const e = lastLine(node)
          const marks = node.getChildren('CodeMark')
          const infoNode = node.getChild('CodeInfo')
          const lang = infoNode ? state.sliceDoc(infoNode.from, infoNode.to).split(/[\s{]/)[0] : ''
          const isClosed = marks.length > 1 && lineNo(marks[marks.length - 1].from) === e && e > a
          const body = node.getChildren('CodeText').map((t) => state.sliceDoc(t.from, t.to)).join('')
          if ((lang === 'mermaid' || lang === 'math') && isClosed && body.trim()) {
            preview(node, lang === 'math' ? 'math' : 'mermaid', body, doc.line(a + 1).to)
            return false
          }
          for (let n = a; n <= e; n++) at(n).cls.push('md-code')
          at(a).cls.push('md-code-first')
          at(e).cls.push('md-code-last')
          closed.add(a)
          const s = startOf(a)
          replace(s.pos, doc.line(a).to, Decoration.replace({ widget: new CodeHeadWidget(lang) }))
          if (isClosed) {
            replace(startOf(e).pos, doc.line(e).to)
            at(e).cls.push('md-code-end')
            closed.add(e)
          }
          return
        }
        case 'CodeBlock':
          for (let n = a, e = lastLine(node); n <= e; n++) at(n).cls.push('md-code', ...(n === a ? ['md-code-first', 'md-code-bare'] : []), ...(n === e ? ['md-code-last'] : []))
          return
        case 'BlockMath': {
          const code = text().replace(/^\$\$/, '').replace(/\$\$$/, '').replace(/\n[ \t]*>[ \t]?/g, '\n')
          preview(node, 'math', code.trim(), from + 2 + /^\s*/.exec(code)![0].length)
          return false
        }
        case 'HTMLBlock': case 'CommentBlock': case 'ProcessingInstructionBlock': {
          const src = text()
          const m = TOGGLE.exec(src)
          const e = lastLine(node)
          if (m) {
            let depth = 1, end: SyntaxNode | null = null
            for (let s = node.nextSibling; s && !end; s = s.nextSibling) {
              if (s.name !== 'HTMLBlock') continue
              const t = state.sliceDoc(s.from, s.to)
              depth += (t.match(/<details\b/gi) ?? []).length - (t.match(/<\/details>/gi) ?? []).length
              if (depth <= 0) end = s
            }
            if (end && /^\s*<\/details>\s*$/i.test(state.sliceDoc(end.from, end.to))) {
              const start = doc.line(a).from
              const z = lastLine(end)
              const hasSearchHit = !!searchState(state) && cursor.from >= start && cursor.to <= doc.line(z).to
              const fold = !hasSearchHit && (folded?.has(start) ?? false)
              const w = new ToggleWidget({ summary: decodeEntity(m[2].trim()), folded: fold, depth: at(a).depth })
              block(a, fold ? z : e, Decoration.replace({ widget: w, block: true }))
              if (fold) foldedUntil = doc.line(z).to
              else {
                for (let n = e + 1; n <= z; n++) { at(n).cls.push('md-in-toggle'); inside.add(n) }
                toggles.push({ from: end.from, line: lineNo(end.from), end: z })
              }
              return false
            }
          }
          if (toggles.some((t) => t.from === from)) {
            for (let n = a; n <= e; n++) {
              replace(doc.line(n).from, doc.line(n).to)
              at(n).cls.push('md-toggle-end')
              closed.add(n)
            }
            return false
          }
          preview(node, 'html', src, from)
          return false
        }
        case 'Table': {
          const e = lastLine(node)
          const lo = doc.line(a).from, hi = doc.line(e).to
          const marks = [
            ...state.facet(highlights).filter((h) => h.from <= hi && h.to >= lo).map((h) => ({ from: h.from - lo, to: h.to - lo, cls: h.cls })),
            ...tableSearchMarks(state, lo, hi),
          ]
          block(a, e, Decoration.replace({ widget: new TableWidget(state.sliceDoc(lo, hi), at(a).depth, marks), block: true }))
          for (let n = a; n <= e; n++) closed.add(n)
          return false
        }
        case 'HorizontalRule':
          at(a).cls.push('md-rule-line')
          replace(from, to, Decoration.replace({ widget: new RuleWidget() }))
          return
        case 'LinkReference':
          for (let n = a, e = lastLine(node); n <= e; n++) at(n).cls.push('md-ref')
          return false
        case 'FrontMatter': {
          const e = lastLine(node)
          for (let n = a; n <= e; n++) at(n).cls.push('md-front', ...(n === a ? ['md-front-first'] : []), ...(n === e ? ['md-front-last'] : []))
          for (const n of [a, e]) { replace(doc.line(n).from, doc.line(n).to); closed.add(n) }
          return false
        }
        case 'Escape': replace(from, from + 1); return
        case 'Entity': replace(from, to, Decoration.replace({ widget: new TextWidget(decodeEntity(text())) })); return
        case 'Image': {
          const parts = imageParts(text())
          if (parts) replace(from, to, Decoration.replace({ widget: new ImageWidget(parts) }))
          else mark(from, to, 'md-tag')
          return false
        }
        case 'InlineMath': {
          if (opened?.from === from && cursor.head > from && cursor.head < to) { mark(from, to, 'md-math-src'); return false }
          const n = node.firstChild!.to - from
          replace(from, to, Decoration.replace({ widget: new MathWidget({ tex: text().slice(n, -n), display: n === 2 }) }))
          return false
        }
        case 'URL':
          if (node.parent!.name !== 'Link' && node.parent!.name !== 'Autolink') mark(from, to, 'md-link')
          return
        case 'HTMLTag': {
          const t = /^<(\/?)([a-z]+)[^>]*>$/i.exec(text())
          const tag = t?.[2].toLowerCase()
          if (tag === 'br') replace(from, to, Decoration.replace({ widget: new BreakWidget() }))
          else if (t && tag && INLINE_TAGS.includes(tag)) {
            if (t[1]) {
              const open = previousTag(state, node, tag)
              if (open) { replace(open.from, open.to); mark(open.to, from, `md-html-${tag}`); replace(from, to) } else mark(from, to, 'md-tag')
            } else if (!closingTag(state, node, tag)) mark(from, to, 'md-tag')
          } else mark(from, to, 'md-tag')
          return
        }
      }
      const m = markedNode(node)
      if (m) {
        mark(m.openTo, m.closeFrom, CLASS[name])
        replace(m.from, m.openTo)
        replace(m.closeFrom, m.to)
      } else if (name === 'Link' && /^\[\^[^\]]+\]$/.test(text())) { mark(from + 2, to - 1, 'md-note-ref'); replace(from, from + 2); replace(to - 1, to) }
      return
    },
  })

  // A joined line is drawn inside the line above it, which then has to carry its bottom edge.
  for (const n of [...joined].sort((a, b) => b - a)) {
    const last = info.get(n)?.cls.filter((c) => c.endsWith('-last')) ?? []
    if (last.length) at(n - 1).cls.push(...last)
  }

  for (let n = part?.a ?? 1, end = part?.b ?? doc.lines; n <= end; n++) {
    const i = info.get(n)
    if (i?.skip) continue
    const line = doc.line(n)
    if (line.from < foldedUntil) continue
    const start = startOf(n)
    const cls = i ? [...new Set(i.cls)] : []
    const attrs: Record<string, string> = { ...i?.attrs }
    let marker = false
    for (let k = 0; k < start.parts.length; k++) {
      const p = start.parts[k]
      if (p.type === 'list') {
        const task = start.parts[k + 1]?.type === 'task' ? start.parts[k + 1] : null
        const checked = task ? /[xX]/.test(state.sliceDoc(task.from, task.to)) : null
        const depth = start.parts.slice(0, k + 1).filter((x) => x.type === 'list').length - 1 + (i?.depth ?? 1)
        replace(p.from, task ? task.to : p.to, Decoration.replace({ widget: new MarkerWidget({ text: state.sliceDoc(p.mark, p.to).trim(), depth, checked }) }))
        cls.push(marker ? 'md-item-nested' : 'md-item')
        marker = true
        if (checked) cls.push('md-done')
      } else if (p.type !== 'task') replace(p.from, p.to)
    }
    const raw = cls.some((c) => c.startsWith('md-code') || c.startsWith('md-src') || c.startsWith('md-front'))
    if (!raw && start.pos >= line.to && !marker && !cls.includes('md-h') && !cls.includes('md-toggle-end')) {
      const here = cursor.empty && cursor.head >= line.from && cursor.head <= line.to && !state.readOnly
      if (here) attrs['data-hint'] = 'Type / for blocks'
      else if (n < doc.lines || n > 1 && !doc.line(n - 1).length) cls.push('md-gap')
    } else if (!raw && start.pos >= line.to && cursor.head >= line.from && cursor.head <= line.to) {
      const h = cls.find((c) => /^md-h\d$/.test(c))
      if (h) attrs['data-hint'] = `Heading ${h.slice(-1)}`
      else if (marker) attrs['data-hint'] = 'List item'
    }
    if (i?.quote) { cls.push('md-q'); attrs.style = `--q:${i.quote};` }
    if (i?.depth) { cls.push('md-li'); attrs.style = (attrs.style ?? '') + `--d:${i.depth};` }
    if (cls.length || Object.keys(attrs).length) {
      out.push(Decoration.line({ class: cls.join(' '), attributes: attrs }).range(line.from))
    }
  }
  for (const h of state.facet(highlights)) mark(h.from, Math.min(h.to, doc.length), h.cls)
  return { deco: Decoration.set(out, true), atoms: RangeSet.of(atoms, true) as DecorationSet, key: keyOf(state), closed, joined, inside }
}

const SIMPLE = /^(Paragraph|ATXHeading\d|BulletList|OrderedList)$/

/** Typing inside one block leaves every other block as it was, so only that one is drawn again. */
export function partial(v: Drawn, tr: Transaction): Drawn | null {
  if (!tr.docChanged || v.key !== '/' || keyOf(tr.state) !== '/' || tr.state.facet(highlights).length) return null
  const { doc } = tr.state
  if (doc.lines !== tr.startState.doc.lines) return null
  let lo = -1, hi = 0, loNew = 0, hiNew = 0
  tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (lo < 0) { lo = fromA; loNew = fromB }
    hi = toA; hiNew = toB
  })
  const before = treeOf(tr.startState), after = treeOf(tr.state)
  if (before.length < tr.startState.doc.length || after.length < doc.length) return null
  const grew = doc.length - tr.startState.doc.length
  const old = before.topNode.childAfter(lo - 1), now = after.topNode.childAfter(loNew - 1)
  const same = (x: SyntaxNode | null, y: SyntaxNode | null, from: number, to: number) => (x && y ? x.name === y.name && x.from + from === y.from && x.to + to === y.to : x === y)
  if (!old || !now || !SIMPLE.test(old.name) || old.from > lo || old.to < hi || now.to < hiNew || !same(old, now, 0, grew)) return null
  if (!same(old.prevSibling, now.prevSibling, 0, 0) || !same(old.nextSibling, now.nextSibling, grew, grew)) return null
  const first = doc.lineAt(now.from), last = doc.lineAt(now.to)
  const fresh = draw(tr.state, { a: first.number, b: last.number, inside: v.inside })
  const ranges = (set: DecorationSet) => {
    const out: Range<Decoration>[] = []
    set.between(0, doc.length, (from, to, d) => { out.push(d.range(from, to)) })
    return out
  }
  const splice = (was: DecorationSet, add: DecorationSet) => was.map(tr.changes).update({
    filterFrom: first.from, filterTo: last.to, filter: (from, to) => from < first.from || to > last.to, add: ranges(add), sort: true,
  })
  const lines = (was: Set<number>, add: Set<number>) => new Set([...[...was].filter((n) => n < first.number || n > last.number), ...add])
  return {
    deco: splice(v.deco, fresh.deco), atoms: splice(v.atoms, fresh.atoms), key: fresh.key,
    closed: lines(v.closed, fresh.closed), joined: lines(v.joined, fresh.joined), inside: v.inside,
  }
}

function previousTag(state: EditorState, close: SyntaxNode, tag: string): SyntaxNode | null {
  for (let n = close.prevSibling, depth = 0; n; n = n.prevSibling) {
    if (n.name !== 'HTMLTag') continue
    const m = /^<(\/?)([a-z]+)/i.exec(state.sliceDoc(n.from, n.to))
    if (m?.[2].toLowerCase() !== tag) continue
    if (m[1]) depth++
    else if (depth-- === 0) return n
  }
  return null
}
function closingTag(state: EditorState, open: SyntaxNode, tag: string): boolean {
  for (let n = open.nextSibling; n; n = n.nextSibling) {
    if (n.name === 'HTMLTag' && new RegExp(`^</${tag}\\b`, 'i').test(state.sliceDoc(n.from, n.to))) return true
  }
  return false
}

export const drawn = StateField.define<Drawn>({
  create: (state) => draw(state),
  update(v, tr) {
    const quick = !tr.effects.length && partial(v, tr)
    if (quick) return quick
    if (tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState) || tr.effects.some((e) => e.is(toggleFold) || e.is(setSearchQuery))) return draw(tr.state)
    if (searchPanelOpen(tr.state) !== searchPanelOpen(tr.startState)) return draw(tr.state)
    if (tr.selection && keyOf(tr.state) !== v.key) return draw(tr.state)
    return v
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    EditorView.atomicRanges.of((view) => view.state.field(f, false)?.atoms ?? Decoration.none),
  ],
})

export const liveView: Extension = [folds, drawn]
