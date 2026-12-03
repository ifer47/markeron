/** @vitest-environment jsdom */
import { createApp, nextTick } from 'vue'
import { expect, it, vi } from 'vitest'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import App from './App.vue'

vi.mock('./components/CaptureOverlay.vue', () => ({ default: { template: '<div data-capture />' } }))
vi.mock('./components/DrawingOverlay.vue', () => ({ __esModule: true, default: { template: '<div />' } }))

it('keeps the selection open without a click when an older inactive reply arrives after Alt+S', async () => {
  mockWindows('overlay')
  let release!: (active: boolean) => void
  const pending = new Promise<boolean>((resolve) => (release = resolve))
  const readActive = vi.fn(() => pending)
  mockIPC((command) => (command === 'capture_is_active' ? readActive() : null), { shouldMockEvents: true })
  const root = document.createElement('div')
  const app = createApp(App)
  app.mount(root)
  try {
    await vi.waitFor(() => expect(readActive).toHaveBeenCalledOnce())
    window.dispatchEvent(new CustomEvent('marketon-capture-started', { detail: { generation: 1 } }))
    await nextTick()
    expect(root.querySelector('[data-capture]')).not.toBeNull()
    release(false)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(root.querySelector('[data-capture]')).not.toBeNull()
  } finally {
    app.unmount()
    clearMocks()
  }
})
