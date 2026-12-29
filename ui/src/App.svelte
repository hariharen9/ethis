<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { redo, undo } from '@codemirror/commands'
  import { openSearchPanel } from '@codemirror/search'
  import type { EditorView } from '@codemirror/view'
  import { closeText, eolLabel, needsEolChange, openText, withEol, type SourceText } from './core/eol'
  import { delimiterFor, type DelimitedChange } from './core/csv'
  import { isEnvFile, type EnvChange } from './core/env'
  import { merge3, minimalChanges } from './core/merge'
  import { extractOutline } from './core/outline'
  import { turnKindAt } from './editor/blocks'
  import { changes, setOriginal, turnItems } from './editor/handles'
  import type { Anchor, EditorHost, MenuItem } from './editor/host'
  import { activeMarks, exact, linkAt, setLink, toggleMark, type Mark } from './editor/inline'
  import { insertImages, pasteSpec } from './editor/paste'
  import { imageParts } from './editor/render'
  import { atomAt } from './editor/inline'
  import { detectLanguage } from './editor/language'
  import { isLogFile } from './editor/log'
  import { createEditor, openLinkEditor, outside, type Editor } from './editor/setup'
  import { formatJson, isJsonFile, type LintIssue } from './editor/structured'
  import { closeSlash, runSlash, slash, type SlashItem } from './editor/slash'
  import { topBlocks } from './editor/blocks'
  import { activeCell } from './editor/tablewidget'
  import type { Session, WebSession } from './session'
  import CommandPalette, { type PaletteAction } from './components/CommandPalette.svelte'
  import Dialog from './components/Dialog.svelte'
  import FormatBar from './components/FormatBar.svelte'
  import Icon from './components/Icon.svelte'
  import ImageCard from './components/ImageCard.svelte'
  import LinkCard from './components/LinkCard.svelte'
  import LivePreview from './components/LivePreview.svelte'
  import LogFilter from './components/LogFilter.svelte'
  import Menu from './components/Menu.svelte'
  import Review from './components/Review.svelte'
  import SlashMenu from './components/SlashMenu.svelte'
  import TableView from './components/TableView.svelte'
  import EnvView from './components/EnvView.svelte'

  let { session, raw, latest, recovered }: { session: Session; raw: string; latest: string; recovered?: string } = $props()
  // The session object never changes while the page is open.
  // svelte-ignore state_referenced_locally
  const s = session
  const web = s.kind === 'web' ? (s as WebSession) : null
  const onGitHub = s.kind === 'pr' || s.kind === 'issue'
  const thing = s.kind === 'pr' ? 'pull request' : s.kind === 'issue' ? 'issue' : 'file'
  const mac = /Mac/.test(navigator.platform)
  const mod = mac ? '⌘' : 'Ctrl+'

  // svelte-ignore state_referenced_locally
  let src: SourceText = $state.raw(openText(raw))
  let original = $state.raw('')
  let editor: Editor
  let view: EditorView
  let host_: HTMLElement
  let name = $state(s.name)
  let text = $state.raw('')
  let count = $state(0)
  let words = $state(0)
  let cursorLine = $state(1)
  let cursorCol = $state(1)
  let lineCount = $state(1)
  let showRaw = $state(s.raw)
  let wrapOn = $state(true)
  let invisiblesOn = $state(false)
  let eolDirty = $state(false)
  let paletteOpen = $state(false)
  let gotoOpen = $state(false)
  let gotoValue = $state('')
  let gotoEl = $state<HTMLInputElement | null>(null)
  let isCode = $state(s.raw)
  let lintIssue = $state.raw<LintIssue | null>(null)
  let tableMode = $state(true)
  let envMode = $state(true)
  let previewMode = $state(false)
  const MD_EXT = /\.(md|markdown|mdx|mdown|mkd|mkdn|mdc|qmd)$/i
  const isMdName = (n: string) => MD_EXT.test(n)
  const readOnly = !!s.readOnly
  const csvDelim = $derived(isCode && !s.forceRaw ? delimiterFor(name) : null)
  const isEnv = $derived(isCode && !s.forceRaw && isEnvFile(name))
  const previewKind = $derived<'html' | 'svg' | null>(isCode && !s.forceRaw ? (/\.svg$/i.test(name) ? 'svg' : /\.html?$/i.test(name) ? 'html' : null) : null)
  const isLog = $derived(isCode && !s.forceRaw && isLogFile(name))
  const isJson = $derived(isCode && !s.forceRaw && !readOnly && isJsonFile(name))
  const showTable = $derived(!!csvDelim && tableMode)
  const showEnv = $derived(isEnv && envMode)
  const showPreview = $derived(!!previewKind && previewMode)
  const hideEditor = $derived(showTable || showEnv || showPreview)
  const langLabel = $derived(isCode ? (isLog ? 'Log' : isEnv ? 'Env' : csvDelim === '\t' ? 'TSV' : csvDelim === ',' ? 'CSV' : (detectLanguage(name)?.name ?? 'Plain text')) : '')
  let busy = $state(false)
  let ended = $state<'' | 'saved' | 'closed' | 'lost'>('')
  let toast = $state<{ text: string; bad: boolean } | null>(null)
  let menu = $state.raw<{ anchor: Anchor; items: MenuItem[]; align?: 'left' | 'right'; done?: () => void } | null>(null)
  let format = $state.raw<{ anchor: Anchor; active: Set<string>; kind: string | null; cell: boolean } | null>(null)
  let slashAt = $state.raw<{ anchor: Anchor; query: string } | null>(null)
  let link = $state.raw<{ anchor: Anchor; url: string; editing: boolean; at: number } | null>(null)
  let image = $state.raw<{ anchor: Anchor; src: string; alt: string; from: number; to: number; isNew: boolean } | null>(null)
  let reviewing = $state(false)
  let conflict = $state.raw<{ theirs: string; merged: string | null; saving: boolean } | null>(null)
  let discarding = $state(false)
  let shortcuts = $state(false)
  let dragging = $state(false)
  let quietLink = -1
  let pointer = false

  const dirty = $derived(text !== src.text || eolDirty)
  const eolName = $derived(eolLabel(src))
  const base_ = $derived(closeText(src, src.text))
  const KIND: Record<string, string> = { text: 'Text', h1: 'Heading 1', h2: 'Heading 2', h3: 'Heading 3', h4: 'Heading 4', bullet: 'Bulleted list', number: 'Numbered list', todo: 'To-do list', quote: 'Quote', callout: 'Callout', code: 'Code' }

  let toastTimer = 0
  function say(message: string, bad = false) {
    clearTimeout(toastTimer)
    toast = { text: message, bad }
    toastTimer = window.setTimeout(() => (toast = null), bad ? 7000 : 2200)
  }
  const fail = (e: unknown) => say((e as Error).message, true)

  const host: EditorHost = {
    resolve: s.resolve,
    menu: (anchor, items, done) => { menu = { anchor, items, done } },
    link: (anchor, at) => { link = { anchor, at, editing: true, url: linkAt(view.state, at)?.url ?? '' } },
    image: (anchor, pos) => {
      const a = atomAt(view.state, pos, 1)
      const p = a && imageParts(view.state.sliceDoc(a.from, a.to))
      if (a && p) image = { anchor, ...p, ...a, isNew: false }
    },
    saveImage: async (f) => { try { return await s.saveImage(f) } catch (e) { fail(e); return null } },
    toast: (m) => say(m),
  }

  function refresh() {
    const { state } = view
    const next = state.doc.toString()
    if (next !== text) {
      text = next
      words = next.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0
      s.draft(next === src.text ? null : closeText(src, next), base_)
    }
    const ln = state.doc.lineAt(state.selection.main.head)
    cursorLine = ln.number
    cursorCol = state.selection.main.head - ln.from + 1
    lineCount = state.doc.lines
    count = state.field(changes).count
    float()
  }

  function float() {
    const cell = activeCell
    const v = cell ?? view
    const { main } = v.state.selection
    const rich = !showRaw
    const focused = v.hasFocus
    const at = !cell && rich ? view.state.field(slash, false) : null
    if (at && focused) {
      const c = view.coordsAtPos(at.from)
      slashAt = c ? { anchor: c, query: at.query } : null
    } else slashAt = null
    if (rich && !main.empty && focused && !pointer) {
      const a = v.coordsAtPos(main.from, 1), b = v.coordsAtPos(main.to, -1)
      const one = a && b && Math.abs(a.top - b.top) < 4
      const box = view.contentDOM.getBoundingClientRect()
      const anchor = a && b ? { left: one ? a.left : box.left, right: one ? b.right : box.right, top: a.top, bottom: b.bottom } : null
      const kind = cell ? null : turnKindAt(view.state)
      format = anchor && anchor.bottom > 60 && anchor.top < innerHeight && (cell || kind) ? { anchor, active: activeMarks(v.state), kind: kind && KIND[kind], cell: !!cell } : null
    } else format = null
    if (link?.editing) return
    const l = rich && !cell && main.empty && focused ? linkAt(view.state, main.head) : null
    if (!l) quietLink = -1
    const a = l && l.node.from !== quietLink ? view.coordsAtPos(l.node.openTo, 1) : null
    link = l && a ? { anchor: a, url: l.url, editing: false, at: main.head } : null
  }

  let queued = false
  const later = () => {
    // The slash menu handles keys, so it can't be a frame behind someone typing fast.
    if (view && (slashAt || view.state.field(slash, false))) queueMicrotask(() => { if (view.dom.isConnected) float() })
    if (queued) return
    queued = true
    requestAnimationFrame(() => { queued = false; if (view.dom.isConnected) refresh() })
  }

  /** Replace the text without losing the cursor or undo history. */
  function setText(next: string) {
    view.dispatch({ changes: minimalChanges(view.state.doc.toString(), next), annotations: [outside.of(true), exact.of(true)] })
  }
  function adopt(raw: string) {
    src = openText(raw)
    eolDirty = false
    original = src.text
    view.dispatch({ effects: setOriginal.of(original) })
  }

  async function save(): Promise<boolean> {
    if (readOnly || busy || conflict) return false
    // The screen may not have caught up with the last keystroke yet.
    refresh()
    if (!dirty && !(s.isNew && !text)) return true
    busy = true
    try {
      const sent = view.state.doc.toString()
      const out = closeText(src, sent)
      const r = await s.save(out)
      if (r.ok) {
        const kept = r.raw ?? out
        const stored = openText(kept), typed = view.state.doc.toString()
        s.isNew = false
        name = s.name
        if (stored.text !== sent) {
          // It was stored slightly differently. Take that, but keep what was typed meanwhile.
          const both = typed === sent ? stored.text : merge3(sent, typed, stored.text)
          if (both === null) { src = openText(out); disk(kept); return false }
          src = stored
          setText(both)
        } else src = stored
        eolDirty = false
        refresh()
        s.draft(dirty ? closeText(src, text) : null, base_)
        return true
      }
      if ('theirs' in r) disk(r.theirs, true)
      return false
    } catch (e) {
      fail(e)
      return false
    } finally {
      busy = false
    }
  }

  async function saveOnly() {
    refresh()
    const had = dirty
    if (await save()) say(had ? (onGitHub ? `Updated the ${thing} on GitHub` : web && !('showSaveFilePicker' in window) ? 'Downloaded' : 'Saved') : 'Nothing to save')
  }
  async function finish() {
    if (web) return saveOnly()
    if (readOnly) {
      try { await s.close(false); ended = 'closed'; window.close() } catch (e) { fail(e) }
      return
    }
    refresh()
    const had = dirty
    // Typing can continue while a slow save is running.
    do { if (!(await save())) return; refresh() } while (dirty)
    try {
      await s.close(false)
      ended = had || count ? 'saved' : 'closed'
      window.close()
    } catch (e) { fail(e) }
  }
  async function discard() {
    discarding = false
    try {
      await s.close(true)
      ended = 'closed'
      window.close()
    } catch (e) { fail(e) }
  }

  /** The file changed somewhere else while it was open here. */
  function disk(raw: string, saving = false) {
    const theirs = openText(raw)
    const mine = view.state.doc.toString()
    if (mine === src.text || mine === theirs.text) {
      if (theirs.text !== mine) {
        setText(theirs.text)
        say(`${name} changed on disk. Showing the new version.`)
      }
      adopt(raw)
      refresh()
      return
    }
    reviewing = false
    conflict = { theirs: raw, merged: merge3(src.text, mine, theirs.text), saving }
  }
  function settle(how: 'both' | 'mine' | 'theirs') {
    const c = conflict!
    conflict = null
    if (how === 'both') setText(c.merged!)
    if (how === 'theirs') setText(openText(c.theirs).text)
    adopt(c.theirs)
    refresh()
    view.focus()
    say(how === 'both' ? 'Kept both. Review before you save.' : how === 'mine' ? 'Kept yours. Saving will replace the other version.' : 'Using the other version')
  }

  function setRaw(v: boolean) {
    showRaw = v
    editor.setRaw(v)
  }
  function setTheme() {
    const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches
    document.documentElement.dataset.theme = dark ? 'light' : 'dark'
    try { localStorage.setItem('ethis-theme', dark ? 'light' : 'dark') } catch { /* private window */ }
  }

  const rawNow = () => closeText(src, view.state.doc.toString())
  const base = () => name.replace(/\.[^.]+$/, '') || 'document'
  function moreMenu(e: MouseEvent) {
    const copy = (f: () => Promise<void>) => () => f().then(() => say('Copied'), fail)
    const exp = import('./export')
    const items: MenuItem[] = isCode
      ? [
          { label: 'Copy text', icon: 'copy', run: copy(() => navigator.clipboard.writeText(text)) },
          { label: 'Download', icon: 'download', section: true, run: async () => (await exp).download(name, rawNow(), 'text/plain') },
          { label: 'Find', icon: 'search', hint: `${mod}F`, section: true, run: () => { view.focus(); openSearchPanel(view) } },
          { label: 'Keyboard shortcuts', icon: 'info', run: () => (shortcuts = true) },
          { label: 'Switch light or dark', icon: 'moon', run: setTheme },
          ...(web ? [{ label: 'New document', icon: 'plus', section: true, run: () => replaceDoc(() => { web.fresh('Untitled.md', ''); return Promise.resolve(true) }) }]
            : dirty ? [{ label: 'Discard changes and close', icon: 'trash', danger: true, section: true, run: () => (discarding = true) }] : []),
        ]
      : [
          { label: 'Copy Markdown', icon: 'copy', run: copy(() => navigator.clipboard.writeText(text)) },
          { label: 'Copy for Word or email', icon: 'file', run: copy(async () => (await exp).copyRich(text)) },
          { label: 'Download Markdown', icon: 'download', section: true, run: async () => (await exp).download(/\.\w+$/.test(name) ? name : `${base()}.md`, rawNow(), 'text/markdown') },
          { label: 'Export as HTML', icon: 'code', run: async () => { const x = await exp; x.download(`${base()}.html`, await x.toPage(text, base()), 'text/html') } },
          { label: 'Print or save as PDF', icon: 'print', run: async () => (await exp).print(text, base()) },
          { label: 'Find', icon: 'search', hint: `${mod}F`, section: true, run: () => { view.focus(); openSearchPanel(view) } },
          { label: 'Keyboard shortcuts', icon: 'info', run: () => (shortcuts = true) },
          { label: 'Switch light or dark', icon: 'moon', run: setTheme },
          ...(web ? [{ label: 'New document', icon: 'plus', section: true, run: () => replaceDoc(() => { web.fresh('Untitled.md', ''); return Promise.resolve(true) }) }]
            : dirty ? [{ label: 'Discard changes and close', icon: 'trash', danger: true, section: true, run: () => (discarding = true) }] : []),
        ]
    menu = { anchor: (e.currentTarget as HTMLElement).getBoundingClientRect(), items, align: 'right' }
  }
  function outline(e: MouseEvent) {
    if (isCode) {
      const syms = extractOutline(name, view.state.doc.toString())
      const items: MenuItem[] = syms.map((sym) => ({
        label: '\u2003'.repeat(sym.depth) + sym.label,
        hint: `:${sym.line}`,
        run: () => {
          if (showPreview) previewMode = false
          if (showEnv) envMode = false
          if (showTable) tableMode = false
          queueMicrotask(() => jumpToLine(sym.line))
        },
      }))
      menu = { anchor: (e.currentTarget as HTMLElement).getBoundingClientRect(), items: items.length ? items : [{ label: 'No symbols found', run: () => {} }] }
      return
    }
    const heads = topBlocks(view.state).filter((b) => b.kind === 'heading')
    const items: MenuItem[] = heads.map((b) => ({
      label: '\u2003'.repeat(Math.max(0, +b.node.name.slice(-1) - 1)) + (view.state.sliceDoc(b.from, b.to).split('\n')[0].replace(/^[\s#]+|[\s#]+$/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<[^>]+>|[*_`]/g, '').trim() || 'Untitled'),
      run: () => {
        view.dispatch({ selection: { anchor: b.from } })
        view.scrollDOM.scrollTo({ top: view.lineBlockAt(b.from).top - 24, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
        view.focus()
      },
    }))
    menu = { anchor: (e.currentTarget as HTMLElement).getBoundingClientRect(), items: items.length ? items : [{ label: 'No headings yet', run: () => {} }] }
  }

  async function replaceDoc(get: () => Promise<boolean>) {
    refresh()
    if (dirty && !confirm(`Leave ${name} without saving your changes?`)) return
    try {
      if (!(await get())) return
      const raw = await s.load()
      name = s.name
      src = openText(raw)
      original = src.text
      const nextCode = s.kind === 'web' && !isMdName(name)
      isCode = nextCode
      showRaw = nextCode
      tableMode = true
      envMode = true
      previewMode = false
      lintIssue = null
      editor.setFile(name, nextCode)
      document.title = `${name} - ethis`
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: src.text }, selection: { anchor: 0 }, effects: setOriginal.of(original), annotations: exact.of(true) })
      view.scrollDOM.scrollTop = 0
      s.draft(null, base_)
      refresh()
      view.focus()
    } catch (e) { fail(e) }
  }

  function pickSlash(item: SlashItem) {
    const at = view.state.field(slash)
    if (!at) return
    const anchor = slashAt!.anchor
    const [clear, spec] = runSlash(view.state, at, item)
    view.dispatch(clear)
    if (spec) view.dispatch(spec)
    if (item.image) image = { anchor, src: '', alt: '', from: view.state.selection.main.head, to: view.state.selection.main.head, isNew: true }
    else view.focus()
  }

  function saveImageCard(url: string, alt: string) {
    const i = image!
    image = null
    const target = /[\s()]/.test(url.trim()) ? `<${url.trim()}>` : url.trim()
    const md = `![${alt.replace(/([[\]])/g, '\\$1')}](${target})`
    if (i.isNew) view.dispatch(pasteSpec(view.state, md))
    else {
      const old = view.state.sliceDoc(i.from, i.to)
      const title = /(\s+(?:"[^"]*"|'[^']*'))\)$/.exec(old)?.[1] ?? ''
      view.dispatch({ changes: { from: i.from, to: i.to, insert: md.slice(0, -1) + title + ')' }, annotations: exact.of(true), userEvent: 'input' })
    }
    view.focus()
  }

  function toggleWrap() {
    wrapOn = !wrapOn
    editor.setWrap(wrapOn)
    say(wrapOn ? 'Word wrap on' : 'Word wrap off')
  }
  function toggleInvisibles() {
    invisiblesOn = !invisiblesOn
    editor.setInvisibles(invisiblesOn)
    say(invisiblesOn ? 'Showing whitespace' : 'Hiding whitespace')
  }
  function trimTrailing() {
    const cur = view.state.doc.toString()
    const next = cur.replace(/[ \t]+(?=\n|$)/g, '')
    if (next === cur) { say('No trailing whitespace'); return }
    view.dispatch({ changes: minimalChanges(cur, next), annotations: exact.of(true), userEvent: 'input.trim' })
    refresh()
    say('Trimmed trailing whitespace')
  }
  function convertLineEndings(target: '\n' | '\r\n') {
    if (!needsEolChange(src, target)) { say(`Already ${target === '\r\n' ? 'CRLF' : 'LF'}`); return }
    src = withEol(src, target)
    eolDirty = true
    s.draft(closeText(src, view.state.doc.toString()), base_)
    say(`Line endings set to ${target === '\r\n' ? 'CRLF' : 'LF'} (save to write)`)
  }
  function eolMenu(e: MouseEvent) {
    const items: MenuItem[] = [
      { label: 'Convert line endings to LF (Unix)', active: eolName === 'LF', run: () => convertLineEndings('\n') },
      { label: 'Convert line endings to CRLF (Windows)', active: eolName === 'CRLF', run: () => convertLineEndings('\r\n') },
      { label: 'Trim trailing whitespace', section: true, run: trimTrailing },
    ]
    menu = { anchor: (e.currentTarget as HTMLElement).getBoundingClientRect(), items, align: 'right' }
  }
  function openGoto() {
    gotoValue = `${cursorLine}`
    gotoOpen = true
    void tick().then(() => { gotoEl?.focus(); gotoEl?.select() })
  }
  function submitGoto(e: SubmitEvent) {
    e.preventDefault()
    const m = /^\s*(\d+)(?:\s*:\s*(\d+))?\s*$/.exec(gotoValue)
    if (!m) return
    const ln = Math.min(Math.max(1, Number(m[1])), view.state.doc.lines)
    const line = view.state.doc.line(ln)
    const col = m[2] ? Math.min(Math.max(0, Number(m[2]) - 1), line.length) : 0
    gotoOpen = false
    if (showPreview) previewMode = false
    if (showEnv) envMode = false
    if (showTable) tableMode = false
    queueMicrotask(() => {
      view.dispatch({ selection: { anchor: line.from + col }, scrollIntoView: true })
      view.focus()
      refresh()
    })
  }
  function copyPath() {
    const full = s.place ? `${s.place}/${name}` : name
    void navigator.clipboard.writeText(full).then(() => say('Path copied'), fail)
  }
  const paletteActions = $derived.by((): PaletteAction[] => {
    const copy = (f: () => Promise<void>) => () => f().then(() => say('Copied'), fail)
    const exp = import('./export')
    return [
      { label: 'Go to line…', icon: 'downward', hint: `${mod}G`, run: openGoto },
      { label: 'Find', icon: 'search', hint: `${mod}F`, run: () => { if (showTable) document.querySelector<HTMLInputElement>('.csv-filter')?.focus(); else if (showEnv) document.querySelector<HTMLInputElement>('.env-bar .csv-filter')?.focus(); else { view.focus(); openSearchPanel(view) } } },
      ...(isJson ? [{ label: 'Format JSON', icon: 'code', run: formatCurrentJson }] : []),
      { label: wrapOn ? 'Turn off word wrap' : 'Turn on word wrap', icon: 'alignleft', hint: 'Alt+Z', run: toggleWrap },
      { label: invisiblesOn ? 'Hide invisible characters' : 'Show invisible characters', icon: 'eye', run: toggleInvisibles },
      ...(!readOnly ? [
        { label: 'Trim trailing whitespace', icon: 'trash', run: trimTrailing },
        { label: 'Convert line endings to LF (Unix)', icon: 'text', run: () => convertLineEndings('\n') },
        { label: 'Convert line endings to CRLF (Windows)', icon: 'text', run: () => convertLineEndings('\r\n') },
      ] : []),
      { label: 'Copy file path', icon: 'folder', run: copyPath },
      { label: isCode ? 'Copy text' : 'Copy Markdown', icon: 'copy', run: copy(() => navigator.clipboard.writeText(text)) },
      ...(!isCode ? [
        { label: 'Copy for Word or email', icon: 'file', run: copy(async () => (await exp).copyRich(text)) },
        { label: 'Export as HTML', icon: 'code', run: async () => { const x = await exp; x.download(`${base()}.html`, await x.toPage(text, base()), 'text/html') } },
        { label: 'Print or save as PDF', icon: 'print', run: async () => (await exp).print(text, base()) },
      ] : []),
      { label: 'Download file', icon: 'download', run: async () => (await exp).download(isCode ? name : (/\.\w+$/.test(name) ? name : `${base()}.md`), rawNow(), isCode ? 'text/plain' : 'text/markdown') },
      { label: 'Switch light or dark theme', icon: 'moon', run: setTheme },
      { label: 'Keyboard shortcuts', icon: 'info', run: () => (shortcuts = true) },
      ...(!readOnly ? [{ label: 'Save', icon: 'check', hint: `${mod}S`, run: () => void saveOnly() }] : []),
      ...(!web ? [{ label: readOnly ? 'Close' : 'Save and close', icon: 'check', hint: `${mod}Enter`, run: () => void finish() }] : []),
    ]
  })

  function keys(e: KeyboardEvent) {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      toggleWrap()
      return
    }
    const m = mac ? e.metaKey : e.ctrlKey
    if (!m || e.altKey) return
    const k = e.key.toLowerCase()
    if (k === 'p' && e.shiftKey) { e.preventDefault(); paletteOpen = !paletteOpen }
    else if (k === 'g' && !e.shiftKey && !activeCell && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); openGoto() }
    else if (k === 's') { e.preventDefault(); void saveOnly() }
    else if (k === 'f') {
      e.preventDefault()
      if (showTable) document.querySelector<HTMLInputElement>('.csv-filter')?.focus()
      else if (showEnv) document.querySelector<HTMLInputElement>('.env-bar .csv-filter')?.focus()
      else openSearchPanel(view)
    }
    else if (k === 'enter' && !web) { e.preventDefault(); void finish() }
    else if (k === '/') {
      e.preventDefault()
      if (csvDelim) tableMode = !tableMode
      else if (isEnv) envMode = !envMode
      else if (previewKind) previewMode = !previewMode
      else if (!isCode) setRaw(!showRaw)
    }
    else if (k === 'o' && web) { e.preventDefault(); void replaceDoc(web.open) }
    else if ((k === 'z' || k === 'y') && e.target === document.body) { e.preventDefault(); (k === 'y' || e.shiftKey ? redo : undo)(view) }
  }

  function applyCsvChange(ch: DelimitedChange) {
    if (readOnly) return
    view.dispatch({ changes: ch, annotations: exact.of(true), userEvent: 'input.table' })
    refresh()
  }
  function applyEnvChange(ch: EnvChange) {
    if (readOnly) return
    view.dispatch({ changes: ch, annotations: exact.of(true), userEvent: 'input.env' })
    refresh()
  }
  function copyValue(val: string) {
    void navigator.clipboard.writeText(val).then(() => say('Copied'), fail)
  }
  function formatCurrentJson() {
    if (!isJson) return
    const cur = view.state.doc.toString()
    try {
      const next = formatJson(cur)
      if (next === cur) { say('Already formatted'); return }
      view.dispatch({ changes: minimalChanges(cur, next), annotations: exact.of(true), userEvent: 'input.format' })
      refresh()
      say('Formatted JSON')
    } catch (e) { fail(e) }
  }
  function jumpToLint() {
    if (!lintIssue) return
    view.dispatch({ selection: { anchor: Math.min(lintIssue.from, view.state.doc.length) }, scrollIntoView: true })
    view.focus()
  }
  function jumpToLine(lineNumber: number) {
    const ln = Math.min(Math.max(1, lineNumber), view.state.doc.lines)
    const line = view.state.doc.line(ln)
    view.dispatch({ selection: { anchor: line.from }, scrollIntoView: true })
    view.focus()
  }

  onMount(() => {
    original = src.text
    editor = createEditor({
      parent: host_, doc: recovered !== undefined ? openText(recovered).text : src.text, original, host, raw: s.raw, isCode: s.raw, readOnly, name: s.name, breaks: s.breaks, onUpdate: later, onLint: (i) => (lintIssue = i),
    })
    view = editor.view
    view.dom.addEventListener('cellupdate', later)
    ;(window as any).__ethis = { view }
    if (s.line && s.line > 0) {
      const ln = Math.min(Math.max(1, s.line), view.state.doc.lines)
      const line = view.state.doc.line(ln)
      const col = s.col && s.col > 0 ? Math.min(s.col - 1, line.length) : 0
      view.dispatch({ selection: { anchor: line.from + col }, scrollIntoView: true })
    }
    refresh()
    view.focus()
    document.title = `${name} - ethis`
    if (recovered !== undefined) say('Your unsaved edits are back')
    // Before the session's own listener, so the last keystroke is in what it sends.
    const flush = () => refresh()
    addEventListener('pagehide', flush)
    s.watch({ disk: (r) => disk(r), gone: () => { if (!ended) ended = 'lost' } })
    const leave = (e: BeforeUnloadEvent) => { if (dirty && !ended) e.preventDefault() }
    addEventListener('beforeunload', leave)
    if (latest !== raw) disk(latest)
    return () => { removeEventListener('beforeunload', leave); removeEventListener('pagehide', flush); view.destroy() }
  })

  const saveLabel = $derived(web ? ('showSaveFilePicker' in window ? 'Save' : 'Download') : (readOnly || !dirty) ? 'Close' : onGitHub ? 'Update and close' : 'Save and close')
  const changeLabel = $derived(count === 0 ? 'No changes' : count === 1 ? '1 change' : `${count} changes`)
</script>

<svelte:window onkeydown={keys}
  onpointerdown={(e) => { if (host_.contains(e.target as Node)) pointer = true }}
  onpointerup={() => { if (pointer) { pointer = false; later() } }}
  onresize={later}
  ondragover={(e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); dragging = !!web } }}
  ondragleave={(e) => { if (!e.relatedTarget) dragging = false }}
  ondrop={(e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }}
  ondropcapture={(e) => {
    dragging = false
    const f = e.dataTransfer?.files[0]
    if (web && f && !f.type.startsWith('image/')) {
      e.preventDefault()
      // Otherwise the editor would also insert the file's text into this document.
      e.stopPropagation()
      const h = (e.dataTransfer!.items[0] as any).getAsFileSystemHandle?.()
      void replaceDoc(async () => { await web.take(f, await h); return true })
    }
  }} />

<div class="app" inert={!!ended}>
  <header class="top">
    <button type="button" class="tool" title={isCode ? 'Jump to symbol or key' : 'Jump to a heading'} aria-label={isCode ? 'Jump to symbol or key' : 'Jump to a heading'} onclick={outline}><Icon name="outline" /></button>
    <div class="where">
      {#if s.place && s.url}<a href={s.url} target="_blank" rel="noreferrer noopener" title="Open on GitHub">{s.place} #{s.number}</a>{:else if s.place}<span class="folder" title={s.place}>{s.place}</span>{/if}
      <h1 title={name}>{name}</h1>
      {#if readOnly}<span class="ro-badge" title="Opened with --read"><Icon name="lock" />Read-only</span>{/if}
      {#if dirty}<span class="dot" title="Not saved yet" role="img" aria-label="Not saved yet"></span>{/if}
    </div>
    <div class="acts">
      {#if web}<button type="button" class="plain" onclick={() => replaceDoc(web.open)}><Icon name="folder" />Open</button>{/if}
      <button type="button" class={['plain count', { has: count > 0 }]} disabled={!count} onclick={() => (reviewing = true)}>{changeLabel}</button>
      {#if isJson}<button type="button" class="plain" title="Format JSON (does not run automatically on save)" onclick={formatCurrentJson}>Format</button>{/if}
      {#if csvDelim}
        <div class="seg" role="group" aria-label="View">
          <button class={{ on: tableMode }} type="button" aria-pressed={tableMode} title="Table ({mod}/)" onclick={() => (tableMode = true)}>Table</button>
          <button class={{ on: !tableMode }} type="button" aria-pressed={!tableMode} title="Raw ({mod}/)" onclick={() => { tableMode = false; queueMicrotask(() => view.focus()) }}>Raw</button>
        </div>
      {:else if isEnv}
        <div class="seg" role="group" aria-label="View">
          <button class={{ on: envMode }} type="button" aria-pressed={envMode} title="Keys ({mod}/)" onclick={() => (envMode = true)}>Keys</button>
          <button class={{ on: !envMode }} type="button" aria-pressed={!envMode} title="Raw ({mod}/)" onclick={() => { envMode = false; queueMicrotask(() => view.focus()) }}>Raw</button>
        </div>
      {:else if previewKind}
        <div class="seg" role="group" aria-label="View">
          <button class={{ on: previewMode }} type="button" aria-pressed={previewMode} title="Preview ({mod}/)" onclick={() => (previewMode = true)}>Preview</button>
          <button class={{ on: !previewMode }} type="button" aria-pressed={!previewMode} title="Source ({mod}/)" onclick={() => { previewMode = false; queueMicrotask(() => view.focus()) }}>Source</button>
        </div>
      {:else if isCode}
        <span class="lang-badge" title="Detected language">{langLabel}</span>
      {:else}
        <div class="seg" role="group" aria-label="View">
          <button class={{ on: !showRaw }} type="button" aria-pressed={!showRaw} title="Rich page ({mod}/)" onclick={() => showRaw && setRaw(false)}>Page</button>
          <button class={{ on: showRaw }} type="button" aria-pressed={showRaw} title="Raw Markdown ({mod}/)" onclick={() => !showRaw && setRaw(true)}>Markdown</button>
        </div>
      {/if}
      <button type="button" class="tool" title="Copy, export and more" aria-label="Copy, export and more" onclick={moreMenu}><Icon name="more" /></button>
      <button type="button" class="solid" title={web ? `${mod}S` : `${mod}Enter. ${mod}S saves without closing.`} disabled={busy} onclick={finish}>{busy ? 'Saving…' : saveLabel}</button>
    </div>
  </header>
  {#if readOnly}
    <div class="ro-banner" role="status"><Icon name="lock" /><span>Read-only mode — changes are disabled</span></div>
  {/if}
  {#if lintIssue}
    <button type="button" class="lint-bar" onclick={jumpToLint}>
      <strong>Line {lintIssue.line}:</strong> {lintIssue.message}
    </button>
  {/if}
  {#if isLog}
    <LogFilter {text} onJump={jumpToLine} />
  {/if}
  <main class="main-wrap">
    <div class="editor-host" bind:this={host_} hidden={hideEditor} onscrollcapture={later}></div>
    {#if showTable && csvDelim}
      <TableView {text} {original} delimiter={csvDelim} onChange={applyCsvChange} />
    {:else if showEnv}
      <EnvView {text} {original} onChange={applyEnvChange} onCopy={copyValue} />
    {:else if showPreview && previewKind}
      <LivePreview {text} kind={previewKind} previewUrl={s.preview} setPreview={s.setPreview} />
    {/if}
  </main>
  <footer class="status" aria-live="off">
    {#if readOnly}<span class="st-pill is-static" title="Opened with --read">Read-only</span>{/if}
    {#if !isCode}<span class="st-item">{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>{/if}
    <button type="button" class="st-pill" title="Go to line ({mod}G)" onclick={openGoto}>Ln {cursorLine}, Col {cursorCol}</button>
    <button type="button" class="st-pill" title="Line endings (click to convert)" onclick={eolMenu}>{eolName}</button>
    {#if src.bom}<span class="st-pill is-static" title="Byte order mark preserved on save">BOM</span>{/if}
    <span class="st-pill is-static" title="Encoding">UTF-8</span>
  </footer>
</div>

{#if paletteOpen}
  <CommandPalette actions={paletteActions} close={() => { paletteOpen = false; view.focus() }} />
{/if}
{#if gotoOpen}
  <Dialog title="Go to line" close={() => { gotoOpen = false; view.focus() }}>
    <form class="goto-form" onsubmit={submitGoto}>
      <label for="goto-input">Line (or line:col, 1–{lineCount})</label>
      <input id="goto-input" bind:this={gotoEl} class="goto-input" placeholder="e.g. 42 or 42:10" bind:value={gotoValue} />
      <div class="goto-acts">
        <button type="button" class="plain" onclick={() => { gotoOpen = false; view.focus() }}>Cancel</button>
        <button type="submit" class="solid">Jump</button>
      </div>
    </form>
  </Dialog>
{/if}

{#if slashAt}
  <SlashMenu anchor={slashAt.anchor} query={slashAt.query} pick={pickSlash} close={() => view.dispatch({ effects: closeSlash.of(null) })} />
{/if}
{#if format && !menu && !link?.editing}
  <FormatBar anchor={format.anchor} active={format.active} kind={format.kind}
    toggle={(m: Mark) => { const v = activeCell ?? view; toggleMark(m)(v); v.focus(); later() }}
    link={format.cell ? null : () => openLinkEditor(view)}
    turn={format.cell ? null : (at) => (menu = { anchor: at, items: turnItems(view) })} />
{/if}
{#if link && !menu}
  {#key `${link.editing}${link.url}`}
    <LinkCard anchor={link.anchor} url={link.url} editing={link.editing}
      edit={() => (link = { ...link!, editing: true })}
      follow={/^(https?:|mailto:)/i.test(link.url) ? () => window.open(link!.url, '_blank', 'noopener') : null}
      save={(url) => { link = null; view.dispatch(setLink(view.state, url)); view.focus() }}
      close={() => { quietLink = linkAt(view.state, view.state.selection.main.head)?.node.from ?? -1; link = null; view.focus() }} />
  {/key}
{/if}
{#if image}
  <ImageCard anchor={image.anchor} src={image.src} alt={image.alt} isNew={image.isNew} canUpload={s.canImages}
    save={saveImageCard}
    upload={(f) => { image = null; void insertImages(view, [f]).then(() => view.focus()) }}
    remove={() => { const i = image!; image = null; view.dispatch({ changes: { from: i.from, to: i.to }, annotations: exact.of(true), userEvent: 'delete' }); view.focus() }}
    close={() => { image = null; view.focus() }} />
{/if}
{#if menu}
  {#key menu}
    <Menu anchor={menu.anchor} items={menu.items} align={menu.align} close={(back) => { const m = menu; menu = null; m?.done?.(); if (back) view.focus(); later() }} />
  {/key}
{/if}

{#if reviewing}
  <Review before={original} after={text} {host} breaks={s.breaks} {isCode} fileName={name} finishLabel={saveLabel}
    undo={(c) => { view.dispatch({ changes: c.undo, annotations: exact.of(true), userEvent: 'undo.change' }); void tick() }}
    close={() => { reviewing = false; view.focus() }}
    finish={() => { reviewing = false; void finish() }} />
{/if}
{#if conflict}
  <Dialog title={onGitHub ? `This ${thing} changed on GitHub` : `${name} changed on disk`} close={null}>
    <p>{onGitHub ? 'Someone edited the description' : 'Another program changed the file'} while you were editing. Nothing has been overwritten.</p>
    <p>{conflict.merged !== null ? 'Your edits are in different places, so both can be kept.' : 'You both changed the same lines, so choose which version to keep. You can undo your choice.'}</p>
    {#snippet footer()}
      <button type="button" class="plain" onclick={() => settle('theirs')}>Use theirs</button>
      <button type="button" class={conflict!.merged === null ? 'solid' : 'plain'} onclick={() => settle('mine')}>Keep mine</button>
      {#if conflict!.merged !== null}<button type="button" class="solid" onclick={() => settle('both')}>Keep both</button>{/if}
    {/snippet}
  </Dialog>
{/if}
{#if discarding}
  <Dialog title="Discard your changes?" close={() => (discarding = false)}>
    <p>Edits since your last save will be lost. The {thing} stays as it was then.</p>
    {#snippet footer()}
      <button type="button" class="plain" onclick={() => (discarding = false)}>Keep editing</button>
      <button type="button" class="solid danger" onclick={discard}>Discard and close</button>
    {/snippet}
  </Dialog>
{/if}
{#if shortcuts}
  <Dialog title="Keyboard shortcuts" close={() => { shortcuts = false; view.focus() }}>
    <dl class="keys">
      {#each [
        ['Add a block', '/'], ['Bold', `${mod}B`], ['Italic', `${mod}I`], ['Code', `${mod}E`], ['Strikethrough', `${mod}Shift+X`], ['Link', `${mod}K`],
        ['Heading 1, 2 or 3', `${mod}Alt+1, 2, 3`], ['Plain text', `${mod}Alt+0`], ['Numbered, bulleted or to-do list', `${mod}Shift+7, 8, 9`],
        ['Move a block', 'Alt+Shift+↑ ↓'], ['Nest a list item', 'Tab'], ['Line break', 'Shift+Enter'],
        ['Command palette', `${mod}Shift+P`], ['Go to line', `${mod}G`], ['Toggle word wrap', 'Alt+Z'],
        ['Page or Markdown', `${mod}/`], ['Find', `${mod}F`], ['Save', `${mod}S`], ...(web ? [] : [['Save and close', `${mod}Enter`]]),
      ] as [what, how]}
        <div><dt>{what}</dt><dd><kbd>{how}</kbd></dd></div>
      {/each}
    </dl>
    {#snippet footer()}<button type="button" class="solid" onclick={() => { shortcuts = false; view.focus() }}>Close</button>{/snippet}
  </Dialog>
{/if}
{#if dragging}<div class="dropzone">Drop to open</div>{/if}
{#if ended}
  <div class="ended">
    <div>
      <h2>{ended === 'saved' ? `${name} is saved` : ended === 'closed' ? 'Closed' : 'The terminal session has ended'}</h2>
      {#if ended === 'lost' && dirty}
        <p>Your last edits were not saved. Copy them before you close this window.</p>
        <button type="button" class="solid" onclick={() => navigator.clipboard.writeText(text).then(() => say('Copied'), fail)}>Copy Markdown</button>
      {:else}
        <p>You can close this window and go back to your terminal.</p>
      {/if}
    </div>
  </div>
{/if}
{#if toast}<div class={['toast', { bad: toast.bad }]} role="status">{toast.text}</div>{/if}
