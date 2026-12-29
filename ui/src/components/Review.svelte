<script lang="ts">
  import { reviewChanges, type Change } from '../core/review'
  import type { EditorHost } from '../editor/host'
  import Dialog from './Dialog.svelte'
  import Icon from './Icon.svelte'
  import Still from './Still.svelte'

  let { before, after, host, breaks, isCode = false, fileName = '', undo, close, finish, finishLabel }: {
    before: string; after: string; host: EditorHost; breaks: boolean; isCode?: boolean; fileName?: string
    undo: (c: Change) => void; close: () => void; finish: () => void; finishLabel: string
  } = $props()

  let raw = $state(false)
  const list = $derived(reviewChanges(before, after, isCode))
  const only = (side: Change['now']) => ({ ...side, marks: side.marks.length ? side.marks : [{ from: 0, to: side.text.length }] })
</script>

<Dialog title={list.length === 1 ? '1 change' : `${list.length} changes`} {close} wide>
  {#if !isCode}
    <div class="seg" role="group" aria-label="Show changes as">
      <button class={{ on: !raw }} type="button" aria-pressed={!raw} onclick={() => (raw = false)}>Page</button>
      <button class={{ on: raw }} type="button" aria-pressed={raw} onclick={() => (raw = true)}>Markdown</button>
    </div>
  {/if}
  {#if !list.length}
    <p class="none">Nothing has changed.</p>
  {/if}
  {#each list as c (c.now.from + ':' + c.old.from + ':' + c.old.text + c.now.text + raw + isCode)}
    <section>
      <header>
        <span>{isCode ? (fileName || 'File') : (c.section || 'Top of page')}</span><span class="line">Line {c.line}</span>
        <button type="button" class="small" onclick={() => undo(c)}><Icon name="undo" />Undo this</button>
      </header>
      {#if c.old.text && (c.old.marks.length || !c.now.text)}<Still side={only(c.old)} cls="md-removed" {raw} {isCode} {fileName} {host} {breaks} />{/if}
      {#if c.now.text && (c.now.marks.length || !c.old.text)}<Still side={only(c.now)} cls="md-added" {raw} {isCode} {fileName} {host} {breaks} />{/if}
      {#if !c.old.marks.length && !c.now.marks.length}<p class="none">Only blank lines or spacing changed.</p>{/if}
    </section>
  {/each}
  {#snippet footer()}
    <button type="button" class="plain" onclick={close}>Keep editing</button>
    <button type="button" class="solid" onclick={finish}>{finishLabel}</button>
  {/snippet}
</Dialog>
