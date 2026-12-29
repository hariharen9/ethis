<script lang="ts">
  import { onMount } from 'svelte'
  import Icon from './Icon.svelte'

  export interface PaletteAction {
    label: string
    icon?: string
    hint?: string
    run: () => void
  }

  let { actions, close }: { actions: PaletteAction[]; close: () => void } = $props()
  let query = $state('')
  let index = $state(0)
  let inputEl = $state<HTMLInputElement | null>(null)

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase()
    if (!q) return actions
    const terms = q.split(/\s+/)
    return actions.filter((a) => {
      const hay = a.label.toLowerCase()
      return terms.every((t) => hay.includes(t))
    })
  })

  $effect(() => {
    if (index >= filtered.length) index = Math.max(0, filtered.length - 1)
  })

  function pick(a: PaletteAction) {
    close()
    a.run()
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (filtered.length) index = (index + 1) % filtered.length }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (filtered.length) index = (index - 1 + filtered.length) % filtered.length }
    else if (e.key === 'Enter') { e.preventDefault(); const a = filtered[index]; if (a) pick(a) }
  }

  onMount(() => { inputEl?.focus() })
</script>

<div class="palette-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) close() }}>
  <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
    <div class="palette-top">
      <Icon name="search" />
      <input
        bind:this={inputEl}
        class="palette-input"
        placeholder="Type a command…"
        bind:value={query}
        oninput={() => (index = 0)}
        onkeydown={onKey}
        aria-label="Search commands"
      />
      <kbd>Esc</kbd>
    </div>
    <div class="palette-list" role="listbox">
      {#if !filtered.length}
        <div class="palette-empty">No matching commands</div>
      {:else}
        {#each filtered as a, i (a.label)}
          <button
            type="button"
            class={['palette-item', { on: i === index }]}
            role="option"
            aria-selected={i === index}
            onmouseenter={() => (index = i)}
            onclick={() => pick(a)}
          >
            <span class="palette-ic">{#if a.icon}<Icon name={a.icon} />{/if}</span>
            <span class="palette-label">{a.label}</span>
            {#if a.hint}<kbd class="palette-hint">{a.hint}</kbd>{/if}
          </button>
        {/each}
      {/if}
    </div>
  </div>
</div>
