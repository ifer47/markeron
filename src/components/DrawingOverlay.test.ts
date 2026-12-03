/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, type App } from 'vue'
import { emit, listen } from '@tauri-apps/api/event'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import DrawingOverlay from './DrawingOverlay.vue'
import type { AppConfig } from '../types/app'
import type { Tool } from '../composables/drawingTypes'
import {
  OVERLAY_STATE_EVENT,
  OVERLAY_STATE_REQUEST_EVENT,
  PIN_HOVER_EVENT,
  TOOLBAR_ACTION_EVENT,
  type OverlayStateSync,
} from '../composables/overlayBridge'

const native = {
  state: null as OverlayStateSync | null,
  /** When set, `raise_toolbar` stays pending so a pointerup can land during the await. */
  raiseToolbarBarrier: null as Promise<unknown> | null,
  diagnostics: [] as { message?: string; detail?: { pointCount?: number } }[],
  config: {
    shortcuts: {
      toggleDrawing: 'Control+Shift+D',
      clearDrawing: 'Control+Shift+C',
      togglePenetration: 'Control+Shift+P',
      screenshot: 'Alt+S',
      pinFromClipboard: 'Alt+D',
    },
    general: {
      preserveDrawings: false,
      whiteboardPreserveDrawings: true,
      defaultEntryMode: 'screen',
    },
  } as AppConfig,
}

let app: App | null = null
let host: HTMLDivElement

async function settle() {
  await vi.advanceTimersByTimeAsync(150)
  await nextTick()
}

async function sendEvent(name: string, payload?: unknown) {
  await emit(name, payload)
  await settle()
}

async function mountOverlay(captureActive = ref(false)) {
  app = createApp({ render: () => h(DrawingOverlay, { captureActive: captureActive.value }) })
  app.mount(host)
  await settle()
  for (const canvas of host.querySelectorAll('canvas')) {
    Object.assign(canvas, {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    })
  }
  await sendEvent(OVERLAY_STATE_REQUEST_EVENT)
}

type PointerInit = MouseEventInit & { pointerType?: string; pressure?: number; pointerId?: number }

function pointerEvent(type: string, options: PointerInit = {}) {
  const pointerType = options.pointerType ?? 'mouse'
  const pressure = options.pressure ?? (type === 'pointerup' ? 0 : 0.5)
  const pointerId = options.pointerId ?? 1
  const buttons = options.buttons ?? (type === 'pointerup' ? 0 : 1)
  const init = { ...options }
  delete init.pointerType
  delete init.pressure
  delete init.pointerId
  delete init.buttons
  const event = new PointerEvent(type, {
    bubbles: true,
    button: 0,
    clientX: 50,
    clientY: 50,
    ...init,
    buttons,
    pointerType,
    pressure,
    pointerId,
  })
  // jsdom reports `buttons` as 0 on synthetic pointer events. Pen-hover detection
  // would then treat every move as a lift.
  Object.defineProperty(event, 'buttons', { value: buttons })
  return event
}

function previewCanvas(): Element {
  return host.querySelectorAll('canvas')[1]
}

async function pointerDown(options: PointerInit = {}) {
  previewCanvas().dispatchEvent(pointerEvent('pointerdown', options))
  await settle()
}

async function pointerUp(options: PointerInit = {}) {
  previewCanvas().dispatchEvent(pointerEvent('pointerup', options))
  await settle()
}

async function pointerMove(options: PointerInit = {}) {
  previewCanvas().dispatchEvent(pointerEvent('pointermove', options))
  await settle()
}

/** Windows pen contact samples arrive as pointerrawupdate on window, not pointermove. */
async function pointerRaw(options: PointerInit = {}) {
  window.dispatchEvent(pointerEvent('pointerrawupdate', { buttons: 1, ...options }))
  await settle()
}

function strokeEndPointCounts(): number[] {
  return native.diagnostics
    .filter((event) => event.message === 'stroke end')
    .map((event) => event.detail?.pointCount ?? -1)
}

/** Draw one pen stroke so the canvas reports `canClear`. */
async function drawStroke() {
  await pointerDown({})
  await pointerUp({ clientX: 80, clientY: 80 })
}

beforeEach(async () => {
  vi.useFakeTimers()
  native.state = null
  native.raiseToolbarBarrier = null
  native.diagnostics = []
  native.config.general.defaultEntryMode = 'screen'
  native.config.general.preserveDrawings = false
  native.config.general.autoRevertToPen = false
  // Keep the overlay, drawing composable and event bridge real; replace only
  // native IPC and browser APIs unavailable in jsdom.
  mockWindows('overlay')
  mockIPC(
    (command, payload) => {
      if (command === 'get_config') return native.config
      if (command === 'raise_toolbar' && native.raiseToolbarBarrier) return native.raiseToolbarBarrier
      const event =
        payload && typeof payload === 'object' && 'event' in payload
          ? (payload.event as { message?: string; detail?: { pointCount?: number } } | undefined)
          : undefined
      if (command === 'append_diagnostic_event' && event) native.diagnostics.push(event)
      return null
    },
    { shouldMockEvents: true },
  )
  await listen<OverlayStateSync>(OVERLAY_STATE_EVENT, (event) => {
    native.state = event.payload
  })
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return {
      canvas: this,
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      rect: vi.fn(),
      arc: vi.fn(),
      quadraticCurveTo: vi.fn(),
      scale: vi.fn(),
      translate: vi.fn(),
      setTransform: vi.fn(),
      setLineDash: vi.fn(),
      getLineDash: vi.fn(() => []),
      strokeRect: vi.fn(),
      fillRect: vi.fn(),
      fillText: vi.fn(),
      strokeText: vi.fn(),
      measureText: vi.fn(() => ({ width: 50 })),
    } as unknown as CanvasRenderingContext2D
  })
  host = document.createElement('div')
  document.body.append(host)
})

it('suspends drawing shortcuts during capture and resumes undo on the same canvas', async () => {
  const captureActive = ref(false)
  await mountOverlay(captureActive)
  await sendEvent('overlay-mode-changed', 'drawing')
  await drawStroke()
  expect(native.state?.canUndo).toBe(true)
  const undo = () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))
  captureActive.value = true
  await nextTick()
  undo()
  await settle()
  expect(native.state?.canUndo).toBe(true)
  captureActive.value = false
  await nextTick()
  undo()
  await settle()
  expect(native.state?.canUndo).toBe(false)
})

afterEach(async () => {
  app?.unmount()
  app = null
  await settle()
  host.remove()
  clearMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('hides the pen over pins and restores it at the next canvas position without changing tools', async () => {
  await mountOverlay()
  await sendEvent('overlay-mode-changed', 'drawing')
  const canvas = host.querySelectorAll('canvas')[1]
  const cursor = canvas.nextElementSibling as HTMLElement
  await pointerMove({ clientX: 120, clientY: 90 })
  expect(cursor.style.display).not.toBe('none')
  await sendEvent(PIN_HOVER_EVENT, { label: 'pin-1', hovered: true })
  expect(cursor.style.display).toBe('none')
  expect(canvas.style.cursor).toBe('default')
  await sendEvent(PIN_HOVER_EVENT, { label: 'pin-2', hovered: true })
  await sendEvent(PIN_HOVER_EVENT, { label: 'pin-1', hovered: false })
  expect(cursor.style.display).toBe('none')

  // Even a closed pin that missed pointerleave must not strand the cursor.
  await pointerMove({ clientX: 300, clientY: 200 })
  expect(cursor.style.display).not.toBe('none')
  expect(cursor.style.transform).toBe('translate(288px, 174px)')
  expect(native.state?.currentTool).toBe('pen')
  expect(native.state?.penetrationMode).toBe(false)
})

describe('overlay tool selection across sessions', () => {
  it('starts with the pen on first activation', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.currentTool).toBe('pen')
  })

  it.each<Tool>(['highlighter', 'laser', 'arrow', 'rect', 'ellipse', 'line', 'eraser', 'text', 'stamp', 'select'])(
    'keeps %s selected after hiding and reactivating',
    async (tool) => {
      await mountOverlay()
      await sendEvent('overlay-mode-changed', 'drawing')
      await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool })
      expect(native.state?.currentTool).toBe(tool)

      for (let cycle = 0; cycle < 2; cycle++) {
        await sendEvent('overlay-mode-changed', 'hidden')
        await sendEvent('overlay-mode-changed', 'drawing')
        expect(native.state?.currentTool).toBe(tool)
      }
    },
  )

  it('keeps the selected tool with drawing preservation enabled', async () => {
    native.config.general.preserveDrawings = true
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await sendEvent('overlay-mode-changed', 'hidden')
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.currentTool).toBe('rect')
  })

  it('keeps the selected tool when whiteboard is the default entry mode', async () => {
    native.config.general.defaultEntryMode = 'whiteboard'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await sendEvent('overlay-mode-changed', 'hidden')
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.whiteboardMode).toBe(true)
    expect(native.state?.currentTool).toBe('rect')
  })

  it('starts from the pen on each activation when auto-revert to pen is enabled', async () => {
    native.config.general.autoRevertToPen = true
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    expect(native.state?.currentTool).toBe('rect')

    for (let cycle = 0; cycle < 2; cycle++) {
      await sendEvent('overlay-mode-changed', 'hidden')
      await sendEvent('overlay-mode-changed', 'drawing')
      expect(native.state?.currentTool).toBe('pen')
    }
  })

  it('starts from the pen on whiteboard entry when auto-revert to pen is enabled', async () => {
    native.config.general.autoRevertToPen = true
    native.config.general.defaultEntryMode = 'whiteboard'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'ellipse' })

    await sendEvent('overlay-mode-changed', 'hidden')
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.whiteboardMode).toBe(true)
    expect(native.state?.currentTool).toBe('pen')
  })

  it('keeps the ink on the canvas when ending in preserved mode', async () => {
    native.config.general.preserveDrawings = true
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await drawStroke()
    expect(native.state?.canClear).toBe(true)

    await sendEvent('overlay-mode-changed', 'preserved')
    // Preserved mode stops syncing state (click-through, no toolbar); resume to read it back
    // and prove the stroke survived the exit.
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.canClear).toBe(true)
  })

  it('clears the canvas on exit when drawings are not preserved', async () => {
    native.config.general.preserveDrawings = false
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await drawStroke()
    expect(native.state?.canClear).toBe(true)

    await sendEvent('overlay-mode-changed', 'hidden')
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.canClear).toBe(false)
  })

  it('drops the whiteboard background when ending in preserved mode', async () => {
    native.config.general.preserveDrawings = true
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    expect(native.state?.whiteboardMode).toBe(true)
    // Opaque board fill would hide the desktop the preserved ink is meant to sit on.
    const container = host.firstElementChild as HTMLElement
    expect(container.style.backgroundColor).not.toBe('')

    await sendEvent('overlay-mode-changed', 'preserved')
    expect(container.style.backgroundColor).toBe('')
  })

  it('starts from the pen when resuming from preserved mode with auto-revert enabled', async () => {
    native.config.general.preserveDrawings = true
    native.config.general.autoRevertToPen = true
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })

    await sendEvent('overlay-mode-changed', 'preserved')
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.currentTool).toBe('pen')
  })

  it('keeps the selected tool when returning from penetration mode', async () => {
    native.config.general.autoRevertToPen = true
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'highlighter' })

    await sendEvent('overlay-mode-changed', 'penetration')
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.currentTool).toBe('highlighter')
  })

  it('still selects the pen when explicitly entering whiteboard mode', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    expect(native.state?.whiteboardMode).toBe(true)
    expect(native.state?.currentTool).toBe('pen')
  })

  it('restores the selected tool when hidden during a modifier drawing gesture', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'highlighter' })
    await pointerDown({ ctrlKey: true })
    expect(native.state?.currentTool).toBe('rect')
    await sendEvent('overlay-mode-changed', 'hidden')
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.currentTool).toBe('highlighter')
  })

  it('restores the selected tool when hidden during right-button erasing', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'highlighter' })
    await pointerDown({ button: 2, buttons: 2 })
    expect(native.state?.currentTool).toBe('eraser')
    await sendEvent('overlay-mode-changed', 'hidden')
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.currentTool).toBe('highlighter')
  })
})

describe('object eraser pointer coverage', () => {
  it('erases on release when only the release point reaches the ink', async () => {
    native.config.general.eraserMode = 'object'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    await pointerDown({ clientX: 300, clientY: 100 })
    await pointerMove({ clientX: 300, clientY: 200 })
    await pointerMove({ clientX: 300, clientY: 300 })
    await pointerUp({ clientX: 300, clientY: 300 })
    expect(native.state?.canClear).toBe(true)

    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'eraser' })
    // Stop 14.5px beside the stroke — just outside the visible glyph — then release
    // 0.5px further in, i.e. below the 2px sampling step. Only the ingested release
    // point can see the ink, so without it the stroke would survive the gesture.
    await pointerDown({ clientX: 300 + 14.5, clientY: 200 })
    await pointerUp({ clientX: 300 + 14, clientY: 200 })
    expect(native.state?.canClear).toBe(false)
  })

  it('erases on release when right-button erasing ends on the ink', async () => {
    native.config.general.eraserMode = 'object'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    await pointerDown({ clientX: 300, clientY: 100 })
    await pointerMove({ clientX: 300, clientY: 200 })
    await pointerMove({ clientX: 300, clientY: 300 })
    await pointerUp({ clientX: 300, clientY: 300 })
    expect(native.state?.canClear).toBe(true)

    // Hold the right button to erase, then release 0.5px inside the contact boundary.
    await pointerDown({ button: 2, buttons: 2, clientX: 300 + 14.5, clientY: 200 })
    await pointerUp({ button: 2, buttons: 2, clientX: 300 + 14, clientY: 200 })
    expect(native.state?.canClear).toBe(false)
  })
})

describe('pen hover after lift', () => {
  const pen = { pointerType: 'pen' as const }

  async function activatePen() {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    native.diagnostics = []
  }

  it('keeps contact samples and commits them on pointerup', async () => {
    await activatePen()
    await pointerDown({ ...pen, pressure: 0.8 })
    await pointerRaw({ ...pen, pressure: 0.7, buttons: 1, clientX: 120, clientY: 80 })
    await pointerUp({ ...pen, clientX: 120, clientY: 80 })
    expect(strokeEndPointCounts()).toEqual([2])
    expect(native.state?.canClear).toBe(true)
  })

  it('closes the stroke when the pen stays in hover range and drops later hover moves', async () => {
    await activatePen()
    await pointerDown({ ...pen, pressure: 0.8 })
    await pointerRaw({ ...pen, pressure: 0.7, buttons: 1, clientX: 120, clientY: 80 })
    await pointerMove({ ...pen, pressure: 0, buttons: 0, clientX: 320, clientY: 200 })
    expect(strokeEndPointCounts()).toEqual([2])
    expect(native.state?.canClear).toBe(true)

    await pointerMove({ ...pen, pressure: 0, buttons: 0, clientX: 480, clientY: 40 })
    expect(strokeEndPointCounts()).toEqual([2])
  })

  it('keeps drawing when contact is reported only as pressure', async () => {
    await activatePen()
    await pointerDown({ ...pen, pressure: 0.8 })
    await pointerRaw({ ...pen, buttons: 0, pressure: 0.55, clientX: 140, clientY: 70 })
    expect(strokeEndPointCounts()).toEqual([])
    await pointerUp({ ...pen, clientX: 140, clientY: 70 })
    expect(strokeEndPointCounts()).toEqual([2])
  })

  it('keeps a barrel-button erase drag', async () => {
    await activatePen()
    await pointerDown({ ...pen, button: 2, buttons: 2, pressure: 0, clientX: 40, clientY: 40 })
    await pointerMove({ ...pen, buttons: 2, pressure: 0, clientX: 160, clientY: 90 })
    expect(strokeEndPointCounts()).toEqual([])
    await pointerUp({ ...pen, button: 2, buttons: 2, pressure: 0, clientX: 160, clientY: 90 })
    // Right-button release logs a stroke end without a point count. An early lift would have logged 1.
    expect(strokeEndPointCounts()).toEqual([-1])
  })

  it('commits only the contact dot when pointerup lands while raising the toolbar', async () => {
    let release!: () => void
    native.raiseToolbarBarrier = new Promise<void>((resolve) => {
      release = resolve
    })
    await activatePen()

    previewCanvas().dispatchEvent(pointerEvent('pointerdown', { ...pen, pressure: 0.7 }))
    await settle()
    previewCanvas().dispatchEvent(pointerEvent('pointerup', { ...pen, clientX: 50, clientY: 50 }))
    release()
    native.raiseToolbarBarrier = null
    await settle()

    await pointerMove({ ...pen, pressure: 0, buttons: 0, clientX: 400, clientY: 300 })
    expect(strokeEndPointCounts()).toEqual([1])
    expect(native.state?.canClear).toBe(true)
  })
})
