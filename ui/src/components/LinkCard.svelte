<script lang="ts">
  import type { Anchor } from '../editor/host'
  import Icon from './Icon.svelte'
  import { place } from './place'
  let { anchor, url, editing, save, edit, follow, close }: {
    anchor: Anchor; url: string; editing: boolean; save: (url: string) => void; edit: () => void; follow: (() => void) | null; close: () => void
  } = $props()
  // svelte-ignore state_referenced_locally
  let value = $state(url)
  let el: HTMLElement
  const focus = (n: HTMLInputElement) => { n.focus(); n.select() }
  const submit = (e: Event) => { e.preventDefault(); save(value) }
</script>

<svelte:window onpointerdown={(e) => { if (editing && !el.contains(e.target as Node)) close() }} />
<div class="pop card" bind:this={el} {@attach place({ anchor })}>
  {#if editing}
    <form onsubmit={submit}>
      <input {@attach focus} bind:value placeholder="Paste or type an address" aria-label="Link address" spellcheck="false" onkeydown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }} />
      <button type="submit" class="small">{url && !value.trim() ? 'Remove' : 'Link'}</button>
    </form>
  {:else}
    <span class="url" title={url}>{url}</span>
    {#if follow}<button type="button" title="Open link" aria-label="Open link" onmousedown={(e) => e.preventDefault()} onclick={follow}><Icon name="open" /></button>{/if}
    <button type="button" class="small" onmousedown={(e) => e.preventDefault()} onclick={edit}>Edit</button>
    <button type="button" title="Remove link" aria-label="Remove link" onmousedown={(e) => e.preventDefault()} onclick={() => save('')}><Icon name="unlink" /></button>
  {/if}
</div>
