import { defaultKeymap, history, historyKeymap, indentLess, indentMore, insertNewlineAndIndent } from '@codemirror/commands'
import { insertNewlineContinueMarkup } from '@codemirror/lang-markdown'
import { bracketMatching, foldGutter, HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { Annotation, Compartment, EditorState, Prec, type Extension, type StateCommand } from '@codemirror/state'
import { drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightTrailingWhitespace, highlightWhitespace, keymap, lineNumbers } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { nudgeBlock, topBlocks, turnInto, type TurnKind } from './blocks'
import { deleteBack, deleteForward, enter, hardBreaks, indent, outdent, rawAt, selectAllInBlock, softEnter } from './commands'
import { blockHandles, changeBars, changes, originalText } from './handles'
import { editorHost, type EditorHost } from './host'
import { linkAt, pendingMarks, protectMarks, toggleMark, typeSpec } from './inline'
import { detectLanguage, ethisLanguage } from './language'
import { isLogFile, logHighlighter } from './log'
import { searchCounter } from './searchcount'
import { isJsonFile, isYamlFile, structuredLint, type LintIssue } from './structured'
import { lineStart } from './lines'
import { liveView } from './live'
import { down, left, right, snapCursor, up, wordLeft, wordRight } from './nav'
import { pasteHandlers } from './paste'
import { slash } from './slash'
import { setCellView } from './tablewidget'

setCellView(() => [liveView])

const code = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier, t.controlKeyword], class: 'tok-key' },
  { tag: [t.string, t.special(t.string), t.regexp, t.inserted], class: 'tok-str' },
  { tag: [t.comment, t.lineComment, t.blockComment], class: 'tok-com' },
  { tag: [t.number, t.bool, t.null, t.atom], class: 'tok-num' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], class: 'tok-fn' },
  { tag: [t.typeName, t.className, t.tagName, t.namespace], class: 'tok-type' },
  { tag: [t.propertyName, t.attributeName], class: 'tok-prop' },
  { tag: [t.deleted, t.invalid], class: 'tok-del' },
])
/** In raw view the syntax itself is drawn in non-photo blue. */
const source = HighlightStyle.define([
  { tag: [t.processingInstruction, t.meta, t.contentSeparator, t.labelName], class: 'src-mark' },
  { tag: t.heading, class: 'src-head' },
  { tag: t.strong, class: 'src-strong' },
  { tag: t.emphasis, class: 'src-em' },
  { tag: [t.link, t.url], class: 'src-link' },
  { tag: t.monospace, class: 'src-code' },
])

const toBlock = (k: TurnKind): StateCommand => ({ state, dispatch }) => {
  const s = turnInto(state, k)
  if (s) dispatch(state.update(s))
  return true
}
const nudge = (d: -1 | 1): StateCommand => ({ state, dispatch }) => {
  const s = nudgeBlock(state, d)
  if (s) dispatch(state.update(s))
  return true
}

export function openLinkEditor(view: EditorView): boolean {
  const { from, to } = view.state.selection.main
  const found = linkAt(view.state, from)
  const a = view.coordsAtPos(found ? found.node.openTo : from), b = view.coordsAtPos(found ? found.node.closeFrom : to, -1)
  if (!a) return false
  view.state.facet(editorHost).link({ left: a.left, right: b?.right ?? a.right, top: a.top, bottom: Math.max(a.bottom, b?.bottom ?? 0) }, from)
  return true
}

const richKeys = keymap.of([
  { key: 'Enter', run: enter, shift: softEnter },
  { key: 'Backspace', run: deleteBack, shift: deleteBack },
  { key: 'Delete', run: deleteForward },
  { key: 'Tab', run: (v) => indent(v) || (rawAt(v.state, v.state.selection.main.head) ? indentMore(v) : true), shift: (v) => outdent(v) || (rawAt(v.state, v.state.selection.main.head) ? indentLess(v) : true) },
  { key: 'ArrowUp', run: up }, { key: 'ArrowDown', run: down },
  { key: 'ArrowLeft', run: left }, { key: 'ArrowRight', run: right },
  { key: 'Mod-ArrowLeft', run: wordLeft }, { key: 'Mod-ArrowRight', run: wordRight },
  { key: 'Mod-b', run: toggleMark('strong') }, { key: 'Mod-i', run: toggleMark('em') },
  { key: 'Mod-e', run: toggleMark('code') }, { key: 'Mod-Shift-x', run: toggleMark('strike') },
  { key: 'Mod-k', run: openLinkEditor, preventDefault: true },
  { key: 'Mod-Alt-0', run: toBlock('text') }, { key: 'Mod-Alt-1', run: toBlock('h1') }, { key: 'Mod-Alt-2', run: toBlock('h2') }, { key: 'Mod-Alt-3', run: toBlock('h3') },
  { key: 'Mod-Shift-7', run: toBlock('number') }, { key: 'Mod-Shift-8', run: toBlock('bullet') }, { key: 'Mod-Shift-9', run: toBlock('todo') },
  { key: 'Alt-Shift-ArrowUp', run: nudge(-1) }, { key: 'Alt-Shift-ArrowDown', run: nudge(1) },
  { key: 'Mod-a', run: selectAllInBlock },
])

const typing = EditorView.inputHandler.of((view, from, to, text) => {
  if (view.composing) return false
  const spec = typeSpec(view.state, from, to, text)
  if (!spec) return false
  view.dispatch(spec)
  return true
})

const openLinks = EditorView.domEventHandlers({
  mousedown(e, view) {
    if (e.button !== 0 || !(e.ctrlKey || e.metaKey)) return false
    const pos = view.posAtCoords({ x: e.clientX, y: e.clientY })
    const link = pos === null ? null : linkAt(view.state, pos)
    if (!link || !/^https?:/i.test(link.url)) return false
    window.open(link.url, '_blank', 'noopener')
    return true
  },
})

const rich: Extension = [
  Prec.high(richKeys), liveView, pendingMarks, protectMarks, snapCursor, typing, slash, blockHandles, pasteHandlers, openLinks,
  EditorView.editorAttributes.of({ class: 'is-rich' }),
  EditorView.contentAttributes.of({ spellcheck: 'true', autocorrect: 'on', autocapitalize: 'on' }),
]
const plain: Extension = [
  keymap.of([{ key: 'Enter', run: (v) => insertNewlineContinueMarkup(v) || insertNewlineAndIndent(v) }, { key: 'Tab', run: indentMore, shift: indentLess }]),
  lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), Prec.high(syntaxHighlighting(source)),
  EditorView.editorAttributes.of({ class: 'is-raw' }),
]
const codeMode: Extension = [
  keymap.of([{ key: 'Enter', run: insertNewlineAndIndent }, { key: 'Tab', run: indentMore, shift: indentLess }]),
  lineNumbers(), foldGutter(), bracketMatching(), highlightActiveLine(), highlightActiveLineGutter(),
  EditorView.editorAttributes.of({ class: 'is-raw is-code' }),
]

export const readView: Extension = [ethisLanguage(), liveView, syntaxHighlighting(code), EditorView.lineWrapping, EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.editorAttributes.of({ class: 'is-rich is-still' })]
export const readRaw: Extension = [ethisLanguage(), syntaxHighlighting(code), syntaxHighlighting(source), EditorView.lineWrapping, EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.editorAttributes.of({ class: 'is-raw is-still' })]

export const readCode: Extension = [syntaxHighlighting(code), EditorView.lineWrapping, EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.editorAttributes.of({ class: 'is-raw is-code is-still' })]

/** Marks edits that come from disk or a reload rather than the person. */
export const outside = Annotation.define<boolean>()

/** Start in the first text, so a page that opens with HTML or a diagram shows it drawn, not as source. */
function firstText(state: EditorState): number {
  const b = topBlocks(state).find((x) => ['heading', 'paragraph', 'list', 'quote'].includes(x.kind))
  return b ? lineStart(state, state.doc.lineAt(b.from)).pos : 0
}

export interface Editor {
  view: EditorView
  setRaw(raw: boolean): void
  setFile(name: string, isCode: boolean): void
  setWrap(on: boolean): void
  setInvisibles(on: boolean): void
}
export function createEditor(o: {
  parent: HTMLElement; doc: string; original: string; host: EditorHost; raw: boolean; isCode?: boolean; readOnly?: boolean; name?: string; breaks: boolean; wrap?: boolean; invisibles?: boolean; onUpdate: (view: EditorView) => void; onLint?: (issue: LintIssue | null) => void
}): Editor {
  const mode = new Compartment()
  const lang = new Compartment()
  const extra = new Compartment()
  const wrap = new Compartment()
  const invisibles = new Compartment()
  let loadId = 0
  const extraFor = (name: string, isCode: boolean): Extension => {
    if (!isCode) return []
    if (isLogFile(name)) return logHighlighter
    if (isJsonFile(name)) return structuredLint('json', o.onLint)
    if (isYamlFile(name)) return structuredLint('yaml', o.onLint)
    return []
  }
  const loadFileLang = (name: string, isCode: boolean) => {
    const id = ++loadId
    if (!isCode) {
      o.onLint?.(null)
      view.dispatch({ effects: [lang.reconfigure(ethisLanguage()), extra.reconfigure([])] })
      return
    }
    o.onLint?.(null)
    const desc = isLogFile(name) ? null : detectLanguage(name)
    view.dispatch({ effects: [lang.reconfigure([]), extra.reconfigure(extraFor(name, true))] })
    if (!desc) return
    void desc.load().then((support) => {
      if (id === loadId && view.dom.isConnected) view.dispatch({ effects: lang.reconfigure(support) })
    })
  }
  const view = new EditorView({
    parent: o.parent,
    state: EditorState.create({
      doc: o.doc,
      extensions: [
        history({ newGroupDelay: 400 }), drawSelection(), dropCursor(),
        ...(o.readOnly ? [EditorState.readOnly.of(true)] : []),
        wrap.of(o.wrap === false ? [] : EditorView.lineWrapping),
        invisibles.of(o.invisibles ? [highlightWhitespace(), highlightTrailingWhitespace()] : []),
        lang.of(o.isCode ? [] : ethisLanguage()), extra.of(o.isCode && o.name ? extraFor(o.name, true) : []), syntaxHighlighting(code), hardBreaks.of(o.breaks), editorHost.of(o.host),
        mode.of(o.isCode ? codeMode : o.raw ? plain : rich),
        originalText.of(o.original), changes, changeBars,
        search({ top: true }), searchCounter, highlightSelectionMatches({ minSelectionLength: 3 }),
        keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap.filter((k) => k.key !== 'Mod-Enter' && k.key !== 'Mod-/')]),
        EditorView.contentAttributes.of({ 'aria-label': 'Document' }),
        EditorView.updateListener.of(() => o.onUpdate(view)),
        EditorView.domEventObservers({ cellupdate: () => o.onUpdate(view) } as any),
      ],
    }),
  })
  if (o.isCode && o.name) loadFileLang(o.name, true)
  else if (!o.raw) view.dispatch({ selection: { anchor: firstText(view.state) } })
  return {
    view,
    setRaw: (raw) => {
      view.dispatch({ effects: mode.reconfigure(raw ? plain : rich), selection: { anchor: view.state.selection.main.head }, scrollIntoView: true })
      view.focus()
    },
    setFile: (name, isCode) => {
      view.dispatch({ effects: mode.reconfigure(isCode ? codeMode : rich) })
      loadFileLang(name, isCode)
    },
    setWrap: (on) => {
      view.dispatch({ effects: wrap.reconfigure(on ? EditorView.lineWrapping : []) })
    },
    setInvisibles: (on) => {
      view.dispatch({ effects: invisibles.reconfigure(on ? [highlightWhitespace(), highlightTrailingWhitespace()] : []) })
    },
  }
}
