import { diffArrays } from 'diff'

/** A file as it was opened: what the editor shows, plus what is needed to write it back exactly. */
export interface SourceText {
  raw: string
  bom: boolean
  /** Text with every line ending as "\n". */
  text: string
  /** The original ending of each line; the last line has none. */
  eols: string[]
  /** The ending new lines get. */
  eol: string
}

export function openText(raw: string): SourceText {
  const bom = raw.startsWith('\uFEFF')
  const body = bom ? raw.slice(1) : raw
  const eols: string[] = []
  const counts: Record<string, number> = { '\n': 0, '\r\n': 0, '\r': 0 }
  const text = body.replace(/\r\n?|\n/g, (e) => {
    eols.push(e)
    counts[e]++
    return '\n'
  })
  const eol = Object.keys(counts).reduce((best, e) => (counts[e] > counts[best] ? e : best), '\n')
  return { raw, bom, text, eols, eol }
}

/** Write edited text back, giving every line that survived its original ending. */
export function closeText(src: SourceText, text: string): string {
  if (text === src.text) return src.raw
  const out: string[] = []
  const emit = (line: string, eol: string | undefined) => out.push(line, eol || src.eol)
  let a = 0
  let removed = 0
  for (const part of diffArrays(src.text.split('\n'), text.split('\n'))) {
    if (part.removed) {
      removed = part.value.length
    } else if (part.added) {
      part.value.forEach((line, i) => emit(line, i < removed ? src.eols[a + i] : undefined))
      a += removed
      removed = 0
    } else {
      a += removed
      removed = 0
      for (const line of part.value) emit(line, src.eols[a++])
    }
  }
  out.pop()
  return (src.bom ? '\uFEFF' : '') + out.join('')
}

/** Human label for a file's original line endings. */
export function eolLabel(src: SourceText): 'LF' | 'CRLF' | 'CR' | 'Mixed' {
  if (!src.eols.length) return src.eol === '\r\n' ? 'CRLF' : src.eol === '\r' ? 'CR' : 'LF'
  const unique = new Set(src.eols)
  if (unique.size > 1) return 'Mixed'
  const only = src.eols[0]
  return only === '\r\n' ? 'CRLF' : only === '\r' ? 'CR' : 'LF'
}

/** Explicitly return a new SourceText configured to write all lines with `target` endings. */
export function withEol(src: SourceText, target: '\n' | '\r\n'): SourceText {
  const eols = src.eols.map(() => target)
  const raw = (src.bom ? '\uFEFF' : '') + src.text.replace(/\n/g, target)
  return { ...src, eol: target, eols, raw }
}

/** Return true if converting to `target` actually changes any line ending. */
export function needsEolChange(src: SourceText, target: '\n' | '\r\n'): boolean {
  return src.eols.some((e) => e !== target) || src.eol !== target
}
