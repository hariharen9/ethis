<script lang="ts">
  import { onMount } from 'svelte'
  import type { Anchor, MenuItem } from '../editor/host'
  import { place } from './place'
  import Icon from './Icon.svelte'
  let { anchor, items, close, align = 'left' }: { anchor: Anchor; items: MenuItem[]; close: (refocus: boolean) => void; align?: 'left' | 'right' } = $props()
  let el: HTMLElement
  // svelte-ignore state_referenced_locally
  let index = $state(items.findIndex((i) => i.active))
  onMount(() => el.focus())
  const pick = (i: MenuItem) => { close(false); i.run() }
  function key(e: KeyboardEvent) {
    const n = items.length
    if (e.key === 'ArrowDown') index = (index + 1) % n
    else if (e.key === 'ArrowUp') index = (index - 1 + n) % n
    else if (e.key === 'Home') index = 0
    else if (e.key === 'End') index = n - 1
    else if (e.key === 'Enter' || e.key === ' ') { if (items[index]) pick(items[index]) }
    else if (e.key === 'Escape' || e.key === 'Tab') close(true)
    else if (e.key.length === 1) {
      const at = items.findIndex((i, k) => k > index && i.label.toLowerCase().startsWith(e.key.toLowerCase()))
      index = at >= 0 ? at : items.findIndex((i) => i.label.toLowerCase().startsWith(e.key.toLowerCase()))
    } else return
    e.preventDefault()
    e.stopPropagation()
    requestAnimationFrame(() => el.querySelector('.on')?.scrollIntoView({ block: 'nearest' }))
  }
</script>

<svelte:window onpointerdown={(e) => { if (!el.contains(e.target as Node)) close(false) }} onblur={() => close(false)} />
<div class="pop menu" role="menu" tabindex="-1" bind:this={el} {@attach place({ anchor, align })} onkeydown={key}>
  {#each items as item, i}
    {#if item.section && i > 0}<hr />{/if}
    <button class={{ on: i === index, danger: item.danger }} type="button" role="menuitem" tabindex="-1" onpointermove={() => (index = i)} onclick={() => pick(item)}>
      {#if item.icon}<Icon name={item.icon} />{/if}
      <span class="label">{item.label}</span>
      {#if item.active}<Icon name="check" />{:else if item.hint}<kbd>{item.hint}</kbd>{/if}
    </button>
  {/each}
</div>
