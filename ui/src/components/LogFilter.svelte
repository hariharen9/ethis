<script lang="ts">
  import { detectLogLevel, type LogLevel } from '../editor/log'

  let { text, onJump }: { text: string; onJump: (lineNumber: number) => void } = $props()

  let level = $state<'ALL' | LogLevel>('ALL')
  let query = $state('')

  const lines = $derived(text.split('\n'))
  const counts = $derived.by(() => {
    const c = { ERROR: 0, WARN: 0, INFO: 0, DEBUG: 0 }
    for (const l of lines) {
      const lv = detectLogLevel(l)
      if (lv) c[lv]++
    }
    return c
  })
  const active = $derived(level !== 'ALL' || query.trim().length > 0)
  const matches = $derived.by(() => {
    if (!active) return []
    const q = query.trim().toLowerCase()
    const out: { line: number; text: string; level: LogLevel | null }[] = []
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      const lv = detectLogLevel(l)
      if (level !== 'ALL' && lv !== level) continue
      if (q && !l.toLowerCase().includes(q)) continue
      out.push({ line: i + 1, text: l, level: lv })
      if (out.length >= 2000) break
    }
    return out
  })
  const clear = () => { level = 'ALL'; query = '' }
</script>

<div class="log-bar">
  <div class="log-levels" role="group" aria-label="Filter log level">
    <button type="button" class={{ on: level === 'ALL' }} onclick={() => (level = 'ALL')}>All</button>
    <button type="button" class={['err', { on: level === 'ERROR' }]} onclick={() => (level = level === 'ERROR' ? 'ALL' : 'ERROR')}>ERR <span>{counts.ERROR}</span></button>
    <button type="button" class={['warn', { on: level === 'WARN' }]} onclick={() => (level = level === 'WARN' ? 'ALL' : 'WARN')}>WARN <span>{counts.WARN}</span></button>
    <button type="button" class={['info', { on: level === 'INFO' }]} onclick={() => (level = level === 'INFO' ? 'ALL' : 'INFO')}>INFO <span>{counts.INFO}</span></button>
    <button type="button" class={['dbg', { on: level === 'DEBUG' }]} onclick={() => (level = level === 'DEBUG' ? 'ALL' : 'DEBUG')}>DBG <span>{counts.DEBUG}</span></button>
  </div>
  <input type="search" class="log-filter" placeholder="Filter lines…" bind:value={query} aria-label="Filter log lines" />
  {#if active}
    <span class="log-count">{matches.length}{matches.length === 2000 ? '+' : ''} / {lines.length}</span>
    <button type="button" class="plain log-clear" onclick={clear}>Clear</button>
  {/if}
</div>

{#if active}
  <div class="log-results" role="region" aria-label="Filtered log lines">
    {#if !matches.length}
      <div class="log-empty">No matching lines.</div>
    {:else}
      {#each matches as m (m.line)}
        <button type="button" class={['log-row', m.level ? `lv-${m.level.toLowerCase()}` : '']} onclick={() => onJump(m.line)}>
          <span class="log-ln">{m.line}</span>
          <span class="log-txt">{m.text}</span>
        </button>
      {/each}
    {/if}
  </div>
{/if}
