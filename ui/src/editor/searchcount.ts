import { getSearchQuery, searchPanelOpen, setSearchQuery } from '@codemirror/search'
import type { EditorState, Extension } from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'

const MAX_MATCHES = 1000

export interface MatchCount {
  current: number
  total: number
  capped: boolean
}

/** Count search matches in the document and find the 1-based index of the active selection. */
export function countSearchMatches(state: EditorState): MatchCount | null {
  const q = getSearchQuery(state)
  if (!q.valid || !q.search) return null
  const sel = state.selection.main
  let total = 0
  let current = 0
  let capped = false
  const cur = q.getCursor(state.doc)
  for (let step = cur.next(); !step.done; step = cur.next()) {
    total++
    if (current === 0 && step.value.from === sel.from && step.value.to === sel.to) {
      current = total
    }
    if (total >= MAX_MATCHES) {
      capped = !cur.next().done
      break
    }
  }
  return { current, total, capped }
}

/** Format the match counter text for the Find bar. */
export function formatMatchCount(c: MatchCount): string {
  if (c.total === 0) return 'No matches'
  const totalLabel = c.capped ? `${c.total}+` : `${c.total}`
  if (c.current > 0) return `${c.current} / ${totalLabel}`
  return c.total === 1 && !c.capped ? '1 match' : `${totalLabel} matches`
}

function updateBadge(view: EditorView) {
  const panel = view.dom.querySelector<HTMLElement>('.cm-search')
  if (!panel) return
  let badge = panel.querySelector<HTMLElement>('.cm-search-count')
  const count = searchPanelOpen(view.state) ? countSearchMatches(view.state) : null
  if (!count) {
    badge?.remove()
    return
  }
  if (!badge) {
    badge = document.createElement('span')
    badge.className = 'cm-search-count'
    badge.setAttribute('aria-live', 'polite')
    const input = panel.querySelector('input[name="search"]')
    if (input) input.after(badge)
    else panel.prepend(badge)
  }
  badge.textContent = formatMatchCount(count)
  badge.classList.toggle('is-empty', count.total === 0)
}

/** Displays "3 / 14" (or "No matches" in soft red) inside CodeMirror's search bar. */
export const searchCounter: Extension = ViewPlugin.fromClass(
  class {
    constructor(readonly view: EditorView) {
      queueMicrotask(() => updateBadge(view))
    }
    update(u: ViewUpdate) {
      const openChanged = searchPanelOpen(u.state) !== searchPanelOpen(u.startState)
      const queryChanged = u.transactions.some((tr) => tr.effects.some((e) => e.is(setSearchQuery)))
      if (openChanged || queryChanged || (searchPanelOpen(u.state) && (u.docChanged || u.selectionSet))) {
        queueMicrotask(() => { if (this.view.dom.isConnected) updateBadge(this.view) })
      }
    }
  },
)
