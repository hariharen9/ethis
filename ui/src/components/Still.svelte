<script lang="ts">
  import { Compartment, EditorState } from '@codemirror/state'
  import { Decoration, EditorView } from '@codemirror/view'
  import type { Side } from '../core/review'
  import { hardBreaks } from '../editor/commands'
  import { editorHost, type EditorHost } from '../editor/host'
  import { detectLanguage } from '../editor/language'
  import { highlights } from '../editor/live'
  import { readCode, readRaw, readView } from '../editor/setup'

  let { side, cls, raw, host, breaks, isCode = false, fileName = '' }: {
    side: Side; cls: string; raw: boolean; host: EditorHost; breaks: boolean; isCode?: boolean; fileName?: string
  } = $props()

  function draw(el: HTMLElement) {
    const marks = side.marks
      .filter((m) => m.from < m.to && m.from < side.text.length)
      .map((m) => Decoration.mark({ class: cls }).range(Math.max(0, m.from), Math.min(side.text.length, m.to)))
    const markDecos = EditorView.decorations.of(Decoration.set(marks, true))
    const lang = new Compartment()
    const view = new EditorView({
      parent: el,
      state: EditorState.create({
        doc: side.text,
        extensions: isCode
          ? [readCode, lang.of([]), markDecos, editorHost.of(host)]
          : [raw ? readRaw : readView, markDecos, hardBreaks.of(breaks), editorHost.of(host), highlights.of(side.marks.map((m) => ({ ...m, cls })))],
      }),
    })
    if (isCode && fileName) {
      const desc = detectLanguage(fileName)
      if (desc) {
        void desc.load().then((support) => {
          if (view.dom.isConnected) view.dispatch({ effects: lang.reconfigure(support) })
        })
      }
    }
    return () => view.destroy()
  }
</script>

<div class="still {cls}" {@attach draw}></div>
