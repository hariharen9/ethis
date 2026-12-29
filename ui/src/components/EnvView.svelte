<script lang="ts">
  import { tick } from 'svelte'
  import { appendEnvPair, deleteEnvEntry, editEnvValue, parseEnv, type EnvChange, type EnvPair } from '../core/env'
  import Icon from './Icon.svelte'

  let { text, original, onChange, onCopy }: {
    text: string
    original: string
    onChange: (ch: EnvChange) => void
    onCopy: (value: string) => void
  } = $props()

  const entries = $derived(parseEnv(text))
  const origValues = $derived.by(() => {
    const m = new Map<string, string>()
    for (const e of parseEnv(original)) {
      if (e.kind === 'pair') m.set(`${e.section}::${e.key}`, e.value)
    }
    return m
  })

  let revealed = $state<Set<string>>(new Set())
  let revealAll = $state(false)
  let filter = $state('')
  let editing = $state<number | null>(null)
  let draft = $state('')
  let inputEl = $state<HTMLInputElement | null>(null)
  let adding = $state(false)
  let newKey = $state('')
  let newVal = $state('')
  let newKeyEl = $state<HTMLInputElement | null>(null)

  const idOf = (p: EnvPair) => `${p.section}::${p.key}:${p.line}`
  const isShown = (p: EnvPair) => !p.secret || revealAll || revealed.has(idOf(p))
  const isChanged = (p: EnvPair) => {
    const k = `${p.section}::${p.key}`
    return !origValues.has(k) || origValues.get(k) !== p.value
  }
  const secretCount = $derived(entries.filter((e) => e.kind === 'pair' && e.secret).length)
  const pairCount = $derived(entries.filter((e) => e.kind === 'pair').length)

  const visible = $derived.by(() => {
    const q = filter.trim().toLowerCase()
    if (!q) return entries
    return entries.filter((e) => e.kind === 'pair' && (e.key.toLowerCase().includes(q) || e.section.toLowerCase().includes(q)))
  })

  function toggleOne(p: EnvPair) {
    const next = new Set(revealed)
    const id = idOf(p)
    if (!next.delete(id)) next.add(id)
    revealed = next
  }

  async function startEdit(p: EnvPair) {
    if (editing !== null && editing !== p.line) commit()
    editing = p.line
    draft = p.value
    await tick()
    inputEl?.focus()
    inputEl?.select()
  }

  function commit() {
    if (editing === null) return
    const pair = entries.find((e): e is EnvPair => e.kind === 'pair' && e.line === editing)
    editing = null
    if (!pair) return
    const ch = editEnvValue(pair, draft)
    if (ch) onChange(ch)
  }

  function onEditKey(e: KeyboardEvent) {
    if (e.key === 'Enter') { e.preventDefault(); commit() }
    else if (e.key === 'Escape') { e.preventDefault(); editing = null }
  }

  async function openAdd() {
    adding = true
    newKey = ''
    newVal = ''
    await tick()
    newKeyEl?.focus()
  }

  function submitAdd(e: SubmitEvent) {
    e.preventDefault()
    if (!newKey.trim()) return
    onChange(appendEnvPair(text, newKey, newVal))
    adding = false
    newKey = ''
    newVal = ''
  }
</script>

<div class="env-view">
  <div class="env-bar">
    <input type="search" class="csv-filter" placeholder="Filter keys…" bind:value={filter} aria-label="Filter keys" />
    <span class="env-meta">
      {pairCount} {pairCount === 1 ? 'key' : 'keys'}{#if secretCount > 0} · <span class="env-lock"><Icon name="lock" />{secretCount} secret</span>{/if}
    </span>
    {#if secretCount > 0}
      <button type="button" class="plain env-btn" onclick={() => (revealAll = !revealAll)}>
        <Icon name={revealAll ? 'eyeoff' : 'eye'} />{revealAll ? 'Mask all' : 'Reveal all'}
      </button>
    {/if}
    <button type="button" class="plain env-btn" onclick={openAdd}><Icon name="plus" />Add key</button>
  </div>

  {#if adding}
    <form class="env-add-form" onsubmit={submitAdd}>
      <input bind:this={newKeyEl} class="env-add-in" placeholder="KEY_NAME" bind:value={newKey} aria-label="New key name" />
      <input class="env-add-in val" placeholder="value" bind:value={newVal} aria-label="New value" />
      <button type="submit" class="solid env-add-save">Add</button>
      <button type="button" class="plain env-btn" onclick={() => (adding = false)}>Cancel</button>
    </form>
  {/if}

  <div class="env-scroll">
    {#if !visible.length}
      <p class="csv-empty">{filter ? 'No matching keys.' : 'No keys yet. Click Add key to start.'}</p>
    {:else}
      <table class="env-table">
        <thead>
          <tr>
            <th class="env-k">Key</th>
            <th>Value</th>
            <th class="env-acts"></th>
          </tr>
        </thead>
        <tbody>
          {#each visible as entry (entry.kind + ':' + entry.line)}
            {#if entry.kind === 'section'}
              <tr class="env-sec"><td colspan="3">[{entry.name}]</td></tr>
            {:else}
              <tr class={{ 'is-changed': isChanged(entry) }}>
                <td class="env-k">
                  <span class="env-key-text">{entry.key}</span>
                  {#if entry.secret}<span class="env-badge" title="Masked for safety"><Icon name="lock" /></span>{/if}
                </td>
                <td class={{ 'env-v': true, 'is-editing': editing === entry.line }} onclick={() => editing !== entry.line && startEdit(entry)}>
                  {#if editing === entry.line}
                    <input
                      bind:this={inputEl}
                      class="env-input"
                      type={isShown(entry) ? 'text' : 'password'}
                      bind:value={draft}
                      onkeydown={onEditKey}
                      onblur={commit}
                      aria-label="Value for {entry.key}"
                    />
                  {:else if !entry.value}
                    <span class="env-empty-val">empty</span>
                  {:else if isShown(entry)}
                    <span class="env-val-text">{entry.value}</span>
                  {:else}
                    <span class="env-masked" aria-label="Masked secret">••••••••••••</span>
                  {/if}
                </td>
                <td class="env-acts">
                  {#if entry.secret}
                    <button type="button" class="env-ic" title={isShown(entry) ? 'Mask value' : 'Reveal value'} aria-label={isShown(entry) ? 'Mask value' : 'Reveal value'} onclick={() => toggleOne(entry)}><Icon name={isShown(entry) ? 'eyeoff' : 'eye'} /></button>
                  {/if}
                  <button type="button" class="env-ic" title="Copy value" aria-label="Copy value for {entry.key}" onclick={() => onCopy(entry.value)}><Icon name="copy" /></button>
                  <button type="button" class="env-ic danger" title="Delete {entry.key}" aria-label="Delete {entry.key}" onclick={() => onChange(deleteEnvEntry(text, entry))}><Icon name="trash" /></button>
                </td>
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
</div>
