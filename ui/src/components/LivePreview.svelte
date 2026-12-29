<script lang="ts">
  import DOMPurify from 'dompurify'

  let {
    text,
    kind,
    previewUrl,
    setPreview,
  }: {
    text: string
    kind: 'html' | 'svg'
    previewUrl?: string
    setPreview?: (text: string) => Promise<void>
  } = $props()

  const useServer = $derived(kind === 'html' && !!previewUrl && !!setPreview)
  let frameSrc = $state('')
  let loadError = $state('')
  let scripts = $state(false)
  let seq = 0

  $effect(() => {
    if (!useServer) return
    const current = text
    const id = ++seq
    let live = true
    frameSrc = ''
    loadError = ''
    void setPreview!(current)
      .then(() => {
        if (!live || id !== seq) return
        frameSrc = `${previewUrl}${previewUrl!.includes('?') ? '&' : '?'}v=${Date.now()}-${id}`
      })
      .catch((e: unknown) => {
        if (live && id === seq) loadError = (e as Error).message || 'Could not load the preview.'
      })
    return () => { live = false }
  })

  const svgMarkup = $derived(
    kind === 'svg'
      ? DOMPurify.sanitize(text, {
          USE_PROFILES: { svg: true, svgFilters: true },
          FORBID_TAGS: ['script', 'foreignObject'],
        })
      : '',
  )

  const svgDoc = $derived(
    kind === 'svg'
      ? `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:grid;place-items:center;background:transparent}svg{max-width:92vw;max-height:86vh;height:auto;width:auto}</style></head><body>${svgMarkup || '<p style="font:14px system-ui;color:#8594a1">Invalid or empty SVG</p>'}</body></html>`
      : '',
  )
</script>

<div class={['preview-view', { 'is-svg': kind === 'svg' }]}>
  <div class="preview-note">
    <span>
      {kind === 'html'
        ? scripts ? 'Isolated preview · scripts enabled' : 'Isolated preview · scripts disabled'
        : 'Sandboxed preview · scripts disabled'}
    </span>
    {#if kind === 'html'}
      <label class="preview-toggle">
        <input type="checkbox" bind:checked={scripts} />
        Enable scripts
      </label>
    {/if}
  </div>
  {#if useServer}
    {#key scripts}
      {#if frameSrc}
        <iframe
          class="preview-frame"
          title="HTML preview"
          sandbox={scripts ? 'allow-scripts allow-same-origin allow-forms allow-modals' : 'allow-same-origin'}
          referrerpolicy="no-referrer"
          src={frameSrc}
        ></iframe>
      {:else if loadError}
        <div class="preview-message">{loadError}</div>
      {:else}
        <div class="preview-message">Loading preview…</div>
      {/if}
    {/key}
  {:else}
    {#key `${kind}-${scripts}`}
      <iframe
        class="preview-frame"
        title="{kind.toUpperCase()} preview"
        sandbox={kind === 'html' ? (scripts ? 'allow-scripts' : '') : ''}
        referrerpolicy="no-referrer"
        srcdoc={kind === 'html' ? text : svgDoc}
      ></iframe>
    {/key}
  {/if}
</div>
