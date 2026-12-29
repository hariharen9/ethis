<script lang="ts">
  import { tick } from 'svelte'
  import { deleteDelimitedRow, editDelimitedCell, insertDelimitedRow, parseDelimited, type DelimitedChange } from '../core/csv'
  import Icon from './Icon.svelte'

  let { text, original, delimiter, onChange }: {
    text: string
    original: string
    delimiter: ',' | '\t'
    onChange: (change: DelimitedChange) => void
  } = $props()

  const table = $derived(parseDelimited(text, delimiter))
  const baseTable = $derived(parseDelimited(original, delimiter))
  let editing = $state<{ r: number; c: number } | null>(null)
  let draft = $state('')
  let inputEl = $state<HTMLInputElement | null>(null)
  let filter = $state('')

  const visibleRows = $derived(
    table.rows
      .map((row, idx) => ({ row, idx }))
      .filter(({ row, idx }) => {
        if (idx === 0 || !filter.trim()) return true
        const q = filter.trim().toLowerCase()
        return row.fields.some((f) => f.value.toLowerCase().includes(q))
      }),
  )

  function cellChanged(r: number, c: number, value: string): boolean {
    const oldVal = baseTable.rows[r]?.fields[c]?.value
    return oldVal !== value
  }

  async function startEdit(r: number, c: number) {
    if (editing && (editing.r !== r || editing.c !== c)) commit()
    editing = { r, c }
    draft = table.rows[r]?.fields[c]?.value ?? ''
    await tick()
    inputEl?.focus()
    inputEl?.select()
  }

  function commit() {
    if (!editing) return
    const { r, c } = editing
    const edits = editDelimitedCell(table, r, c, draft)
    editing = null
    for (const e of edits) onChange(e)
  }

  function cancel() {
    editing = null
  }

  async function move(dr: number, dc: number) {
    if (!editing) return
    const { r, c } = editing
    commit()
    let nr = r + dr
    let nc = c + dc
    if (nc >= table.cols) { nc = 0; nr++ }
    else if (nc < 0) { nc = Math.max(0, table.cols - 1); nr-- }
    if (nr < 0) return
    if (nr >= table.rows.length) {
      if (dr === 0 && dc > 0) {
        onChange(insertDelimitedRow(text, table, table.rows.length - 1))
        await tick()
        await startEdit(table.rows.length - 1, 0)
      }
      return
    }
    await startEdit(nr, nc)
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); void move(e.shiftKey ? -1 : 1, 0) }
    else if (e.key === 'Tab') { e.preventDefault(); void move(0, e.shiftKey ? -1 : 1) }
    else if (e.key === 'Escape') { e.preventDefault(); cancel() }
  }

  function addRow() {
    commit()
    onChange(insertDelimitedRow(text, table, table.rows.length - 1))
  }

  function removeRow(r: number) {
    commit()
    const ch = deleteDelimitedRow(text, table, r)
    if (ch) onChange(ch)
  }
</script>

<div class="csv-view">
  <div class="csv-bar">
    <input type="search" class="csv-filter" placeholder="Filter rows…" bind:value={filter} aria-label="Filter rows" />
    <span class="csv-meta">{Math.max(0, visibleRows.length - (table.rows.length ? 1 : 0))} {table.rows.length === 2 ? 'row' : 'rows'} · {table.cols} {table.cols === 1 ? 'col' : 'cols'}</span>
    <button type="button" class="plain csv-add" onclick={addRow}><Icon name="plus" />Add row</button>
  </div>
  <div class="csv-scroll">
    {#if !table.rows.length}
      <p class="csv-empty">Empty file. Click <strong>Add row</strong> to start.</p>
    {:else}
      <table class="csv-table">
        <thead>
          <tr>
            <th class="csv-num">#</th>
            {#each Array.from({ length: table.cols }, (_, c) => ({ c, val: table.rows[0]?.fields[c]?.value ?? '', changed: cellChanged(0, c, table.rows[0]?.fields[c]?.value ?? '') })) as col (col.c)}
              <th class={{ 'is-changed': col.changed, 'is-editing': editing?.r === 0 && editing?.c === col.c }} onclick={() => startEdit(0, col.c)}>
                {#if editing?.r === 0 && editing?.c === col.c}
                  <input bind:this={inputEl} class="csv-input" bind:value={draft} onkeydown={onKey} onblur={commit} />
                {:else}
                  <span>{col.val || ' '}</span>
                {/if}
              </th>
            {/each}
            <th class="csv-act"></th>
          </tr>
        </thead>
        <tbody>
          {#each visibleRows.slice(1) as { row, idx } (idx)}
            <tr>
              <td class="csv-num">{idx + 1}</td>
              {#each Array.from({ length: table.cols }, (_, c) => ({ c, val: row.fields[c]?.value ?? '', changed: cellChanged(idx, c, row.fields[c]?.value ?? '') })) as col (col.c)}
                <td class={{ 'is-changed': col.changed, 'is-editing': editing?.r === idx && editing?.c === col.c }} onclick={() => startEdit(idx, col.c)}>
                  {#if editing?.r === idx && editing?.c === col.c}
                    <input bind:this={inputEl} class="csv-input" bind:value={draft} onkeydown={onKey} onblur={commit} />
                  {:else}
                    <span>{col.val}</span>
                  {/if}
                </td>
              {/each}
              <td class="csv-act">
                <button type="button" class="csv-del" title="Delete row {idx + 1}" aria-label="Delete row {idx + 1}" onclick={() => removeRow(idx)}><Icon name="trash" /></button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
</div>
