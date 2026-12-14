/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick, type App } from 'vue'
import { emit } from '@tauri-apps/api/event'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import CaptureOverlay from './CaptureOverlay.vue'
import { localCaptureFrame } from '../composables/captureLocalFrame'

type Rect = { x: number; y: number; width: number; height: number }

let app: App | null = null
let host: HTMLDivElement
let releaseDefaultRect: (rect: Rect | null) => void
let hoverAtCursor: Rect | null = null
let hoverRect: Rect | null = null
/** null simulates a failed snapshot fetch so hover falls back to live IPC. */
let windowRects: Rect[] | null = null
let pinShortcut = 'Alt+D'
const pinCalls = vi.fn()
const cancelCalls = vi.fn()
const copyCalls = vi.fn()
const saveCalls = vi.fn()
/** Every IPC command the capture UI sent, in order. */
const ipcCommands: string[] = []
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
  windowRects = null
  pinShortcut = 'Alt+D'
  pinCalls.mockClear()
  cancelCalls.mockClear()
  copyCalls.mockClear()
  saveCalls.mockClear()
  saveCalls.mockResolvedValue(true)
  ipcCommands.length = 0
  localCaptureFrame.value = null
  const pending = new Promise<Rect | null>((resolve) => {
    releaseDefaultRect = resolve
  })
  mockIPC(
    (command, args) => {
      ipcCommands.push(command)
      if (command === 'capture_pin') return pinCalls(args)
      if (command === 'capture_cancel') return cancelCalls(args)
      if (command === 'capture_copy') return copyCalls(args)
      if (command === 'capture_save') return saveCalls(args)
      if (command === 'get_capture_generation') return 1
      if (command === 'get_capture_default_rect') return pending
      if (command === 'capture_hover_rect_at_cursor') return hoverAtCursor
      if (command === 'capture_hover_rect') return hoverRect
      if (command === 'get_capture_window_rects') {
        if (windowRects === null) throw new Error('snapshot unavailable')
        return windowRects
      }
      if (command === 'get_config') return { shortcuts: { pinFromClipboard: pinShortcut } }
      if (command === 'get_capture_preview') return null
      return null
    },
    { shouldMockEvents: true },
  )
  const internals = (window as unknown as { __TAURI_INTERNALS__?: Record<string, unknown> }).__TAURI_INTERNALS__
  if (internals) {
    internals.convertFileSrc = (path: string, protocol = 'asset') =>
      `${protocol}://localhost/${encodeURIComponent(path)}`
  }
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

  it('locks the frozen window actually under the press, not a stale hover', async () => {
    windowRects = [
      { x: 0, y: 0, width: 400, height: 300 },
      { x: 600, y: 400, width: 300, height: 250 },
    ]
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()

    const box = () => host.querySelector('.capture-selection') as HTMLElement | null
    // Rest over window A and let the (throttled) hover apply.
    await pointer('pointermove', 150, 150)
    await waitForHover()
    expect(box()?.style.left).toBe('0px')
    expect(box()?.style.width).toBe('400px')

    // Move onto B and press before the next hover interval can run. The press
    // itself must re-hit B, or Enter would copy A.
    await pointer('pointerdown', 700, 500)
    await pointer('pointerup', 700, 500)
    expect(box()?.style.left).toBe('600px')
    expect(box()?.style.width).toBe('300px')

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    await flush()
    expect(copyCalls).toHaveBeenCalledWith(
      expect.objectContaining({ selection: { x: 600, y: 400, width: 300, height: 250 } }),
    )
  })

  it('keeps using the frozen rect after the window closes', async () => {
    windowRects = [{ x: 100, y: 100, width: 400, height: 300 }]
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()

    // Move off the window: a live lookup would now miss and expand to the work
    // area. The frozen snapshot must keep the work-area fallback stable only
    // where no frozen window exists, while the window itself still hits.
    await pointer('pointermove', 200, 200)
    await waitForHover()
    const box = host.querySelector('.capture-selection') as HTMLElement | null
    expect(box?.style.left).toBe('100px')
    expect(box?.style.width).toBe('400px')

    await pointer('pointermove', 900, 700)
    await waitForHover()
    expect(box?.style.width).toBe('1280px')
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

describe('freeze preview delivery', () => {
  it('ignores a preview that belongs to a previous capture generation', async () => {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()

    await emit('capture-preview-ready', {
      path: 'capture-preview-1.png',
      generation: 0,
    })
    await flush()
    expect(host.querySelector('.capture-frame')).toBeNull()

    await emit('capture-preview-ready', {
      path: 'capture-preview-1.png',
      generation: 1,
    })
    await flush()
    expect(host.querySelector('.capture-frame')).not.toBeNull()
  })

  it('does not re-arm the freeze image when the same path is delivered twice', async () => {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()

    const payload = { path: 'capture-preview-2.png', generation: 1 }
    await emit('capture-preview-ready', payload)
    await flush()
    const first = host.querySelector('.capture-frame') as HTMLImageElement | null
    expect(first).not.toBeNull()
    const token = first?.dataset.previewToken

    await emit('capture-preview-ready', payload)
    await flush()
    const second = host.querySelector('.capture-frame') as HTMLImageElement | null
    expect(second).toBe(first)
    expect(second?.dataset.previewToken).toBe(token)
  })
})

describe('pin shortcut', () => {
  it('shows the configured pin shortcut instead of a fixed Alt+D', async () => {
    pinShortcut = 'Ctrl+Shift+P'
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 800 })
    await flush()

    const pinBtn = host.querySelector('[data-capture-action="pin"]')
    expect(pinBtn?.getAttribute('title')).toContain('Ctrl+Shift+P')
    expect(pinBtn?.getAttribute('title')).not.toContain('Alt+D')
  })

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

describe('double-click to pin', () => {
  const dragged = { x: 200, y: 200, width: 300, height: 250 }

  async function openWithDraggedSelection() {
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 800 })
    await flush()
    await pointer('pointerdown', 200, 200)
    await pointer('pointermove', 500, 450)
    await pointer('pointerup', 500, 450)
  }

  async function click(x: number, y: number, jitter = 0) {
    await pointer('pointerdown', x, y)
    if (jitter) await pointer('pointermove', x + jitter, y - jitter)
    await pointer('pointerup', x + jitter, y - jitter)
  }

  async function dblclick(x: number, y: number) {
    const root = host.querySelector('.capture-root') as HTMLElement
    root.dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }),
    )
    await flush()
  }

  function box() {
    const el = host.querySelector('.capture-selection') as HTMLElement
    return { left: el.style.left, top: el.style.top, width: el.style.width }
  }

  it('pins the unshifted selection even when the second click jitters', async () => {
    await openWithDraggedSelection()
    await click(300, 300)
    await click(300, 300, 2)
    expect(box()).toEqual({ left: '200px', top: '200px', width: '300px' })
    await dblclick(302, 298)
    expect(pinCalls).toHaveBeenCalledTimes(1)
    expect(pinCalls).toHaveBeenCalledWith(expect.objectContaining({ generation: 1, selection: dragged }))
  })

  it('moves the selection with the pointer once a press leaves the dead zone', async () => {
    await openWithDraggedSelection()
    await pointer('pointerdown', 300, 300)
    await pointer('pointermove', 310, 300)
    expect(box().left).toBe('210px')
    await pointer('pointermove', 301, 300)
    // Past the slop the move tracks the press point exactly, so small offsets work.
    expect(box().left).toBe('201px')
    await pointer('pointerup', 301, 300)
  })

  it('does not pin when the double-click follows a move', async () => {
    await openWithDraggedSelection()
    await click(300, 300)
    await pointer('pointerdown', 300, 300)
    await pointer('pointermove', 340, 300)
    await pointer('pointerup', 340, 300)
    await click(340, 300)
    await dblclick(340, 300)
    expect(pinCalls).not.toHaveBeenCalled()
  })

  it('does not pin when a toolbar press splits the clicks', async () => {
    await openWithDraggedSelection()
    await click(300, 300)
    const toolbar = host.querySelector('.capture-toolbar-wrap') as HTMLElement
    toolbar.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
    await click(300, 300)
    await dblclick(300, 300)
    expect(pinCalls).not.toHaveBeenCalled()
  })

  it('ignores double-clicks on a resize handle or outside the selection', async () => {
    await openWithDraggedSelection()
    await click(500, 450)
    await click(500, 450)
    await dblclick(500, 450)
    expect(pinCalls).not.toHaveBeenCalled()
    expect(host.querySelectorAll('.capture-handle')).toHaveLength(8)

    await click(900, 700)
    await click(900, 700)
    await dblclick(900, 700)
    expect(pinCalls).not.toHaveBeenCalled()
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

describe('static zoom freeze frame (issue #92)', () => {
  afterEach(() => {
    localCaptureFrame.value = null
  })

  it('paints the zoom frame the overlay already holds and releases the drawing hold at once', async () => {
    const drawImage = vi.fn()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage }) as unknown as CanvasRenderingContext2D,
    )
    const frame = document.createElement('canvas')
    frame.width = 1280
    frame.height = 800
    localCaptureFrame.value = frame
    const onFrameReady = vi.fn()

    app = createApp(CaptureOverlay, { expectFreeze: true, onFrameReady })
    app.mount(host)
    await flush()

    // No preview PNG has arrived (get_capture_preview is null), yet the frame is up.
    expect(drawImage).toHaveBeenCalledWith(frame, 0, 0)
    expect(onFrameReady).toHaveBeenCalled()
    const painted = host.querySelector('canvas.capture-frame') as HTMLCanvasElement | null
    expect(painted?.width).toBe(1280)
  })

  it('defaults the magnified frame selection to the full screen', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
    )
    const frame = document.createElement('canvas')
    frame.width = 10
    frame.height = 10
    localCaptureFrame.value = frame
    windowRects = [{ x: 100, y: 100, width: 400, height: 300 }]
    hoverAtCursor = { x: 100, y: 100, width: 400, height: 300 }

    app = createApp(CaptureOverlay, { expectFreeze: true })
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()

    expect(ipcCommands).not.toContain('get_capture_window_rects')
    expect(ipcCommands).not.toContain('capture_hover_rect_at_cursor')
    // The zoom freeze covers the whole screen, so neither the work area (which
    // excludes the taskbar) nor a desktop window under the cursor is selected.
    expect(ipcCommands).not.toContain('get_capture_default_rect')
    const box = host.querySelector('.capture-selection') as HTMLElement | null
    expect(box?.style.width).toBe('1280px')
    expect(box?.style.height).toBe('800px')
  })

  it('keeps waiting for the preview when there is no zoom frame', async () => {
    const onFrameReady = vi.fn()
    app = createApp(CaptureOverlay, { expectFreeze: true, onFrameReady })
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 760 })
    await flush()
    expect(host.querySelector('canvas.capture-frame')).toBeNull()
    expect(onFrameReady).not.toHaveBeenCalled()
  })

  it('keeps the magnified local canvas when a preview-ready event arrives later', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D,
    )
    const frame = document.createElement('canvas')
    frame.width = 1280
    frame.height = 800
    localCaptureFrame.value = frame

    app = createApp(CaptureOverlay, { expectFreeze: true })
    app.mount(host)
    await flush()

    await emit('capture-preview-ready', { path: 'capture-preview-1.png', generation: 1 })
    await flush()

    // A late preview PNG must never mount an <img> above the magnified canvas.
    expect(host.querySelector('canvas.capture-frame')).not.toBeNull()
    expect(host.querySelector('img.capture-frame')).toBeNull()
  })
})

describe('inline capture annotation toolbar and save action', () => {
  function createMockCanvasContext() {
    const imageData = {
      width: 4,
      height: 4,
      data: new Uint8ClampedArray(4 * 4 * 4).fill(255),
    }
    return {
      canvas: { width: 1280, height: 800 },
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      arc: vi.fn(),
      ellipse: vi.fn(),
      rect: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      clip: vi.fn(),
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      drawImage: vi.fn(),
      setTransform: vi.fn(),
      scale: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      setLineDash: vi.fn(),
      measureText: vi.fn(() => ({ width: 40 })),
      fillText: vi.fn(),
      strokeText: vi.fn(),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => {
        if (w <= 4 && h <= 4) return imageData
        const data = new Uint8ClampedArray(w * h * 4)
        // Mark a non-transparent pixel inside the readback rect so exportCaptureInkLayer finds ink.
        const px = Math.min(250, Math.floor(w / 2))
        const py = Math.min(250, Math.floor(h / 2))
        const idx = (py * w + px) * 4
        if (idx + 3 < data.length) {
          data[idx] = 255
          data[idx + 3] = 255
        }
        return { width: w, height: h, data }
      }),
      putImageData: vi.fn(),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      strokeStyle: '#FF3B30',
      fillStyle: '#FF3B30',
      lineWidth: 3,
      lineCap: 'round',
      lineJoin: 'round',
      font: '16px sans-serif',
      textBaseline: 'middle',
      textAlign: 'left',
      shadowColor: 'transparent',
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      imageSmoothingEnabled: true,
    } as unknown as CanvasRenderingContext2D
  }

  async function mountLockedSelection() {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => createMockCanvasContext())
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 800 })
    await flush()
    await pointer('pointerdown', 200, 200)
    await pointer('pointermove', 600, 500)
    await pointer('pointerup', 600, 500)
  }

  it('renders unified icon-only buttons in ergonomic draw -> edit -> export -> exit order', async () => {
    await mountLockedSelection()

    const toolIds = Array.from(host.querySelectorAll('[data-capture-tool]')).map((el) =>
      el.getAttribute('data-capture-tool'),
    )
    expect(toolIds).toEqual(['rect', 'ellipse', 'arrow', 'pen', 'highlighter', 'text', 'stamp', 'mosaic', 'select'])

    const actionIds = Array.from(host.querySelectorAll('[data-capture-action]')).map((el) =>
      el.getAttribute('data-capture-action'),
    )
    expect(actionIds).toEqual(['undo', 'clear', 'save', 'pin', 'cancel', 'copy'])

    // Output buttons are icon-only (no visible text labels) with full tooltips.
    for (const action of ['save', 'pin', 'cancel', 'copy']) {
      const btn = host.querySelector(`[data-capture-action="${action}"]`) as HTMLButtonElement | null
      expect(btn).not.toBeNull()
      expect(btn?.textContent?.trim()).toBe('')
      expect(btn?.getAttribute('title')).toBeTruthy()
    }
    // Secondary property bar stays hidden until an annotation tool is selected.
    expect(host.querySelector('[data-capture-subbar]')).toBeNull()
  })

  it('shows the floating color/width sub-bar on tool activation and toggles off on second click', async () => {
    await mountLockedSelection()

    const rectBtn = host.querySelector('[data-capture-tool="rect"]') as HTMLButtonElement
    rectBtn.click()
    await flush()
    expect(rectBtn.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('[data-capture-subbar]')).not.toBeNull()
    expect(host.querySelectorAll('[data-capture-width]')).toHaveLength(3)
    expect(host.querySelectorAll('[data-capture-color]').length).toBeGreaterThanOrEqual(5)

    // Mosaic hides the color/width sub-bar.
    const mosaicBtn = host.querySelector('[data-capture-tool="mosaic"]') as HTMLButtonElement
    mosaicBtn.click()
    await flush()
    expect(mosaicBtn.getAttribute('aria-pressed')).toBe('true')
    expect(host.querySelector('[data-capture-subbar]')).toBeNull()

    // Clicking the active tool again returns to selection-adjustment mode.
    mosaicBtn.click()
    await flush()
    expect(mosaicBtn.getAttribute('aria-pressed')).toBe('false')
    expect(host.querySelector('[data-capture-subbar]')).toBeNull()
  })

  it('locks a hover selection when activating a tool via shortcut and suppresses double-click pin', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => createMockCanvasContext())
    hoverAtCursor = { x: 100, y: 100, width: 400, height: 300 }
    app = createApp(CaptureOverlay)
    app.mount(host)
    await flush()
    releaseDefaultRect({ x: 0, y: 0, width: 1280, height: 800 })
    await flush()

    expect(host.querySelector('.capture-handle')).toBeNull()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: '4', cancelable: true }))
    await flush()
    expect(host.querySelectorAll('.capture-handle')).toHaveLength(8)
    expect(host.querySelector('[data-capture-tool="rect"]')?.getAttribute('aria-pressed')).toBe('true')

    const root = host.querySelector('.capture-root') as HTMLElement
    root.dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true, cancelable: true, button: 0, clientX: 250, clientY: 200 }),
    )
    await flush()
    expect(pinCalls).not.toHaveBeenCalled()
  })

  it('draws a stamp, supports undo/clear, protects annotations on right-click, and exports ink on copy & save', async () => {
    await mountLockedSelection()

    // Select stamp tool and place a stamp inside the selection.
    const stampBtn = host.querySelector('[data-capture-tool="stamp"]') as HTMLButtonElement
    stampBtn.click()
    await flush()
    await pointer('pointerdown', 300, 300)
    await pointer('pointerup', 300, 300)
    await flush()

    const undoBtn = host.querySelector('[data-capture-action="undo"]') as HTMLButtonElement
    const clearBtn = host.querySelector('[data-capture-action="clear"]') as HTMLButtonElement
    expect(undoBtn.disabled).toBe(false)
    expect(clearBtn.disabled).toBe(false)

    // First right-click exits the annotation tool without resetting the selection to hover.
    const root = host.querySelector('.capture-root') as HTMLElement
    root.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }))
    await flush()
    expect(stampBtn.getAttribute('aria-pressed')).toBe('false')
    expect(host.querySelectorAll('.capture-handle')).toHaveLength(8)

    // Second right-click while annotations exist still protects the selection.
    root.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }))
    await flush()
    expect(host.querySelectorAll('.capture-handle')).toHaveLength(8)

    // Ctrl+S invokes capture_save with the exported annotation payload and timestamped filename.
    saveCalls.mockResolvedValueOnce(false)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true, cancelable: true }))
    await flush()
    expect(saveCalls).toHaveBeenCalledWith(
      expect.objectContaining({
        generation: 1,
        selection: { x: 200, y: 200, width: 400, height: 300 },
        fileName: expect.stringMatching(/^MarkerOn-\d{8}-\d{6}\.png$/),
        annotation: expect.objectContaining({
          canvasWidth: 1280,
          canvasHeight: 800,
        }),
      }),
    )

    // Undo clears the single stamp; clear becomes disabled again.
    ;(host.querySelector('[data-capture-action="undo"]') as HTMLButtonElement).click()
    await flush()
    expect((host.querySelector('[data-capture-action="clear"]') as HTMLButtonElement).disabled).toBe(true)
  })

  it('keeps Escape inside the inline text editor without cancelling the capture session', async () => {
    await mountLockedSelection()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', cancelable: true }))
    await flush()
    await pointer('pointerdown', 300, 300)
    await pointer('pointerup', 300, 300)
    await flush()

    expect(host.querySelector('textarea.textbox-input')).not.toBeNull()

    // Pointer interaction inside the textarea must not bubble up and prematurely commit it.
    const textarea = host.querySelector('textarea.textbox-input') as HTMLTextAreaElement
    textarea.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
    await flush()
    expect(host.querySelector('textarea.textbox-input')).not.toBeNull()

    // Clicking a size dot in the secondary bar updates the open TextBox font size live.
    const initialFontSize = textarea.style.fontSize
    const widthBtns = host.querySelectorAll('[data-capture-width]')
    ;(widthBtns[widthBtns.length - 1] as HTMLButtonElement).click()
    await flush()
    expect(textarea.style.fontSize).not.toBe(initialFontSize)

    // IME Escape (isComposing) must stay inside the IME instead of closing TextBox or capture.
    const composingEsc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    Object.defineProperty(composingEsc, 'isComposing', { value: true })
    window.dispatchEvent(composingEsc)
    await flush()
    expect(host.querySelector('textarea.textbox-input')).not.toBeNull()
    expect(cancelCalls).not.toHaveBeenCalled()

    // First real Escape closes only the text box.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await flush()
    expect(host.querySelector('textarea.textbox-input')).toBeNull()
    expect(cancelCalls).not.toHaveBeenCalled()

    // Second Escape cancels the capture session.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    await flush()
    expect(cancelCalls).toHaveBeenCalledOnce()
  })
})
