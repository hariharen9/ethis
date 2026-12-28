import type { Attachment } from 'svelte/attachments'
import type { Anchor } from '../editor/host'

/** Keep a floating panel next to its anchor and inside the window. */
export function place({ anchor: a, align = 'left', above = false }: { anchor: Anchor; align?: 'left' | 'right' | 'center'; above?: boolean }): Attachment<HTMLElement> {
  return (el) => {
    const put = () => {
      const gap = 7, edge = 10
      // When neither side has room, use the larger one and let the panel scroll.
      el.style.setProperty('--room', `${Math.max(120, a.top - gap - edge, innerHeight - a.bottom - gap - edge)}px`)
      const { offsetWidth: w, offsetHeight: h } = el
      const x = align === 'left' ? a.left : align === 'right' ? a.right - w : (a.left + a.right) / 2 - w / 2
      const under = a.bottom + gap, over = a.top - gap - h
      const y = above ? (over >= edge ? over : under) : under + h <= innerHeight - edge || over < edge ? under : over
      el.style.left = `${Math.max(edge, Math.min(x, innerWidth - w - edge))}px`
      el.style.top = `${Math.max(edge, Math.min(y, innerHeight - h - edge))}px`
      el.style.setProperty('--from', y < a.top ? '4px' : '-4px')
    }
    put()
    const size = new ResizeObserver(put)
    size.observe(el)
    return () => size.disconnect()
  }
}
