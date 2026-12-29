/** Minimal-diff RFC-4180 CSV/TSV parser and editor. Every edit changes only the touched row. */
export interface DelimitedChange { from: number; to: number; insert: string }

export interface DelimitedField {
  /** Exact range inside the source text (including surrounding quotes if quoted). */
  from: number
  to: number
  /** Unescaped display value. */
  value: string
  /** Whether the original field used double-quote wrapping. */
  quoted: boolean
}

export interface DelimitedRow {
  lineFrom: number
  lineTo: number
  fields: DelimitedField[]
}

export interface DelimitedTable {
  delimiter: ',' | '\t'
  rows: DelimitedRow[]
  cols: number
}

export function delimiterFor(name: string): ',' | '\t' | null {
  if (/\.csv$/i.test(name)) return ','
  if (/\.(tsv|tab)$/i.test(name)) return '\t'
  return null
}

function parseRow(text: string, lineFrom: number, lineTo: number, delimiter: ',' | '\t'): DelimitedRow {
  const fields: DelimitedField[] = []
  let i = lineFrom
  while (i <= lineTo) {
    const start = i
    if (text[i] === '"') {
      i++
      let val = ''
      let closed = false
      while (i < lineTo) {
        if (text[i] === '"') {
          if (text[i + 1] === '"') { val += '"'; i += 2 }
          else { i++; closed = true; break }
        } else {
          val += text[i++]
        }
      }
      // Consume anything up to the next delimiter (if malformed trailing chars exist).
      while (i < lineTo && text[i] !== delimiter) i++
      fields.push({ from: start, to: i, value: closed ? val : text.slice(start, i), quoted: closed })
    } else {
      while (i < lineTo && text[i] !== delimiter) i++
      fields.push({ from: start, to: i, value: text.slice(start, i), quoted: false })
    }
    if (i < lineTo && text[i] === delimiter) {
      i++
      // Trailing delimiter means there is one more empty field.
      if (i === lineTo) {
        fields.push({ from: i, to: i, value: '', quoted: false })
        break
      }
    } else {
      break
    }
  }
  return { lineFrom, lineTo, fields }
}

/** Parse LF-normalized CSV/TSV text, keeping exact offsets for every field. */
export function parseDelimited(text: string, delimiter: ',' | '\t'): DelimitedTable {
  const rows: DelimitedRow[] = []
  let cols = 0
  if (text.length === 0) return { delimiter, rows, cols }
  let pos = 0
  while (pos <= text.length) {
    const nl = text.indexOf('\n', pos)
    const end = nl < 0 ? text.length : nl
    // Skip trailing empty line after final newline.
    if (nl < 0 && end === pos && rows.length > 0) break
    const row = parseRow(text, pos, end, delimiter)
    rows.push(row)
    if (row.fields.length > cols) cols = row.fields.length
    if (nl < 0) break
    pos = nl + 1
  }
  return { delimiter, rows, cols }
}

/** Encode a single field value, preserving existing quote style when possible. */
export function encodeDelimitedField(value: string, delimiter: ',' | '\t', keepQuoted = false): string {
  const needsQuote = keepQuoted || value.includes(delimiter) || value.includes('"') || value.includes('\n') || value.includes('\r')
  if (!needsQuote) return value
  return `"${value.replace(/"/g, '""')}"`
}

/** Return the smallest change to update cell (r, c), leaving every other row untouched. */
export function editDelimitedCell(table: DelimitedTable, r: number, c: number, value: string): DelimitedChange[] {
  const row = table.rows[r]
  if (!row) return []
  const field = row.fields[c]
  if (field) {
    if (field.value === value) return []
    const encoded = encodeDelimitedField(value, table.delimiter, field.quoted)
    return [{ from: field.from, to: field.to, insert: encoded }]
  }
  if (value === '') return []
  let insert = ''
  for (let i = row.fields.length; i <= c; i++) {
    insert += table.delimiter + (i === c ? encodeDelimitedField(value, table.delimiter, false) : '')
  }
  return [{ from: row.lineTo, to: row.lineTo, insert }]
}

/** Insert a blank row right after `afterRow` (or at the end). */
export function insertDelimitedRow(text: string, table: DelimitedTable, afterRow: number): DelimitedChange {
  const blank = table.delimiter.repeat(Math.max(0, table.cols - 1))
  if (!table.rows.length) return { from: 0, to: 0, insert: blank }
  const idx = Math.min(Math.max(0, afterRow), table.rows.length - 1)
  const target = table.rows[idx]
  // Insert after the row's content (before its newline if present, else add a newline).
  const insert = `\n${blank}`
  return { from: target.lineTo, to: Math.min(text.length, target.lineTo), insert }
}

/** Delete row `r`, leaving every other row identical. */
export function deleteDelimitedRow(text: string, table: DelimitedTable, r: number): DelimitedChange | null {
  const row = table.rows[r]
  if (!row) return null
  if (row.lineTo < text.length && text[row.lineTo] === '\n') {
    return { from: row.lineFrom, to: row.lineTo + 1, insert: '' }
  }
  if (row.lineFrom > 0 && text[row.lineFrom - 1] === '\n') {
    return { from: row.lineFrom - 1, to: row.lineTo, insert: '' }
  }
  return { from: row.lineFrom, to: row.lineTo, insert: '' }
}
