import { Facet } from '@codemirror/state'

export interface MenuItem {
  label: string
  icon?: string
  hint?: string
  active?: boolean
  danger?: boolean
  /** Draw a line above this item. */
  section?: boolean
  run: () => void
}
export interface Anchor { left: number; right: number; top: number; bottom: number }

/** What the editor needs from the page around it. */
export interface EditorHost {
  resolve(src: string): string
  menu(anchor: Anchor, items: MenuItem[], onClose?: () => void): void
  image(anchor: Anchor, pos: number): void
  link(anchor: Anchor, pos: number): void
  saveImage(file: File): Promise<string | null>
  toast(message: string): void
}

const none: EditorHost = { resolve: (s) => s, menu() {}, image() {}, link() {}, saveImage: async () => null, toast() {} }
export const editorHost = Facet.define<EditorHost, EditorHost>({ combine: (v) => v[0] ?? none })
