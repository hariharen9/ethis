import '@fontsource-variable/schibsted-grotesk/wght.css'
import '@fontsource-variable/schibsted-grotesk/wght-italic.css'
import '@fontsource/commit-mono/400.css'
import '@fontsource/commit-mono/700.css'
import './styles/base.css'
import './styles/editor.css'
import { mount } from 'svelte'
import App from './App.svelte'
import { terminalSession, webSession } from './session'

const terminal = document.querySelector<HTMLMetaElement>('meta[name=mdthis]')!.content === 'terminal'
const target = document.getElementById('app')!
try {
  const session = await (terminal ? terminalSession() : webSession())
  const latest = await session.load()
  const draft = await session.recover()
  mount(App, { target, props: { session, raw: draft?.base ?? latest, latest, recovered: draft?.text } })
} catch (e) {
  target.innerHTML = '<main class="broken"><h1>This document could not be opened</h1><p></p></main>'
  target.querySelector('p')!.textContent = (e as Error).message
}
