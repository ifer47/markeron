/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { emit } from '@tauri-apps/api/event'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import CaptureOverlay from './CaptureOverlay.vue'

type Rect = { x: number; y: number; width: number; height: number }

let app: App | null = null
let host: HTMLDivElement
let releaseDefaultRect: (rect: Rect | null) => void
let hoverAtCursor: Rect | null = null
let hoverRect: Rect | null = null
const pinCalls = vi.fn()
const cancelCalls = vi.fn()
const copyCalls = vi.fn()
let originalSetPointerCapture: typeof HTMLElement.prototype.setPointerCapture | undefined
let originalReleasePointerCapture: typeof HTMLElement.prototype.releasePointerCapture | undefined
let originalRequestAnimationFrame: typeof requestAnimationFrame | undefined

async function flush() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve()
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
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
  hoverAtCursor = null
  hoverRect = null
  pinCalls.mockClear()
  cancelCalls.mockClear()
  copyCalls.mockClear()
  const pending = new Promise<Rect | null>((resolve) => {
    releaseDefaultRect = resolve
  })
  mockIPC(
    (command, args) => {
      if (command === 'capture_pin') return pinCalls(args)
      if (command === 'capture_cancel') return cancelCalls(args)
      if (command === 'capture_copy') return copyCalls(args)
      if (command === 'get_capture_generation') return 1
      if (command === 'get_capture_default_rect') return pending
      if (command === 'capture_hover_rect_at_cursor') return hoverAtCursor
      if (command === 'capture_hover_rect') return hoverRect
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
  originalRequestAnimationFrame = globalThis.requestAnimationFrame
  globalThis.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 0) as unknown as number
  host = document.createElement('div')
  document.body.append(host)
})

afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
  if (originalSetPointerCapture) HTMLElement.prototype.setPointerCapture = originalSetPointerCapture
  if (originalReleasePointerCapture) HTMLElement.prototype.releasePointerCapture = originalReleasePointerCapture
  if (originalRequestAnimationFrame) globalThis.requestAnimationFrame = originalRequestAnimationFrame
  clearMocks()
  vi.restoreAllMocks()
})

describe('capture hover selection', () => {
  async function waitForHover() {
    await new Promise((resolve) => setTimeout(resolve, 80))
    await flush()
  }

  it('opens on the window under the cursor instead of the work area', async () => {
    hoverAtCursor = { x: 100, y: 100, width: 400, height: 300 }
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()

    const box = host.querySelector('.capture-selection') as HTMLElement | null
    expect(box?.style.left).toBe('100px')
    expect(box?.style.width).toBe('400px')
    expect(box?.style.height).toBe('300px')
    // The hover preview has no resize handles until it is locked.
    expect(host.querySelector('.capture-handle')).toBeNull()
  })

  it('follows the window under the pointer until a click locks it', async () => {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()

    const box = () => host.querySelector('.capture-selection') as HTMLElement | null
    hoverRect = { x: 200, y: 150, width: 320, height: 240 }
    await pointer('pointermove', 250, 200)
    await waitForHover()
    expect(box()?.style.width).toBe('320px')

    hoverRect = { x: 500, y: 300, width: 200, height: 160 }
    await pointer('pointermove', 550, 350)
    await waitForHover()
    expect(box()?.style.width).toBe('200px')

    await pointer('pointerdown', 550, 350)
    await pointer('pointerup', 550, 350)
    expect(host.querySelectorAll('.capture-handle')).toHaveLength(8)

    hoverRect = { x: 50, y: 50, width: 900, height: 600 }
    await pointer('pointermove', 100, 100)
    await waitForHover()
    expect(box()?.style.left).toBe('500px')
    expect(box()?.style.width).toBe('200px')
  })

  it('right-click returns a locked selection to the hover preview', async () => {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()

    await pointer('pointerdown', 200, 200)
    await pointer('pointermove', 500, 450)
    await pointer('pointerup', 500, 450)

    hoverRect = { x: 40, y: 40, width: 500, height: 400 }
    const root = host.querySelector('.capture-root') as HTMLElement
    root.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }))
    await waitForHover()

    const box = host.querySelector('.capture-selection') as HTMLElement | null
    expect(box?.style.left).toBe('40px')
    expect(box?.style.width).toBe('500px')
    expect(host.querySelector('.capture-handle')).toBeNull()
  })
})

it('consumes cancel before the underlying drawing session can handle Escape', async () => {
  const drawingKeyDown = vi.fn()
  window.addEventListener('keydown', drawingKeyDown)
  try {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await flush()
    expect(cancelCalls).toHaveBeenCalledOnce()
    expect(cancelCalls).toHaveBeenCalledWith({ generation: 1 })
    expect(drawingKeyDown).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('keydown', drawingKeyDown)
  }
})

it('copies in the current capture without forwarding Ctrl+C to the underlying drawing', async () => {
  const drawingKeyDown = vi.fn()
  window.addEventListener('keydown', drawingKeyDown)
  try {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 10, y: 20, width: 120, height: 80 })
    await flush()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true }))
    await flush()
    expect(copyCalls).toHaveBeenCalledWith(
      expect.objectContaining({ generation: 1, selection: { x: 10, y: 20, width: 120, height: 80 } }),
    )
    expect(drawingKeyDown).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('keydown', drawingKeyDown)
  }
})

describe('pin shortcut', () => {
  it('pins only the dragged region once across delayed deliveries and ignores a previous session', async () => {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 800 })
    await flush()
    await pointer('pointerdown', 200, 200)
    await pointer('pointermove', 500, 450)
    await pointer('pointerup', 500, 450)

    window.dispatchEvent(new KeyboardEvent('keydown', { altKey: true, code: 'KeyD', key: 'd' }))
    await emit('capture-pin-request', 0)
    await flush()
    expect(pinCalls).not.toHaveBeenCalled()

    await emit('capture-pin-request', 1)
    await flush() // The IPC has returned but the pin webview has not shown itself yet.
    window.dispatchEvent(new CustomEvent('markeron-capture-pin', { detail: 1 }))
    await flush()
    expect(pinCalls).toHaveBeenCalledTimes(1)
    expect(pinCalls).toHaveBeenCalledWith(
      expect.objectContaining({ generation: 1, selection: { x: 200, y: 200, width: 300, height: 250 } }),
    )
  })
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

  it('keeps the resting selection painted on press and ignores a duplicate start', async () => {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 100, y: 100, width: 400, height: 300 })
    await flush()

    const box = () => host.querySelector('.capture-selection') as HTMLElement | null
    expect(box()?.style.width).toBe('400px')

    let removed = false
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) {
          if (!(node instanceof Element)) continue
          if (node.classList.contains('capture-selection') || node.querySelector('.capture-selection')) {
            removed = true
          }
        }
      }
    })
    observer.observe(host, { childList: true, subtree: true })

    await pointer('pointerdown', 200, 200)
    expect(box()?.style.width).toBe('400px')
    expect(box()?.style.height).toBe('300px')

    await emit('capture-started', { generation: 1 })
    await flush()

    expect(removed).toBe(false)
    expect(box()?.style.width).toBe('400px')
    observer.disconnect()

    await pointer('pointerup', 200, 200)
    expect(box()?.style.width).toBe('400px')
  })
})
