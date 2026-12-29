<script lang="ts">
  import DOMPurify from 'dompurify'

  let { text, kind }: { text: string; kind: 'html' | 'svg' } = $props()

  const htmlDoc = $derived(
    kind === 'html'
      ? DOMPurify.sanitize(text, {
          WHOLE_DOCUMENT: true,
          ADD_TAGS: ['style', 'link'],
          FORBID_TAGS: ['script', 'form', 'object', 'embed', 'base'],
          FORBID_ATTR: ['formaction'],
        })
      : '',
  )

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
  <div class="preview-note">Sandboxed preview · scripts disabled</div>
  <iframe
    class="preview-frame"
    title="{kind.toUpperCase()} preview"
    sandbox=""
    referrerpolicy="no-referrer"
    srcdoc={kind === 'html' ? htmlDoc : svgDoc}
  ></iframe>
</div>
