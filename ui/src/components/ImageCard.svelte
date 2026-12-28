<script lang="ts">
  import type { Anchor } from '../editor/host'
  import { place } from './place'
  let { anchor, src, alt, isNew, canUpload, save, upload, remove, close }: {
    anchor: Anchor; src: string; alt: string; isNew: boolean; canUpload: boolean
    save: (src: string, alt: string) => void; upload: (f: File) => void; remove: () => void; close: () => void
  } = $props()
  // svelte-ignore state_referenced_locally
  let url = $state(src), text = $state(alt)
  let el: HTMLElement
  const focus = (n: HTMLInputElement) => { n.focus(); n.select() }
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
</script>

<svelte:window onpointerdown={(e) => { if (!el.contains(e.target as Node)) { if (!isNew && (url !== src || text !== alt) && url.trim()) save(url, text); close() } }} />
<form class="pop image-card" bind:this={el} {@attach place({ anchor })} onsubmit={(e) => { e.preventDefault(); if (url.trim()) save(url, text) }}>
  <label>Image address or file path<input {@attach focus} bind:value={url} spellcheck="false" placeholder="https:// or images/photo.png" onkeydown={key} /></label>
  <label>Description, for people who can’t see it<input bind:value={text} onkeydown={key} /></label>
  <div class="row">
    {#if canUpload && isNew}
      <label class="small file">Choose a file<input type="file" accept="image/*" onchange={(e) => { const f = e.currentTarget.files?.[0]; if (f) upload(f) }} /></label>
    {/if}
    {#if !isNew}<button type="button" class="small danger" onclick={remove}>Remove</button>{/if}
    <span class="grow"></span>
    <button type="submit" class="small solid">{isNew ? 'Add image' : 'Save'}</button>
  </div>
</form>
