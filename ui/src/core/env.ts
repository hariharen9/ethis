/** Minimal-diff parser and editor for .env, .ini, and .properties files. */
export interface EnvChange { from: number; to: number; insert: string }

export interface EnvPair {
  kind: 'pair'
  line: number
  lineFrom: number
  lineTo: number
  section: string
  key: string
  /** Offset where the value (including surrounding quotes if any) begins and ends. */
  valueFrom: number
  valueTo: number
  /** Raw unquoted value for display/editing. */
  value: string
  quoted: '"' | "'" | null
  secret: boolean
  /** Inline comment suffix (preserved automatically since valueTo stops before it). */
  exported: boolean
}

export interface EnvSection {
  kind: 'section'
  line: number
  lineFrom: number
  lineTo: number
  name: string
}

export type EnvEntry = EnvPair | EnvSection

const SECRET_RE = /(?:^|[_\-.])(?:secret|token|key|pass(?:word|phrase)?|pwd|auth|credential|private|cert|signature|api[_-]?key|access[_-]?key|client[_-]?secret|webhook|dsn|cookie|session|jwt|bearer)(?:$|[_\-.0-9])/i

export function isEnvFile(name: string): boolean {
  const base = name.split(/[/\\]/).pop() ?? name
  return (
    /^\.env(?:\..+)?$/i.test(base) ||
    /\.env$/i.test(base) ||
    /\.(ini|properties|cfg|conf)$/i.test(base)
  )
}

export function isSecretKey(key: string): boolean {
  return SECRET_RE.test(key)
}

function unquote(raw: string): { value: string; quoted: '"' | "'" | null } {
  if (raw.length >= 2 && ((raw[0] === '"' && raw.at(-1) === '"') || (raw[0] === "'" && raw.at(-1) === "'"))) {
    const q = raw[0] as '"' | "'"
    const inner = raw.slice(1, -1)
    if (q === '"') return { value: inner.replace(/\\(["\\nrt])/g, (_, c) => (c === 'n' ? '\n' : c === 'r' ? '\r' : c === 't' ? '\t' : c)), quoted: q }
    return { value: inner, quoted: q }
  }
  return { value: raw, quoted: null }
}

/** Find end of an unquoted or quoted value, stopping before an unquoted inline comment (` #...`). */
function scanValueEnd(line: string, start: number): number {
  let i = start
  while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++
  if (i >= line.length) return start
  const first = line[i]
  if (first === '"' || first === "'") {
    let j = i + 1
    while (j < line.length) {
      if (first === '"' && line[j] === '\\') { j += 2; continue }
      if (line[j] === first) return j + 1
      j++
    }
    return line.length
  }
  // Unquoted: stop at " #" or "\t#" (whitespace followed by #) to preserve inline comments.
  for (let j = i; j < line.length; j++) {
    if (line[j] === '#' && j > i && (line[j - 1] === ' ' || line[j - 1] === '\t')) {
      let end = j
      while (end > i && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--
      return end
    }
  }
  let end = line.length
  while (end > i && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--
  return end
}

/** Parse LF-normalized .env / .ini / .properties text, preserving exact character offsets. */
export function parseEnv(text: string): EnvEntry[] {
  const entries: EnvEntry[] = []
  if (!text) return entries
  let section = ''
  let pos = 0
  let lineNo = 1
  while (pos <= text.length) {
    const nl = text.indexOf('\n', pos)
    const end = nl < 0 ? text.length : nl
    const line = text.slice(pos, end)
    const trimmed = line.trim()

    if (trimmed && !trimmed.startsWith('#') && !trimmed.startsWith(';')) {
      const sec = /^\[([^\]]+)\]\s*(?:[#;].*)?$/.exec(trimmed)
      if (sec) {
        section = sec[1].trim()
        entries.push({ kind: 'section', line: lineNo, lineFrom: pos, lineTo: end, name: section })
      } else {
        const m = /^(\s*(export\s+)?)([A-Za-z_][A-Za-z0-9_.-]*)(\s*[:=]\s*)/.exec(line)
        if (m) {
          const exported = !!m[2]
          const key = m[3]
          const valStart = pos + m[0].length
          const valEndLocal = scanValueEnd(line, m[0].length)
          const rawVal = line.slice(m[0].length, valEndLocal)
          const { value, quoted } = unquote(rawVal)
          entries.push({
            kind: 'pair',
            line: lineNo,
            lineFrom: pos,
            lineTo: end,
            section,
            key,
            valueFrom: valStart,
            valueTo: pos + valEndLocal,
            value,
            quoted,
            secret: isSecretKey(key),
            exported,
          })
        }
      }
    }
    if (nl < 0) break
    pos = nl + 1
    lineNo++
  }
  return entries
}

/** Encode a new value, preserving quote style when present or quoting if needed. */
export function encodeEnvValue(value: string, quoted: '"' | "'" | null): string {
  if (quoted === "'") {
    if (!value.includes("'")) return `'${value}'`
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
  }
  if (quoted === '"') {
    return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
  }
  if (value === '') return ''
  const needsQuote = /\s#|\n|\r|^\s|\s$/.test(value) || value.includes('"')
  if (!needsQuote) return value
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`
}

/** Return the smallest edit to change a single pair's value, leaving every other byte untouched. */
export function editEnvValue(pair: EnvPair, newValue: string): EnvChange | null {
  if (newValue === pair.value) return null
  return {
    from: pair.valueFrom,
    to: pair.valueTo,
    insert: encodeEnvValue(newValue, pair.quoted),
  }
}

/** Append a new key=value pair at the end of the file. */
export function appendEnvPair(text: string, key: string, value: string): EnvChange {
  const safeKey = key.trim()
  const encoded = encodeEnvValue(value, null)
  const prefix = text.length === 0 ? '' : text.endsWith('\n') ? '' : '\n'
  const suffix = text.endsWith('\n') || text.length === 0 ? '\n' : ''
  return { from: text.length, to: text.length, insert: `${prefix}${safeKey}=${encoded}${suffix}` }
}

/** Delete a single pair line, leaving every other line untouched. */
export function deleteEnvEntry(text: string, entry: EnvPair): EnvChange {
  if (entry.lineTo < text.length && text[entry.lineTo] === '\n') {
    return { from: entry.lineFrom, to: entry.lineTo + 1, insert: '' }
  }
  if (entry.lineFrom > 0 && text[entry.lineFrom - 1] === '\n') {
    return { from: entry.lineFrom - 1, to: entry.lineTo, insert: '' }
  }
  return { from: entry.lineFrom, to: entry.lineTo, insert: '' }
}
