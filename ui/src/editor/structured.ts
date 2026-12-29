import { StateField, type Extension } from '@codemirror/state'
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view'

export interface LintIssue {
  from: number
  to: number
  line: number
  message: string
}

const MAX_LINT_BYTES = 1_000_000

/** Locate the exact character offset of the first JSON syntax error (works across all JS engines). */
function findJsonErrorOffset(text: string): number {
  let i = 0
  const n = text.length
  const ws = () => { while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++ }
  const parseString = (): boolean => {
    if (text[i] !== '"') return false
    i++
    while (i < n) {
      const ch = text[i]
      if (ch === '\\') { i += 2; continue }
      if (ch === '"') { i++; return true }
      if (ch.charCodeAt(0) < 0x20) return false
      i++
    }
    return false
  }
  const parseValue = (): boolean => {
    ws()
    if (i >= n) return false
    const ch = text[i]
    if (ch === '"') return parseString()
    if (ch === '{') {
      i++
      ws()
      if (text[i] === '}') { i++; return true }
      while (i < n) {
        ws()
        if (!parseString()) return false
        ws()
        if (text[i] !== ':') return false
        i++
        if (!parseValue()) return false
        ws()
        if (text[i] === '}') { i++; return true }
        if (text[i] !== ',') return false
        i++
      }
      return false
    }
    if (ch === '[') {
      i++
      ws()
      if (text[i] === ']') { i++; return true }
      while (i < n) {
        if (!parseValue()) return false
        ws()
        if (text[i] === ']') { i++; return true }
        if (text[i] !== ',') return false
        i++
      }
      return false
    }
    if (text.startsWith('true', i)) { i += 4; return true }
    if (text.startsWith('false', i)) { i += 5; return true }
    if (text.startsWith('null', i)) { i += 4; return true }
    const num = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i))
    if (num) { i += num[0].length; return true }
    return false
  }
  if (!parseValue()) return Math.min(i, Math.max(0, n - 1))
  ws()
  return Math.min(i, Math.max(0, n - 1))
}

/** Validate JSON text and map syntax error messages to a document range. */
export function validateJson(text: string): LintIssue | null {
  if (!text.trim() || text.length > MAX_LINT_BYTES) return null
  try {
    JSON.parse(text)
    return null
  } catch (e) {
    const raw = (e as Error).message || 'Invalid JSON'
    const lc = /line\s+(\d+)\s+column\s+(\d+)/i.exec(raw)
    if (lc) {
      const targetLine = Math.max(1, Number(lc[1]))
      const targetCol = Math.max(1, Number(lc[2]))
      let pos = 0
      const lines = text.split('\n')
      const idx = Math.min(targetLine - 1, lines.length - 1)
      for (let i = 0; i < idx; i++) pos += lines[i].length + 1
      const from = Math.min(text.length, pos + Math.max(0, targetCol - 1))
      const to = Math.min(text.length, Math.max(from + 1, pos + lines[idx].length))
      return { from, to: Math.max(from, to), line: idx + 1, message: raw.replace(/^JSON\.parse:\s*/i, '') }
    }
    const pm = /position\s+(\d+)/i.exec(raw)
    const at = pm ? Math.min(Math.max(0, Number(pm[1])), Math.max(0, text.length - 1)) : findJsonErrorOffset(text)
    const line = text.slice(0, at).split('\n').length
    const lineEnd = text.indexOf('\n', at)
    const to = lineEnd < 0 ? text.length : lineEnd
    return { from: at, to: Math.max(at + (at < text.length ? 1 : 0), Math.min(to, at + 16)), line, message: raw }
  }
}

/** Conservative structural checks for YAML (tabs for indentation, unclosed quotes/brackets). */
export function validateYaml(text: string): LintIssue | null {
  if (!text.trim() || text.length > MAX_LINT_BYTES) return null
  const lines = text.split('\n')
  const topKeys = new Map<string, number>()
  let offset = 0
  let inBlock = false
  let blockIndent = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()
    const lineStart = offset
    offset += line.length + 1
    if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') continue
    const indentMatch = /^([ \t]*)/.exec(line)!
    const indent = indentMatch[1]
    if (inBlock) {
      if (indent.length > blockIndent) continue
      inBlock = false
    }
    if (indent.includes('\t')) {
      const col = indent.indexOf('\t')
      return { from: lineStart + col, to: lineStart + col + 1, line: i + 1, message: 'YAML indentation cannot use tabs' }
    }
    if (/[|>][+-]?\s*(?:#.*)?$/.test(trimmed)) {
      inBlock = true
      blockIndent = indent.length
    }
    // Check unmatched quotes on single-line values (skipping comment tails).
    let quote: '"' | "'" | null = null
    let esc = false
    for (let j = 0; j < line.length; j++) {
      const ch = line[j]
      if (quote === '"') {
        if (esc) { esc = false; continue }
        if (ch === '\\') { esc = true; continue }
        if (ch === '"') quote = null
      } else if (quote === "'") {
        if (ch === "'") {
          if (line[j + 1] === "'") j++
          else quote = null
        }
      } else {
        if (ch === '#' && (j === 0 || /\s/.test(line[j - 1]))) break
        if (ch === '"' || ch === "'") quote = ch
      }
    }
    if (quote) {
      return { from: lineStart, to: lineStart + line.length, line: i + 1, message: `Unclosed ${quote === '"' ? 'double' : 'single'} quote` }
    }
    // Check duplicate top-level mapping keys.
    if (indent.length === 0 && !trimmed.startsWith('-')) {
      const kv = /^([A-Za-z0-9_.-]+)\s*:(?:\s|$)/.exec(line)
      if (kv) {
        const key = kv[1]
        if (topKeys.has(key)) {
          return { from: lineStart, to: lineStart + key.length, line: i + 1, message: `Duplicate top-level key "${key}" (first on line ${topKeys.get(key)})` }
        }
        topKeys.set(key, i + 1)
      }
    }
  }
  return null
}

/** Detect indentation used in a JSON string (2 spaces, 4 spaces, or tab). */
export function detectJsonIndent(text: string): string | number {
  const m = /\n([ \t]+)"/.exec(text)
  if (!m) return 2
  if (m[1].startsWith('\t')) return '\t'
  return m[1].length >= 4 ? 4 : 2
}

/** Format JSON preserving detected indentation and trailing newline. Throws if invalid. */
export function formatJson(text: string): string {
  const parsed = JSON.parse(text)
  const indent = detectJsonIndent(text)
  const out = JSON.stringify(parsed, null, indent)
  return text.endsWith('\n') ? out + '\n' : out
}

export function isJsonFile(name: string): boolean {
  return /\.(json|jsonc|webmanifest)$/i.test(name) && !/\.jsonc$/i.test(name)
}

export function isYamlFile(name: string): boolean {
  return /\.(ya?ml)$/i.test(name)
}

/** Create a CodeMirror extension that underlines the first syntax error in JSON or YAML. */
export function structuredLint(kind: 'json' | 'yaml', onIssue?: (issue: LintIssue | null) => void): Extension {
  const check = kind === 'json' ? validateJson : validateYaml
  const build = (docText: string): { deco: DecorationSet; issue: LintIssue | null } => {
    const issue = check(docText)
    if (!issue || issue.from >= docText.length) return { deco: Decoration.none, issue }
    const to = Math.min(docText.length, Math.max(issue.from + 1, issue.to))
    return {
      issue,
      deco: Decoration.set([Decoration.mark({ class: 'cm-lint-error', attributes: { title: issue.message } }).range(issue.from, to)]),
    }
  }
  const field = StateField.define<{ deco: DecorationSet; issue: LintIssue | null }>({
    create(state) {
      const res = build(state.doc.toString())
      onIssue?.(res.issue)
      return res
    },
    update(val, tr) {
      if (!tr.docChanged) return val
      const res = build(tr.state.doc.toString())
      onIssue?.(res.issue)
      return res
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  })
  return field
}
