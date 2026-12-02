/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import CaptureOverlay from './CaptureOverlay.vue'

type Rect = { x: number; y: number; width: number; height: number }

let app: App | null = null
let host: HTMLDivElement
let releaseDefaultRect: (rect: Rect | null) => void
let originalSetPointerCapture: typeof HTMLElement.prototype.setPointerCapture | undefined
let originalReleasePointerCapture: typeof HTMLElement.prototype.releasePointerCapture | undefined

async function flush() {
  for (let i = 0; i < 12; i++) {
    await Promise.resolve()
    await nextTick()
  }
}

function hint() {
  return host.querySelector('.capture-hint')
}

async function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number) {
  const root = host.querySelector('.capture-root') as HTMLElement
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    clientX: x,
    clientY: y,
  })
  Object.defineProperty(event, 'pointerId', { value: 1 })
  root.dispatchEvent(event)
  await nextTick()
}

beforeEach(() => {
  mockWindows('overlay')
  releaseDefaultRect = () => {}
  const pending = new Promise<Rect | null>((resolve) => {
    releaseDefaultRect = resolve
  })
  mockIPC(
    (command) => {
      if (command === 'get_capture_generation') return 1
      if (command === 'get_capture_default_rect') return pending
      if (command === 'get_capture_preview') return null
      return null
    },
    { shouldMockEvents: true },
  )
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 })
  originalSetPointerCapture = HTMLElement.prototype.setPointerCapture
  originalReleasePointerCapture = HTMLElement.prototype.releasePointerCapture
  HTMLElement.prototype.setPointerCapture = () => {}
  HTMLElement.prototype.releasePointerCapture = () => {}
  host = document.createElement('div')
  document.body.append(host)
})

afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
  if (originalSetPointerCapture) HTMLElement.prototype.setPointerCapture = originalSetPointerCapture
  if (originalReleasePointerCapture) HTMLElement.prototype.releasePointerCapture = originalReleasePointerCapture
  clearMocks()
  vi.restoreAllMocks()
})

describe('capture empty-state hint', () => {
  it('stays hidden while the default region is loading and after it is applied', async () => {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()

    expect(hint()).toBeNull()
    expect(host.querySelector('.capture-dim')).toBeNull()
    expect(host.querySelector('.capture-selection')).toBeNull()

    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()

    expect(hint()).toBeNull()
    expect(host.querySelector('.capture-dim')).toBeNull()
    expect(host.querySelector('.capture-selection')).not.toBeNull()
  })

  it('appears after the selection is cleared', async () => {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 100, y: 100, width: 400, height: 300 })
    await flush()

    expect(hint()).toBeNull()

    // Drag a custom region out of the resting work-area selection, then click
    // outside it so the overlay returns to the empty state.
    await pointer('pointerdown', 200, 200)
    await pointer('pointermove', 500, 450)
    await pointer('pointerup', 500, 450)
    await pointer('pointerdown', 10, 10)
    await pointer('pointerup', 10, 10)

    expect(hint()).not.toBeNull()
    expect(host.querySelector('.capture-dim')).not.toBeNull()
    expect(host.querySelector('.capture-selection')).toBeNull()
  })
})
