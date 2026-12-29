/** Lightweight regex-based symbol outline for code and config files (no LSP needed). */
export interface OutlineItem {
  line: number
  pos: number
  label: string
  kind: string
  depth: number
}

function lineOffsets(text: string): number[] {
  const offs = [0]
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') offs.push(i + 1)
  }
  return offs
}

function push(out: OutlineItem[], offs: number[], idx: number, label: string, kind: string, depth = 0) {
  const clean = label.trim()
  if (!clean) return
  out.push({ line: idx + 1, pos: offs[idx] ?? 0, label: clean, kind, depth })
}

/** Extract jumpable symbols/keys for a code or config filename. */
export function extractOutline(name: string, text: string): OutlineItem[] {
  const ext = (name.split('.').pop() ?? '').toLowerCase()
  const base = (name.split(/[/\\]/).pop() ?? name).toLowerCase()
  const lines = text.split('\n')
  const offs = lineOffsets(text)
  const out: OutlineItem[] = []

  // JSON: top-level keys (depth 0 keys inside root object)
  if (ext === 'json' || ext === 'webmanifest') {
    let depth = 0
    let inStr = false
    let esc = false
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      if (depth === 1) {
        const m = /^\s*"((?:\\.|[^"\\])+)"\s*:/.exec(line)
        if (m) push(out, offs, i, m[1], 'key', 0)
      }
      for (let j = 0; j < line.length; j++) {
        const ch = line[j]
        if (inStr) {
          if (esc) esc = false
          else if (ch === '\\') esc = true
          else if (ch === '"') inStr = false
        } else {
          if (ch === '"') inStr = true
          else if (ch === '{' || ch === '[') depth++
          else if (ch === '}' || ch === ']') depth = Math.max(0, depth - 1)
        }
      }
    }
    return out
  }

  // YAML: top-level and 1st-level nested keys
  if (ext === 'yaml' || ext === 'yml') {
    let inBlock = false
    let blockIndent = 0
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') continue
      const indent = /^(\s*)/.exec(line)![1].length
      if (inBlock) {
        if (indent > blockIndent) continue
        inBlock = false
      }
      if (/[|>][+-]?\s*(?:#.*)?$/.test(trimmed)) {
        inBlock = true
        blockIndent = indent
      }
      if (indent === 0) {
        const m = /^([A-Za-z0-9_.-]+|"[^"]+"|'[^']+')\s*:/.exec(line)
        if (m) push(out, offs, i, m[1].replace(/^['"]|['"]$/g, ''), 'key', 0)
      } else if (indent === 2) {
        const m = /^\s{2}([A-Za-z0-9_.-]+)\s*:/.exec(line)
        if (m) push(out, offs, i, m[1], 'key', 1)
      }
    }
    return out
  }

  // TOML / INI / conf / cfg
  if (ext === 'toml' || ext === 'ini' || ext === 'cfg' || ext === 'conf') {
    for (let i = 0; i < lines.length; i++) {
      const m = /^\s*\[\[?([^\]]+)\]\]?\s*(?:[#;].*)?$/.exec(lines[i])
      if (m) push(out, offs, i, `[${m[1].trim()}]`, 'section', 0)
    }
    return out
  }

  // Go
  if (ext === 'go') {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      let m: RegExpExecArray | null
      if ((m = /^func\s+(\([^)]+\)\s*)?([A-Za-z_]\w*)\s*\(/.exec(l))) {
        push(out, offs, i, m[1] ? `${m[1].trim()} ${m[2]}()` : `${m[2]}()`, 'func', m[1] ? 1 : 0)
      } else if ((m = /^type\s+([A-Za-z_]\w*)\s+(struct|interface)\b/.exec(l))) {
        push(out, offs, i, `${m[1]} (${m[2]})`, 'type', 0)
      }
    }
    return out
  }

  // JS / TS / JSX / TSX / Svelte / Vue / MJS / CJS
  if (/^(?:[mc]?[jt]sx?|svelte|vue)$/.test(ext)) {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      let m: RegExpExecArray | null
      if ((m = /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)\s*\(/.exec(l))) {
        push(out, offs, i, `${m[1]}()`, 'func', l.startsWith('  ') || l.startsWith('\t') ? 1 : 0)
      } else if ((m = /^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(l))) {
        push(out, offs, i, m[1], 'class', 0)
      } else if ((m = /^\s*(?:export\s+)?(interface|type)\s+([A-Za-z_$][\w$]*)/.exec(l))) {
        push(out, offs, i, `${m[2]}`, m[1], 0)
      } else if ((m = /^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/.exec(l))) {
        push(out, offs, i, m[1], 'export', 0)
      }
    }
    return out
  }

  // Python
  if (ext === 'py' || ext === 'pyw') {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      const m = /^(\s*)(class|async\s+def|def)\s+([A-Za-z_]\w*)/.exec(l)
      if (m) {
        const depth = m[1].includes('\t') ? m[1].length : Math.floor(m[1].length / 4)
        push(out, offs, i, m[2] === 'class' ? m[3] : `${m[3]}()`, m[2] === 'class' ? 'class' : 'func', Math.min(depth, 2))
      }
    }
    return out
  }

  // Rust
  if (ext === 'rs') {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      let m: RegExpExecArray | null
      if ((m = /^(\s*)(?:pub(?:\([^)]*\))?\s+)?(?:async\s+|unsafe\s+)?fn\s+([A-Za-z_]\w*)/.exec(l))) {
        push(out, offs, i, `${m[2]}()`, 'func', m[1].length ? 1 : 0)
      } else if ((m = /^\s*(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait|mod)\s+([A-Za-z_]\w*)/.exec(l))) {
        push(out, offs, i, m[2], m[1], 0)
      } else if ((m = /^\s*impl(?:<[^>]*>)?\s+([A-Za-z_][\w:<>,\s]*?)\s*\{/.exec(l))) {
        push(out, offs, i, `impl ${m[1].trim()}`, 'impl', 0)
      }
    }
    return out
  }

  // Shell / Bash / Zsh / Makefile
  if (/^(?:sh|bash|zsh|ksh)$/.test(ext) || base === 'makefile') {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      let m: RegExpExecArray | null
      if (base === 'makefile' && (m = /^([A-Za-z0-9_.-]+):(?!=)/.exec(l))) {
        push(out, offs, i, m[1], 'target', 0)
      } else if ((m = /^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\)\s*\{?/.exec(l))) {
        push(out, offs, i, `${m[1]}()`, 'func', 0)
      }
    }
    return out
  }

  // SQL
  if (ext === 'sql') {
    for (let i = 0; i < lines.length; i++) {
      const m = /^\s*(CREATE|ALTER)\s+(?:OR\s+REPLACE\s+|TEMP(?:ORARY)?\s+)?(TABLE|VIEW|INDEX|FUNCTION|PROCEDURE|TRIGGER)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?([A-Za-z0-9_."`]+)/i.exec(lines[i])
      if (m) push(out, offs, i, `${m[1].toUpperCase()} ${m[2].toUpperCase()} ${m[3]}`, 'sql', 0)
    }
    return out
  }

  // CSS / SCSS
  if (ext === 'css' || ext === 'scss' || ext === 'less') {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      let m: RegExpExecArray | null
      if ((m = /^(@media[^{]+|@keyframes\s+[\w-]+|[.#]?[A-Za-z][\w\s.#:()[\]=,"'-]*?)\s*\{/.exec(l))) {
        push(out, offs, i, m[1].trim(), 'rule', 0)
      }
    }
    return out
  }

  // HTML / SVG headings/sections
  if (ext === 'html' || ext === 'htm') {
    for (let i = 0; i < lines.length; i++) {
      const m = /<(h[1-6])\b[^>]*>([^<]+)<\/\1>/i.exec(lines[i])
      if (m) push(out, offs, i, m[2].trim(), m[1].toLowerCase(), Math.max(0, Number(m[1][1]) - 1))
    }
    return out
  }

  // Generic fallback for other languages (Java, C#, Kotlin, Swift, Ruby, PHP, etc.)
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    let m: RegExpExecArray | null
    if ((m = /^\s*(?:public|private|protected|internal|export|static|\s)*(?:class|interface|struct|enum|module)\s+([A-Za-z_]\w*)/.exec(l))) {
      push(out, offs, i, m[1], 'type', 0)
    } else if ((m = /^\s*(?:def|func|fn|sub)\s+([A-Za-z_]\w*)/.exec(l))) {
      push(out, offs, i, `${m[1]}()`, 'func', l.startsWith('  ') || l.startsWith('\t') ? 1 : 0)
    }
  }
  return out
}
