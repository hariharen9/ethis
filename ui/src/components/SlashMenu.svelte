<script lang="ts">
  import type { Anchor } from '../editor/host'
  import { matchSlash, type SlashItem } from '../editor/slash'
  import Icon from './Icon.svelte'
  import { place } from './place'
  let { anchor, query, pick, close }: { anchor: Anchor; query: string; pick: (i: SlashItem) => void; close: () => void } = $props()
  const items = $derived(matchSlash(query))
  let index = $state(0)
  let el = $state<HTMLElement>()
  $effect(() => { void query; index = 0 })
  function key(e: KeyboardEvent) {
    if (!items.length && e.key !== 'Escape') return
    if (e.key === 'ArrowDown') index = (index + 1) % items.length
    else if (e.key === 'ArrowUp') index = (index - 1 + items.length) % items.length
    else if (e.key === 'Enter' || e.key === 'Tab') pick(items[index])
    else if (e.key === 'Escape') close()
    else return
    e.preventDefault()
    e.stopPropagation()
    requestAnimationFrame(() => el?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }))
  }
</script>

<svelte:window onkeydowncapture={key} />
{#if items.length}
  <div class="pop menu slash" role="listbox" aria-label="Add a block" bind:this={el} {@attach place({ anchor })}>
    {#each items as item, i}
      {#if item.section && !query && i > 0}<hr />{/if}
      <button class={{ on: i === index }} type="button" role="option" aria-selected={i === index} tabindex="-1"
        onpointermove={() => (index = i)} onmousedown={(e) => e.preventDefault()} onclick={() => pick(item)}>
        <Icon name={item.icon} />
        <span class="label">{item.label}</span>
        <kbd>{item.hint}</kbd>
      </button>
    {/each}
  </div>
{/if}
