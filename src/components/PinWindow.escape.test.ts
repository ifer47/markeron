/** @vitest-environment jsdom */
import { createApp } from 'vue'
import { expect, it, vi } from 'vitest'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import PinWindow from './PinWindow.vue'

it('Esc on a focused pin closes only that pin without resuming drawing', async () => {
  mockWindows('pin-1')
  const close = vi.fn()
  const resume = vi.fn()
  mockIPC(
    (cmd) => {
      if (cmd === 'pin_close') return close()
      if (cmd === 'exit_penetration_mode') return resume()
      return null
    },
    { shouldMockEvents: true },
  )
  window.location.hash = '#pin/warm'
  const app = createApp(PinWindow)
  app.mount(document.createElement('div'))
  try {
    for (const repeat of [false, true]) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat }))
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(resume).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
  } finally {
    app.unmount()
    window.location.hash = ''
    clearMocks()
  }
})
