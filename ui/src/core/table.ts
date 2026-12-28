/** Reading and editing a pipe table in place. Every edit returns the smallest text change. */
export interface Change { from: number; to: number; insert: string }
export type Align = 'left' | 'center' | 'right' | null

/** from/to is the trimmed content; segFrom/segTo is everything between the pipes. */
export interface Cell { from: number; to: number; segFrom: number; segTo: number }
export interface Row {
  cells: Cell[]
  /** Whole line, including any quote mark or indentation in front. */
  lineFrom: number
  lineTo: number
  lead: boolean
  trail: boolean
  /** End of the row's own text, without trailing spaces. */
  to: number
}
export interface Table { rows: Row[]; delim: Row; aligns: Align[]; cols: number; prefix: string }

const isDelim = /^:?-+:?$/

function parseRow(text: string, lineFrom: number, lineTo: number): Row {
  let from = lineFrom
  while (from < lineTo && /[ \t>]/.test(text[from])) from++
  let to = lineTo
  while (to > from && /\s/.test(text[to - 1])) to--
  const lead = text[from] === '|'
  const cells: Cell[] = []
  let seg = lead ? from + 1 : from
  let trail = false
  const push = (end: number) => {
    let a = seg, b = end
    while (a < b && /\s/.test(text[a])) a++
    while (b > a && /\s/.test(text[b - 1])) b--
    if (a === b) a = b = Math.min(seg + 1, end)
    cells.push({ from: a, to: b, segFrom: seg, segTo: end })
    seg = end + 1
  }
  for (let i = seg; i < to; i++) {
    if (text[i] === '\\') i++
    else if (text[i] === '|') {
      push(i)
      trail = i === to - 1
    }
  }
  if (!trail && seg <= to) push(to)
  return { cells, lineFrom, lineTo, lead, trail, to }
}

export function parseTable(text: string): Table | null {
  const all: Row[] = []
  for (let pos = 0; pos <= text.length; ) {
    let end = text.indexOf('\n', pos)
    if (end < 0) end = text.length
    all.push(parseRow(text, pos, end))
    pos = end + 1
  }
  const [head, delim, ...body] = all
  if (!delim || delim.cells.length !== head.cells.length) return null
  const marks = delim.cells.map((c) => text.slice(c.from, c.to))
  if (!marks.every((m) => isDelim.test(m))) return null
  const aligns = marks.map((m): Align => {
    const l = m.startsWith(':'), r = m.endsWith(':')
    return l && r ? 'center' : l ? 'left' : r ? 'right' : null
  })
  const prefix = /^[ \t>]*/.exec(text.slice(delim.lineFrom, delim.lineTo))![0]
  return { rows: [head, ...body], delim, aligns, cols: head.cells.length, prefix }
}

export const cellValue = (text: string, c: Cell) => text.slice(c.from, c.to).replace(/\\\|/g, '|')
export const encodeCell = (v: string) => v.trim().replace(/\\?\|/g, '\\|').replace(/\s*\n\s*/g, '<br>')

const everyRow = (t: Table) => [t.rows[0], t.delim, ...t.rows.slice(1)]
const segWidth = (c: Cell) => c.segTo - c.segFrom

/** The shared width of a column whose pipes line up, or 0 when they do not. */
function alignedWidth(t: Table, c: number): number {
  const w = segWidth(t.rows[0].cells[c])
  return everyRow(t).every((r) => r.cells[c] && segWidth(r.cells[c]) === w) ? w : 0
}

const padded = (text: string, t: Table) =>
  t.rows.some((r) => r.cells.some((c) => c.to > c.from && c.from > c.segFrom && text[c.segFrom] === ' '))

export function editCell(text: string, t: Table, r: number, c: number, value: string): Change[] {
  const row = t.rows[r]
  const next = encodeCell(value)
  const cell = row.cells[c]
  if (!cell) {
    if (!next) return []
    let insert = row.trail ? '' : ' |'
    for (let i = row.cells.length; i <= c; i++) insert += ` ${i === c ? next : ''} |`
    return [{ from: row.to, to: row.to, insert }]
  }
  if (next === text.slice(cell.from, cell.to)) return []
  const empty = cell.from === cell.to
  const gap = padded(text, t) ? ' ' : ''
  let left = empty ? gap : text.slice(cell.segFrom, cell.from)
  let right = empty ? gap : text.slice(cell.to, cell.segTo)
  const spare = alignedWidth(t, c) - next.length
  if (spare >= (left ? 1 : 0) + (right ? 1 : 0)) {
    if (left.length > right.length) left = ' '.repeat(spare - right.length)
    else right = ' '.repeat(Math.max(0, spare - left.length))
  } else {
    left = left && ' '
    right = right && ' '
  }
  // A backslash right before the pipe would escape it and join two cells.
  if (next.endsWith('\\') && !right) right = ' '
  // Without outer pipes, an empty first or last cell would vanish, so give the row its pipe.
  if (!next && !row.lead && c === 0) left = '|' + (left || ' ')
  if (!next && !row.trail && c === row.cells.length - 1) right = (right || ' ') + '|'
  return [{ from: cell.segFrom, to: cell.segTo, insert: left + next + right }]
}

export function emptyRow(t: Table): string {
  let s = '|'
  for (let c = 0; c < t.cols; c++) s += ' '.repeat(Math.max(2, alignedWidth(t, c))) + '|'
  return s
}

/** Add a row below row r; 0 adds it straight under the header. */
export function insertRow(_text: string, t: Table, r: number): Change[] {
  const at = r === 0 ? t.delim.lineTo : t.rows[r].lineTo
  return [{ from: at, to: at, insert: '\n' + t.prefix + emptyRow(t) }]
}

export function deleteRow(_text: string, t: Table, r: number): Change[] {
  if (r === 0) return []
  return [{ from: t.rows[r].lineFrom - 1, to: t.rows[r].lineTo, insert: '' }]
}

export function moveRow(text: string, t: Table, r: number, to: number): Change[] {
  if (r === to || r < 1 || to < 1 || to >= t.rows.length) return []
  const line = text.slice(t.rows[r].lineFrom, t.rows[r].lineTo)
  const target = t.rows[to]
  const add = to < r
    ? { from: target.lineFrom, to: target.lineFrom, insert: line + '\n' }
    : { from: target.lineTo, to: target.lineTo, insert: '\n' + line }
  return [...deleteRow(text, t, r), add]
}

/** Add an empty column after column c; -1 adds it at the start. */
export function insertColumn(_text: string, t: Table, c: number): Change[] {
  return everyRow(t).flatMap((row) => {
    const fill = row === t.delim ? '---' : '  '
    if (c < 0) {
      const at = row.cells[0].segFrom
      return [{ from: at, to: at, insert: (row.lead || row === t.delim ? '' : '|') + fill + '|' }]
    }
    const cell = row.cells[c]
    if (!cell) return []
    const closes = c < row.cells.length - 1 || row.trail
    return [{ from: cell.segTo, to: cell.segTo, insert: closes ? '|' + fill : ' |' + fill + '|' }]
  })
}

export function deleteColumn(text: string, t: Table, c: number): Change[] {
  if (t.cols < 2) return []
  return everyRow(t).flatMap((row) => {
    const cell = row.cells[c]
    if (!cell) return []
    if (t.cols === 2 && !(row.lead && row.trail)) {
      const other = row.cells[1 - c]
      const from = row.lead ? row.cells[0].segFrom - 1 : row.cells[0].segFrom
      return [{ from, to: row.to, insert: `| ${other ? text.slice(other.from, other.to) : ''} |` }]
    }
    return c < row.cells.length - 1 || row.trail
      ? [{ from: cell.segFrom, to: cell.segTo + 1, insert: '' }]
      : [{ from: cell.segFrom - 1, to: cell.segTo, insert: '' }]
  })
}

export function moveColumn(text: string, t: Table, c: number, to: number): Change[] {
  if (c === to || to < 0 || to >= t.cols) return []
  const lo = Math.min(c, to), hi = Math.max(c, to)
  return everyRow(t).flatMap((row) => {
    if (row.cells.length <= lo) return []
    const segs: string[] = []
    for (let i = lo; i <= hi; i++) segs.push(row.cells[i] ? text.slice(row.cells[i].segFrom, row.cells[i].segTo) : '  ')
    const [moved] = segs.splice(c - lo, 1)
    segs.splice(to - lo, 0, moved)
    const end = row.cells[Math.min(hi, row.cells.length - 1)].segTo
    return [{ from: row.cells[lo].segFrom, to: end, insert: segs.map((x) => (x.endsWith('\\') ? x + ' ' : x)).join('|') }]
  })
}

export function setAlign(_text: string, t: Table, c: number, align: Align): Change[] {
  const cell = t.delim.cells[c]
  const n = Math.max(3, cell.to - cell.from)
  const insert = align === 'center' ? ':' + '-'.repeat(n - 2) + ':'
    : align === 'left' ? ':' + '-'.repeat(n - 1)
    : align === 'right' ? '-'.repeat(n - 1) + ':' : '-'.repeat(n)
  return [{ from: cell.from, to: cell.to, insert }]
}
