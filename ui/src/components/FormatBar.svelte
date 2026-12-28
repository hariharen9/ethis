<script lang="ts">
  import type { Anchor } from '../editor/host'
  import type { Mark } from '../editor/inline'
  import Icon from './Icon.svelte'
  import { place } from './place'
  let { anchor, active, kind, toggle, link, turn }: {
    anchor: Anchor; active: Set<string>; kind: string | null
    toggle: (m: Mark) => void; link: (() => void) | null; turn: ((at: DOMRect) => void) | null
  } = $props()
  const mod = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'
  const marks: [Mark, string, string][] = [['strong', 'bold', `Bold (${mod}B)`], ['em', 'italic', `Italic (${mod}I)`], ['strike', 'strike', `Strikethrough (${mod}Shift+X)`], ['code', 'code', `Code (${mod}E)`]]
</script>

<div class="pop bar" role="toolbar" aria-label="Format" tabindex="-1" {@attach place({ anchor, align: 'center', above: true })} onmousedown={(e) => e.preventDefault()}>
  {#if turn && kind}
    <button type="button" class="kind" onclick={(e) => turn(e.currentTarget.getBoundingClientRect())}>{kind}<Icon name="down" /></button>
    <span class="split"></span>
  {/if}
  {#each marks as [mark, glyph, label]}
    <button class={{ active: active.has(mark) }} type="button" title={label} aria-label={label} aria-pressed={active.has(mark)} onclick={() => toggle(mark)}><Icon name={glyph} /></button>
  {/each}
  {#if link}
    <button class={{ active: active.has('link') }} type="button" title="Link ({mod}K)" aria-label="Link" aria-pressed={active.has('link')} onclick={link}><Icon name="link" /></button>
  {/if}
</div>
