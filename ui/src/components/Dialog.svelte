<script lang="ts">
  import { onMount, type Snippet } from 'svelte'
  let { title, close, wide = false, children, footer }: { title: string; close: (() => void) | null; wide?: boolean; children: Snippet; footer?: Snippet } = $props()
  let el: HTMLDialogElement
  // A question that needs an answer starts with no button focused, so Enter can't choose one by accident.
  const open = () => { el.showModal(); if (!close) el.focus() }
  onMount(open)
</script>

<dialog class={{ wide }} bind:this={el} tabindex="-1" aria-label={title} oncancel={(e) => { e.preventDefault(); close?.() }} onclose={() => { if (close) close(); else if (el?.isConnected) open() }} onpointerdown={(e) => { if (e.target === el) close?.() }}>
  <div class="inner">
    <h2>{title}</h2>
    <div class="body">{@render children()}</div>
    {#if footer}<footer>{@render footer()}</footer>{/if}
  </div>
</dialog>
