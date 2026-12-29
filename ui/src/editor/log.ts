import { type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'

export type LogLevel = 'ERROR' | 'WARN' | 'INFO' | 'DEBUG'

const TIMESTAMP_RE = /\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}|\b\d{2}:\d{2}:\d{2}(?:[.,]\d+)?/g
const LEVEL_RE = /(?:^|[\s\[(|=:,])(FATAL|CRITICAL|PANIC|ERROR|ERR|EXCEPTION|WARNING|WARN|NOTICE|INFO|DEBUG|TRACE)(?=$|[\s\])|,=:])/gi

const LEVEL_MAP: Record<string, LogLevel> = {
  FATAL: 'ERROR', CRITICAL: 'ERROR', PANIC: 'ERROR', ERROR: 'ERROR', ERR: 'ERROR', EXCEPTION: 'ERROR',
  WARNING: 'WARN', WARN: 'WARN',
  INFO: 'INFO', NOTICE: 'INFO',
  DEBUG: 'DEBUG', TRACE: 'DEBUG',
}

export function detectLogLevel(line: string): LogLevel | null {
  LEVEL_RE.lastIndex = 0
  const m = LEVEL_RE.exec(line)
  if (!m) return null
  return LEVEL_MAP[m[1].toUpperCase()] ?? null
}

export function isLogFile(name: string): boolean {
  return /\.(log|out)$/i.test(name) || /(?:^|\.)log$/i.test(name)
}

function decorateLogs(view: EditorView): DecorationSet {
  const ranges: Range<Decoration>[] = []
  for (const { from, to } of view.visibleRanges) {
    let pos = from
    while (pos <= to) {
      const line = view.state.doc.lineAt(pos)
      const text = line.text
      const level = detectLogLevel(text)
      if (level === 'ERROR') ranges.push(Decoration.line({ class: 'log-line-error' }).range(line.from))
      else if (level === 'WARN') ranges.push(Decoration.line({ class: 'log-line-warn' }).range(line.from))
      TIMESTAMP_RE.lastIndex = 0
      for (let m = TIMESTAMP_RE.exec(text); m; m = TIMESTAMP_RE.exec(text)) {
        if (m[0].length > 0) ranges.push(Decoration.mark({ class: 'log-time' }).range(line.from + m.index, line.from + m.index + m[0].length))
      }
      LEVEL_RE.lastIndex = 0
      for (let m = LEVEL_RE.exec(text); m; m = LEVEL_RE.exec(text)) {
        const word = m[1]
        const start = line.from + m.index + m[0].indexOf(word)
        const mapped = LEVEL_MAP[word.toUpperCase()]
        if (mapped && word.length > 0) ranges.push(Decoration.mark({ class: `log-${mapped.toLowerCase()}` }).range(start, start + word.length))
      }
      if (line.to >= to) break
      pos = line.to + 1
    }
  }
  return Decoration.set(ranges, true)
}

export const logHighlighter: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet
    constructor(view: EditorView) { this.decorations = decorateLogs(view) }
    update(update: ViewUpdate) {
      if (update.docChanged || update.viewportChanged) this.decorations = decorateLogs(update.view)
    }
  },
  { decorations: (v) => v.decorations },
)
