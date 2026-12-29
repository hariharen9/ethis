/** Where the document comes from and goes to: a terminal session, or the browser on its own. */
export type Kind = 'file' | 'stdin' | 'pr' | 'issue' | 'web'
export type Saved = { ok: true; raw?: string } | { ok: false; theirs: string } | { ok: false; cancelled: true }

export interface Session {
  kind: Kind
  name: string
  /** Folder of a file, or the repository of a PR or issue. */
  place: string
  number?: number
  url?: string
  isNew: boolean
  raw: boolean
  forceRaw?: boolean
  readOnly?: boolean
  line?: number
  col?: number
  breaks: boolean
  canImages: boolean
  preview?: string
  setPreview?(text: string): Promise<void>
  load(): Promise<string>
  save(raw: string): Promise<Saved>
  resolve(src: string): string
  saveImage(file: File): Promise<string>
  /** End the session. */
  close(discard: boolean): Promise<void>
  /** Keep a recovery copy of unsaved text, and the version it was edited from; null when everything is saved. */
  draft(raw: string | null, base: string): void
  /** Unsaved text from before a reload or a closed tab. */
  recover(): Promise<{ text: string; base: string } | null>
  watch(on: { disk: (raw: string) => void; gone: () => void }): void
}

// Not response.text(): that drops the byte order mark.
const decode = async (r: Response) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(await r.arrayBuffer())
const absolute = (src: string) => /^(https?:|data:image\/|blob:)/i.test(src)

export async function terminalSession(): Promise<Session> {
  const info = await (await fetch('api/session')).json()
  let hash = ''
  /** Texts the server has, with the names it gave them. */
  const known = new Map<string, string>()
  let held = { raw: '', hash: '' }
  const knows = (raw: string, h: string) => {
    known.delete(raw)
    known.set(raw, h)
    if (known.size > 5) known.delete(known.keys().next().value!)
    held = { raw, hash: h }
  }
  const load = async () => {
    const r = await fetch('api/doc', { cache: 'no-store' })
    if (!r.ok) throw new Error(await r.text())
    const raw = await decode(r)
    knows(raw, (hash = r.headers.get('X-Hash')!))
    return raw
  }
  const post = async (path: string, body: BodyInit | null, headers: Record<string, string> = {}, method = 'POST') => {
    const r = await fetch(path, { method, body, headers })
    if (!r.ok && r.status !== 409) throw new Error((await r.text()).trim() || `Error ${r.status}`)
    return r
  }
  // Drafts and saves are numbered, so one that arrives late can't replace a newer one.
  let last = 0
  const next = () => (last = Math.max(last + 1, Date.now()))
  interface Draft { raw: string | null; base: string; n: number }
  let timer = 0
  let waiting: Draft | null = null
  let sending: Draft | null = null
  const put = (d: Draft, init: RequestInit = {}) => fetch(`api/draft?n=${d.n}`, { method: d.raw === null ? 'DELETE' : 'PUT', body: d.raw, headers: { 'X-Base': known.get(d.base) ?? '' }, ...init })
  const flush = async () => {
    timer = 0
    if (sending || !waiting) return
    const d = (sending = waiting)
    waiting = null
    try {
      const r = await put(d)
      if (r.ok && d.raw !== null) held = { raw: d.raw, hash: r.headers.get('X-Hash')! }
    } catch { waiting ??= d }
    sending = null
    if (waiting) timer ||= window.setTimeout(flush, 250)
  }
  /** The page is going away. Browsers let only small requests outlive it, so a long text sends just what changed. */
  const flushNow = () => {
    const d = waiting ?? sending
    if (!d) return
    const quiet = () => {}
    if (d.raw === null || d.raw.length < 15000) return void put(d, { keepalive: true }).catch(quiet)
    const enc = new TextEncoder()
    const a = enc.encode(held.raw), b = enc.encode(d.raw)
    let from = 0, tail = 0
    while (from < a.length && from < b.length && a[from] === b[from]) from++
    while (tail < a.length - from && tail < b.length - from && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
    void fetch(`api/draft?n=${d.n}&of=${held.hash}&from=${from}&to=${a.length - tail}`, {
      method: 'PATCH', body: b.slice(from, b.length - tail), headers: { 'X-Base': known.get(d.base) ?? '' }, keepalive: b.length - tail - from < 60000,
    }).catch(quiet)
  }
  return {
    ...info,
    load,
    async setPreview(text) {
      await post('api/preview', text, { 'Content-Type': 'text/html; charset=utf-8' }, 'PUT')
    },
    async save(raw) {
      const n = next()
      const r = await post('api/doc', raw, { 'If-Match': hash, 'X-Seq': String(n), 'Content-Type': 'text/plain; charset=utf-8' }, 'PUT')
      hash = r.headers.get('X-Hash')!
      const body = await decode(r)
      knows(body, hash)
      if (r.ok && waiting && waiting.n < n) waiting = null
      return r.status === 409 ? { ok: false, theirs: body } : { ok: true, raw: body }
    },
    resolve: (src) => {
      if (absolute(src) || !src) return src
      if (/^[a-z][a-z+.-]*:/i.test(src)) return 'about:blank'
      return info.kind === 'file' ? `asset?path=${encodeURIComponent(src.replace(/[?#].*$/, ''))}` : `https://github.com/${info.place}/raw/HEAD/${src.replace(/^\.?\//, '')}`
    },
    async saveImage(file) {
      const r = await post('api/image', file, { 'Content-Type': file.type })
      return r.text()
    },
    async close(discard) {
      clearTimeout(timer)
      await post(`api/close?discard=${discard}`, null)
    },
    draft(raw, base) {
      waiting = { raw, base, n: next() }
      timer ||= window.setTimeout(flush, 250)
    },
    async recover() {
      const r = await fetch('api/draft', { cache: 'no-store' })
      return r.status === 200 ? r.json() : null
    },
    watch({ disk, gone }) {
      const es = new EventSource('api/events')
      let fails = 0
      es.onopen = () => (fails = 0)
      es.addEventListener('disk', async (e) => {
        if ((e as MessageEvent).data !== hash) disk(await load())
      })
      es.onerror = () => {
        if (++fails < 3) return
        es.close()
        gone()
      }
      addEventListener('pagehide', () => { flushNow(); navigator.sendBeacon('api/bye') })
    },
  }
}

export const WELCOME = `# Edit Markdown like a document

Click anywhere and type. Everything you see here is a plain **.md** file, and only the parts you touch will change.

- [x] Open a file from your computer, or drop one here
- [ ] Type \`/\` on an empty line to add a table, code, callout or diagram
- [ ] Select some words to format them
- [ ] Drag the handle beside a block to move it

> [!TIP]
> The blue line in the margin marks what you changed. Click **changes** at the top to review it.

| Shortcut | What it does |
| -------- | ------------ |
| Ctrl+B   | Bold         |
| Ctrl+K   | Link         |
| Ctrl+/   | Show the raw Markdown |
`

export interface WebSession extends Session { open(): Promise<boolean>; take(file: File, handle?: any): Promise<void>; fresh(name: string, raw: string): void }

/** Hold a name for as long as this tab is open. False when another tab has it. */
const claim = (id: string, wait: number) => new Promise<boolean>((done) => {
  const hold = (lock: unknown) => { done(!!lock); return lock ? new Promise<void>(() => {}) : undefined }
  const name = `ethis:${id}`
  void (wait ? navigator.locks.request(name, { signal: AbortSignal.timeout(wait) }, hold) : navigator.locks.request(name, { ifAvailable: true }, hold)).catch(() => done(false))
})

/** Where this tab keeps unsaved text. A new tab takes over the text of one that was closed. */
async function draftKey(): Promise<string> {
  const PRE = 'ethis-draft:'
  let id = ''
  try {
    const mine = sessionStorage.getItem('ethis-tab')
    if (!navigator.locks) id = mine ?? ''
    // After a reload the old page can take a moment to let go of its name.
    else if (mine && await claim(mine, 1000)) id = mine
    else for (const k of Object.keys(localStorage)) if (k.startsWith(PRE) && await claim(k.slice(PRE.length), 0)) { id = k.slice(PRE.length); break }
    if (!id) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')
      if (navigator.locks) await claim(id, 0)
    }
    sessionStorage.setItem('ethis-tab', id)
  } catch { /* storage is turned off */ }
  return PRE + id
}

export async function webSession(): Promise<WebSession> {
  const KEY = await draftKey()
  let handle: any = null
  let current = WELCOME
  let placed = false
  let timer = 0
  let waiting: { raw: string; base: string } | null = null
  const flush = () => {
    clearTimeout(timer)
    timer = 0
    if (!waiting) return
    try { localStorage.setItem(KEY, JSON.stringify({ name: s.name, original: waiting.base, raw: waiting.raw })) } catch { /* storage is full */ }
    waiting = null
  }
  const forget = () => { waiting = null; try { localStorage.removeItem(KEY) } catch { /* storage is turned off */ } }
  const kept = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } })()
  const read = async (f: Blob) => {
    try { return new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(await f.arrayBuffer()) }
    catch { throw new Error('This file is not UTF-8 text, so it could not be saved back safely.') }
  }
  const s: WebSession = {
    kind: 'web', name: 'Untitled.md', place: '', isNew: false, raw: false, breaks: false, canImages: false,
    load: async () => current,
    async save(raw) {
      if (!handle && 'showSaveFilePicker' in window) {
        try { handle = await (window as any).showSaveFilePicker({ suggestedName: s.name, types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'] } }] }) }
        catch { return { ok: false, cancelled: true } }
        s.name = handle.name
        if (kept && !placed) {
          // This is probably the file the recovered text came from, and it may have moved on since.
          placed = true
          const now = await read(await handle.getFile()).catch(() => '')
          if (now && now !== current && now !== raw) { current = now; return { ok: false, theirs: now } }
        }
      } else if (handle) {
        const now = await read(await handle.getFile())
        if (now !== current) { current = now; return { ok: false, theirs: now } }
      }
      if (handle) {
        const w = await handle.createWritable()
        await w.write(raw)
        await w.close()
      } else (await import('./export')).download(s.name, raw, 'text/markdown')
      current = raw
      forget()
      return { ok: true }
    },
    resolve: (src) => (absolute(src) ? src : ''),
    saveImage: async () => { throw new Error('Pasted images need a folder to go in. Open the file with ethis in your terminal, or link to an image online.') },
    close: async () => {},
    draft(raw, base) {
      if (raw === null) return forget()
      waiting = { raw, base }
      timer ||= window.setTimeout(flush, 300)
    },
    recover: async () => (kept?.raw ? { text: kept.raw, base: kept.original } : null),
    watch() { addEventListener('pagehide', flush) },
    fresh(name, raw) { handle = null; placed = true; s.name = name; current = raw },
    async take(file, h) {
      const raw = await read(file)
      handle = h ?? null
      placed = true
      s.name = file.name
      current = raw
    },
    async open() {
      if ('showOpenFilePicker' in window) {
        let h
        try { [h] = await (window as any).showOpenFilePicker({ excludeAcceptAllOption: false, types: [{ description: 'Text, code, data, and Markdown', accept: { 'text/plain': ['.md', '.markdown', '.mdx', '.txt', '.csv', '.tsv', '.tab', '.env', '.ini', '.properties', '.html', '.svg', '.go', '.ts', '.tsx', '.js', '.jsx', '.py', '.rs', '.json', '.yaml', '.yml', '.toml', '.sql', '.sh', '.css', '.xml', '.log'] } }] }) } catch { return false }
        await s.take(await h.getFile(), h)
        return true
      }
      return new Promise((done) => {
        const i = document.createElement('input')
        i.type = 'file'
        i.accept = '.md,.markdown,.mdx,.txt,.csv,.tsv,.tab,.env,.ini,.properties,.html,.svg,.go,.ts,.tsx,.js,.jsx,.py,.rs,.json,.yaml,.yml,.toml,.sql,.sh,.css,.xml,.log,text/*'
        i.onchange = async () => { if (i.files?.[0]) await s.take(i.files[0]); done(!!i.files?.[0]) }
        i.click()
      })
    },
  }
  if (kept?.raw) { s.name = kept.name; current = kept.original }
  return s
}
