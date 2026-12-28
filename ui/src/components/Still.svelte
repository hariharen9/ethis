<script lang="ts">
  import { EditorState } from '@codemirror/state'
  import { EditorView } from '@codemirror/view'
  import type { Side } from '../core/review'
  import { hardBreaks } from '../editor/commands'
  import { editorHost, type EditorHost } from '../editor/host'
  import { highlights } from '../editor/live'
  import { readRaw, readView } from '../editor/setup'
  let { side, cls, raw, host, breaks }: { side: Side; cls: string; raw: boolean; host: EditorHost; breaks: boolean } = $props()
  function draw(el: HTMLElement) {
    const view = new EditorView({
      parent: el,
      state: EditorState.create({
        doc: side.text,
        extensions: [raw ? readRaw : readView, hardBreaks.of(breaks), editorHost.of(host), highlights.of(side.marks.map((m) => ({ ...m, cls })))],
      }),
    })
    return () => view.destroy()
  }
</script>

<div class="still {cls}" {@attach draw}></div>
