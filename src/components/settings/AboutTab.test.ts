/** @vitest-environment jsdom */
import { createApp, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import gpl from '../../../LICENSE?raw'
import mit from '../../../LICENSE-MIT?raw'
import AboutTab from './AboutTab.vue'

vi.mock('../../utils/portable', () => ({ resolvePortableMode: async () => true }))

it('preserves both license texts and resets the reading position when switching or reopening', async () => {
  const host = document.createElement('div')
  const app = createApp(AboutTab)
  app.mount(host)
  try {
    const trigger = host.querySelector<HTMLButtonElement>('[aria-haspopup="dialog"]')!
    const dialog = document.querySelector('dialog')!
    // jsdom does not implement native modal behavior.
    dialog.showModal = () => (dialog.open = true)
    dialog.close = () => (dialog.open = false)
    expect(host.textContent).not.toContain('GNU GENERAL PUBLIC LICENSE')
    trigger.click()
    expect(dialog.open).toBe(true)
    const renderedText = () =>
      Array.from(dialog.querySelectorAll('article h2, article h3, article p'), (el) => el.textContent)
        .join(' ')
        .replace(/\s+/g, ' ')
    expect(renderedText()).toBe(gpl.trim().replace(/\s+/g, ' '))
    expect(dialog.querySelector('h3')?.textContent).toBe('Preamble')
    const body = dialog.querySelector<HTMLElement>('[tabindex="0"]')!
    const picker = dialog.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    expect(picker.textContent).toContain('GPL-3.0-only')
    picker.click()
    await nextTick()
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    picker.dispatchEvent(escape)
    await nextTick()
    expect(escape.defaultPrevented).toBe(true)
    expect(picker.getAttribute('aria-expanded')).toBe('false')
    expect(dialog.open).toBe(true)
    body.scrollTop = 400
    picker.click()
    await nextTick()
    dialog.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click()
    await nextTick()
    expect(body.scrollTop).toBe(0)
    expect(picker.textContent).toContain('MIT')
    expect(picker.getAttribute('aria-expanded')).toBe('false')
    expect(renderedText()).toBe(mit.trim().replace(/\s+/g, ' '))
    body.scrollTop = 200
    dialog.querySelector<HTMLButtonElement>('button[aria-label]')!.click()
    expect(dialog.open).toBe(false)
    trigger.click()
    await nextTick()
    expect(renderedText()).toBe(gpl.trim().replace(/\s+/g, ' '))
    expect(body.scrollTop).toBe(0)
  } finally {
    app.unmount()
  }
})
