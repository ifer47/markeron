/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, type App } from 'vue'
import { emit, listen } from '@tauri-apps/api/event'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import DrawingOverlay from './DrawingOverlay.vue'
import { localCaptureFrame } from '../composables/captureLocalFrame'
import type { AppConfig } from '../types/app'
import type { Tool } from '../composables/drawingTypes'
import { SELECT_ALL_DOUBLE_MS } from '../utils/selectAllDoublePress'
import {
  OVERLAY_STATE_EVENT,
  OVERLAY_STATE_REQUEST_EVENT,
  PIN_HOVER_EVENT,
  TOOLBAR_ACTION_EVENT,
  TOOLBAR_POINTER_UP_EVENT,
  type OverlayStateSync,
  type ModeSnapshot,
} from '../composables/overlayBridge'

const native = {
  initialMode: null as ModeSnapshot | Promise<ModeSnapshot> | null,
  revision: 0,
  confirmationFailures: 0,
  state: null as OverlayStateSync | null,
  /** When set, `raise_toolbar` stays pending so a pointerup can land during the await. */
  raiseToolbarBarrier: null as Promise<unknown> | null,
  diagnostics: [] as { message?: string; detail?: { pointCount?: number } }[],
  calls: [] as { command: string; payload: unknown }[],
  /** Overrides the zoom_capture reply; default is a small valid frame. */
  zoomCapture: null as (() => unknown) | null,
  /** Overrides the submit_capture_frame reply; default accepts the frame. */
  submitCaptureFrame: null as (() => unknown) | null,
  /** Overrides the get_overlay_pointer_position reply (OS cursor in overlay px). */
  pointerPosition: null as { x: number; y: number; screenX: number; screenY: number } | null,
  config: {
    shortcuts: {
      toggleDrawing: 'Control+Shift+D',
      clearDrawing: 'Control+Shift+C',
      togglePenetration: 'Control+Shift+P',
      screenshot: 'Alt+S',
      pinFromClipboard: 'Alt+D',
      zoom: 'Alt+Shift+Z',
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
  if (name === 'overlay-mode-changed' && typeof payload === 'string') {
    payload = { mode: payload, revision: ++native.revision, zoomFrom: null }
  }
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

/** `zoom_capture` IPC body: `[width u32 LE][height u32 LE][RGBA]`. */
function zoomFrame(width: number, height: number): ArrayBuffer {
  const buffer = new ArrayBuffer(8 + width * height * 4)
  const view = new DataView(buffer)
  view.setUint32(0, width, true)
  view.setUint32(4, height, true)
  return buffer
}

/** Draw one pen stroke so the canvas reports `canClear`. */
async function drawStroke() {
  await pointerDown({})
  await pointerUp({ clientX: 80, clientY: 80 })
}

beforeEach(async () => {
  native.initialMode = null
  native.revision = 0
  native.confirmationFailures = 0
  vi.useFakeTimers()
  native.state = null
  native.raiseToolbarBarrier = null
  native.diagnostics = []
  native.calls = []
  native.zoomCapture = null
  native.submitCaptureFrame = null
  native.pointerPosition = null
  localCaptureFrame.value = null
  native.config.general.defaultEntryMode = 'screen'
  native.config.general.preserveDrawings = false
  native.config.general.autoRevertToPen = false
  native.config.general.guideLines = false
  native.config.general.toolbarVisibility = 'space'
  native.config.general.selectionMode = 'rect'
  delete native.config.general.whiteboardPattern
  delete native.config.general.drawingColor
  delete native.config.general.shapeFillColor
  delete native.config.general.shapeFill
  // Keep the overlay, drawing composable and event bridge real; replace only
  // native IPC and browser APIs unavailable in jsdom.
  mockWindows('overlay')
  mockIPC(
    (command, payload) => {
      native.calls.push({ command, payload })
      if (command === 'get_config') return native.config
      if (command === 'overlay_listener_ready')
        return native.initialMode ?? { mode: 'hidden', revision: 0, zoomFrom: null }
      if (command === 'confirm_drawing_entry' && native.confirmationFailures > 0) {
        native.confirmationFailures--
        throw new Error('Temporary IPC failure')
      }
      if (command === 'zoom_capture') return native.zoomCapture ? native.zoomCapture() : zoomFrame(4, 4)
      if (command === 'submit_capture_frame' && native.submitCaptureFrame) return native.submitCaptureFrame()
      if (command === 'get_capture_generation') return 7
      if (command === 'get_overlay_pointer_position') return native.pointerPosition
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
      ellipse: vi.fn(),
      clip: vi.fn(),
      rotate: vi.fn(),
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
      putImageData: vi.fn(),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
      })),
    } as unknown as CanvasRenderingContext2D
  })
  host = document.createElement('div')
  document.body.append(host)
})

it('can draw when activation preceded overlay listener registration', async () => {
  native.initialMode = { mode: 'drawing', revision: ++native.revision, zoomFrom: null }
  await mountOverlay()
  await drawStroke()
  expect(native.state?.canUndo).toBe(true)
  expect(native.calls.filter(({ command }) => command === 'confirm_drawing_entry')).toHaveLength(1)
})

it('ignores a late startup snapshot after the user has exited drawing', async () => {
  const snapshot = Promise.withResolvers<ModeSnapshot>()
  native.revision = 1
  native.initialMode = snapshot.promise
  await mountOverlay()
  await sendEvent('overlay-mode-changed', 'preserved')
  snapshot.resolve({ mode: 'drawing', revision: 1, zoomFrom: null })
  await settle()
  expect(host.firstElementChild?.classList.contains('pointer-events-none')).toBe(true)
  expect(native.calls.some(({ command }) => command === 'confirm_drawing_entry')).toBe(false)
})

it('retries a failed confirmation without resetting existing ink on a resend', async () => {
  native.confirmationFailures = 1
  await mountOverlay()
  await sendEvent('overlay-mode-changed', 'drawing')
  await drawStroke()
  await settle()
  const confirmations = native.calls.filter(({ command }) => command === 'confirm_drawing_entry')
  expect(confirmations.map(({ payload }) => payload)).toEqual([{ revision: 1 }, { revision: 1 }])
  await sendEvent('overlay-mode-changed', { mode: 'drawing', revision: 1, zoomFrom: null })
  expect(native.state?.canUndo).toBe(true)
  expect(native.calls.filter(({ command }) => command === 'confirm_drawing_entry')).toHaveLength(3)
})

it('does not confirm a session exited before its canvas was ready', async () => {
  await mountOverlay()
  await emit('overlay-mode-changed', { mode: 'drawing', revision: ++native.revision, zoomFrom: null })
  expect(native.calls.some(({ command }) => command === 'confirm_drawing_entry')).toBe(false)
  await sendEvent('overlay-mode-changed', 'hidden')
  await sendEvent('overlay-mode-changed', 'drawing')
  const confirmations = native.calls.filter(({ command }) => command === 'confirm_drawing_entry')
  expect(confirmations.map(({ payload }) => payload)).toEqual([{ revision: 3 }])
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

describe('guide lines (issue #109)', () => {
  function guides() {
    return {
      h: host.querySelector('.overlay-guide-line--h') as HTMLElement,
      v: host.querySelector('.overlay-guide-line--v') as HTMLElement,
    }
  }

  it('stays hidden when the setting is off', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'line' })
    await pointerMove({ clientX: 120, clientY: 90 })
    expect(guides().h.style.display).toBe('none')
    expect(guides().v.style.display).toBe('none')
  })

  it('follows the pointer with the line tool, while hovering and while drawing', async () => {
    native.config.general.guideLines = true
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'line' })
    await pointerMove({ clientX: 120, clientY: 90, buttons: 0 })
    const { h, v } = guides()
    expect(h.style.display).not.toBe('none')
    expect(h.style.transform).toBe('translateY(90px)')
    expect(v.style.transform).toBe('translateX(120px)')

    await pointerDown({ clientX: 120, clientY: 90 })
    await pointerMove({ clientX: 400, clientY: 260 })
    expect(h.style.display).not.toBe('none')
    expect(h.style.transform).toBe('translateY(260px)')
    expect(v.style.transform).toBe('translateX(400px)')
    await pointerUp({ clientX: 400, clientY: 260 })
  })

  it('stays hidden for freehand tools and over pins', async () => {
    native.config.general.guideLines = true
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pointerMove({ clientX: 120, clientY: 90, buttons: 0 })
    expect(guides().h.style.display).toBe('none')

    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'stamp' })
    await pointerMove({ clientX: 130, clientY: 95, buttons: 0 })
    expect(guides().h.style.display).not.toBe('none')
    await sendEvent(PIN_HOVER_EVENT, { label: 'pin-1', hovered: true })
    expect(guides().h.style.display).toBe('none')
  })

  it('reappears at the real pointer after a pin, not where the overlay last saw it', async () => {
    native.config.general.guideLines = true
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'line' })
    await pointerMove({ clientX: 120, clientY: 90, buttons: 0 })
    await sendEvent(PIN_HOVER_EVENT, { label: 'pin-1', hovered: true })
    // The pointer moved on over the pin window; the overlay saw none of it.
    native.pointerPosition = { x: 500, y: 320, screenX: 500, screenY: 320 }
    await sendEvent(PIN_HOVER_EVENT, { label: 'pin-1', hovered: false })
    const { h, v } = guides()
    expect(h.style.display).not.toBe('none')
    expect(h.style.transform).toBe('translateY(320px)')
    expect(v.style.transform).toBe('translateX(500px)')
  })
})

describe('endpoint snapping (issue #124)', () => {
  function marker() {
    return host.querySelector('.overlay-snap-anchor') as HTMLElement
  }

  it('highlights an existing endpoint while a line snaps to it and hides it on release', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'line' })

    await pointerDown({ clientX: 100, clientY: 100 })
    await pointerMove({ clientX: 300, clientY: 100 })
    await pointerUp({ clientX: 300, clientY: 100 })
    expect(marker().style.display).toBe('none')

    await pointerDown({ clientX: 100, clientY: 200 })
    await pointerMove({ clientX: 305, clientY: 104 })
    await nextTick()
    expect(marker().style.display).not.toBe('none')
    expect(marker().style.transform).toContain('translate(300px, 100px)')

    await pointerUp({ clientX: 305, clientY: 104 })
    expect(marker().style.display).toBe('none')
  })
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

  const gridLayer = () => host.querySelector<HTMLElement>('[data-whiteboard-grid]')
  const inkCanvas = () => host.querySelector('canvas.pointer-events-none') as HTMLCanvasElement

  it('shows a plain board with no grid layer unless the dots pattern is configured', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    const container = host.firstElementChild as HTMLElement
    expect(container.style.backgroundColor).not.toBe('')
    expect(gridLayer()).toBeNull()
    // The plain board keeps the opaque ink canvas it always had.
    expect(inkCanvas().style.backgroundColor).not.toBe('')
  })

  it('draws the dot grid on its own layer under the ink and follows live setting changes', async () => {
    native.config.general.whiteboardPattern = 'dots'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    const container = host.firstElementChild as HTMLElement
    // The dots belong to the board, never to the screen overlay.
    expect(gridLayer()).toBeNull()

    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    const layer = gridLayer()!
    expect(layer.style.backgroundSize).toBe('24px 24px')
    // Whole cells only, centred: the leftover width is split between the two edges.
    const columns = Math.floor(window.innerWidth / 24)
    expect(columns * 24).toBeLessThan(window.innerWidth)
    expect(layer.style.width).toBe(`${columns * 24}px`)
    expect(layer.style.left).toBe(`${Math.floor((window.innerWidth - columns * 24) / 2)}px`)
    expect(layer.style.height).toBe(`${Math.floor(window.innerHeight / 24) * 24}px`)
    expect(container.style.backgroundColor).not.toBe('')
    // Under the ink in paint order, and never in the way of the pointer.
    expect(layer.compareDocumentPosition(inkCanvas()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(layer.classList.contains('pointer-events-none')).toBe(true)
    // An opaque ink canvas would cover the grid.
    expect(inkCanvas().style.backgroundColor).toBe('')

    native.config.general.whiteboardPattern = 'none'
    await sendEvent('config-changed', native.config)
    expect(gridLayer()).toBeNull()
    expect(container.style.backgroundColor).not.toBe('')
    expect(inkCanvas().style.backgroundColor).not.toBe('')

    native.config.general.whiteboardPattern = 'dots'
    await sendEvent('config-changed', native.config)
    expect(gridLayer()).not.toBeNull()
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    expect(native.state?.whiteboardMode).toBe(false)
    expect(gridLayer()).toBeNull()
  })

  it('bakes the dotted board again after the overlay is resized', async () => {
    const dotCanvases: HTMLCanvasElement[] = []
    const getContext = vi.mocked(HTMLCanvasElement.prototype.getContext)
    const baseContext = getContext.getMockImplementation()!
    getContext.mockImplementation(function (this: HTMLCanvasElement, ...args: unknown[]) {
      const ctx = (baseContext as (...a: unknown[]) => unknown).apply(this, args) as CanvasRenderingContext2D
      vi.mocked(ctx.arc).mockImplementation(() => {
        dotCanvases.push(this)
      })
      return ctx
    } as typeof HTMLCanvasElement.prototype.getContext)
    const originalWidth = window.innerWidth

    native.config.general.whiteboardPattern = 'dots'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    dotCanvases.length = 0
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    await settle()
    await settle()
    const firstBoard = dotCanvases[0]
    expect(firstBoard.width).toBe(inkCanvas().width)

    try {
      window.innerWidth = originalWidth + 240
      window.dispatchEvent(new Event('resize'))
      await vi.advanceTimersByTimeAsync(2000)
      await nextTick()

      // The stale bake is freed and a board of the new size takes its place, off the capture path.
      const boards = [...new Set(dotCanvases)]
      expect(boards).toHaveLength(2)
      expect(firstBoard.width).toBe(0)
      expect(boards[1].width).toBe(inkCanvas().width)
      expect(inkCanvas().width).toBeGreaterThan(0)
      // The live layer is re-centred on the new width too.
      expect(gridLayer()!.style.width).toBe(`${Math.floor(window.innerWidth / 24) * 24}px`)

      const baked = dotCanvases.length
      await sendEvent('capture-prepare')
      expect(dotCanvases).toHaveLength(baked)
    } finally {
      window.innerWidth = originalWidth
    }
  })

  it('bakes the dotted board while idle so Alt+S only blits it, and frees it off the board', async () => {
    // Record which canvas each dot is rasterised on.
    const dotCanvases: HTMLCanvasElement[] = []
    const getContext = vi.mocked(HTMLCanvasElement.prototype.getContext)
    const baseContext = getContext.getMockImplementation()!
    getContext.mockImplementation(function (this: HTMLCanvasElement, ...args: unknown[]) {
      const ctx = (baseContext as (...a: unknown[]) => unknown).apply(this, args) as CanvasRenderingContext2D
      vi.mocked(ctx.arc).mockImplementation(() => {
        dotCanvases.push(this)
      })
      return ctx
    } as typeof HTMLCanvasElement.prototype.getContext)

    native.config.general.whiteboardPattern = 'dots'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    dotCanvases.length = 0
    await emit(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    await vi.advanceTimersByTimeAsync(100)
    // Entering the board must not pay for the bake up front.
    expect(dotCanvases).toHaveLength(0)

    await settle()
    await settle()
    const baked = dotCanvases.length
    expect(baked).toBeGreaterThan(0)
    const board = dotCanvases[0]
    expect(board.isConnected).toBe(false)
    expect(new Set(dotCanvases).size).toBe(1)

    // The capture export reuses the bake instead of rasterising the grid again.
    await sendEvent('capture-prepare')
    expect(native.calls.filter((call) => call.command === 'submit_capture_ink')).toHaveLength(1)
    expect(dotCanvases).toHaveLength(baked)
    expect(board.width).toBeGreaterThan(0)

    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    expect(native.state?.whiteboardMode).toBe(false)
    expect(board.width).toBe(0)
  })

  it('holds the grid where the ink saw it across a resize, until no ink can come back', async () => {
    const originalWidth = window.innerWidth
    const centred = (width: number) => {
      const columns = Math.floor(width / 24)
      return { left: `${Math.floor((width - columns * 24) / 2)}px`, width: `${columns * 24}px` }
    }
    // A width whose centred grid starts somewhere else than the current one.
    const resized = originalWidth + 250
    expect(centred(resized).left).not.toBe(centred(originalWidth).left)

    native.config.general.whiteboardPattern = 'dots'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    expect(gridLayer()!.style.left).toBe(centred(originalWidth).left)

    await pointerDown({ clientX: 40, clientY: 40 })
    await pointerMove({ clientX: 90, clientY: 70 })
    await pointerUp({ clientX: 90, clientY: 70 })
    // Drawing does not move the grid.
    expect(gridLayer()!.style.left).toBe(centred(originalWidth).left)

    try {
      window.innerWidth = resized
      window.dispatchEvent(new Event('resize'))
      await vi.advanceTimersByTimeAsync(2000)
      await nextTick()
      // The ink stayed at its coordinates, so the dots under it must too.
      expect(gridLayer()!.style.left).toBe(centred(originalWidth).left)
      expect(parseFloat(gridLayer()!.style.width) % 24).toBe(0)
      expect(parseFloat(gridLayer()!.style.left) + parseFloat(gridLayer()!.style.width)).toBeLessThanOrEqual(resized)

      // A cleared board can still get its ink back, which must land on the dots it left.
      await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'clearAll' })
      expect(native.state?.canClear).toBe(false)
      expect(gridLayer()!.style.left).toBe(centred(originalWidth).left)
      await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'undo' })
      expect(native.state?.canClear).toBe(true)
      expect(gridLayer()!.style.left).toBe(centred(originalWidth).left)

      // The same goes for ink that was undone and can be redone.
      await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'undo' })
      expect(native.state?.canClear).toBe(false)
      expect(gridLayer()!.style.left).toBe(centred(originalWidth).left)
      await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'redo' })
      expect(native.state?.canClear).toBe(true)
      expect(gridLayer()!.style.left).toBe(centred(originalWidth).left)

      // Ending the session drops the scene and its history: nothing left to line up with.
      await sendEvent('overlay-mode-changed', 'hidden')
      await sendEvent('overlay-mode-changed', 'drawing')
      await vi.advanceTimersByTimeAsync(2000)
      await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
      expect(native.state?.canUndo).toBe(false)
      expect(gridLayer()!.style.left).toBe(centred(resized).left)
      expect(gridLayer()!.style.width).toBe(centred(resized).width)
    } finally {
      window.innerWidth = originalWidth
    }
  })

  it('waits for a stroke in progress to end before baking the dotted board', async () => {
    const dotCanvases: HTMLCanvasElement[] = []
    const getContext = vi.mocked(HTMLCanvasElement.prototype.getContext)
    const baseContext = getContext.getMockImplementation()!
    getContext.mockImplementation(function (this: HTMLCanvasElement, ...args: unknown[]) {
      const ctx = (baseContext as (...a: unknown[]) => unknown).apply(this, args) as CanvasRenderingContext2D
      vi.mocked(ctx.arc).mockImplementation(() => {
        dotCanvases.push(this)
      })
      return ctx
    } as typeof HTMLCanvasElement.prototype.getContext)

    native.config.general.whiteboardPattern = 'dots'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await emit(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    await nextTick()
    dotCanvases.length = 0

    // The user starts drawing before the idle bake is due and keeps the stroke going past it.
    await pointerDown({ clientX: 40, clientY: 40 })
    await pointerMove({ clientX: 90, clientY: 70 })
    await settle()
    await settle()
    await pointerMove({ clientX: 140, clientY: 90 })
    expect(dotCanvases).toHaveLength(0)

    await pointerUp({ clientX: 140, clientY: 90 })
    await settle()
    await settle()
    expect(dotCanvases.length).toBeGreaterThan(0)
    expect(new Set(dotCanvases).size).toBe(1)
  })

  it('does not bake a board for a plain whiteboard', async () => {
    const createElement = vi.spyOn(document, 'createElement')
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    createElement.mockClear()
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    await settle()
    await settle()
    expect(createElement.mock.calls.filter(([tag]) => tag === 'canvas')).toHaveLength(0)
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

describe('free-form lasso selection', () => {
  async function pressKey(init: KeyboardEventInit) {
    window.dispatchEvent(new KeyboardEvent('keydown', init))
    await settle()
  }

  it('re-pressing V swaps the select tool to lasso and lassoing deletes only touched ink', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    // One editable stroke on the canvas.
    await pointerDown({ clientX: 100, clientY: 100 })
    await pointerMove({ clientX: 150, clientY: 150 })
    await pointerUp({ clientX: 150, clientY: 150 })
    expect(native.state?.canClear).toBe(true)

    await pressKey({ key: 'v' })
    expect(native.state?.currentTool).toBe('select')
    expect(native.state?.selectionMode).toBe('rect')

    // Spaced V presses cycle the mode; only a quick double-press selects all.
    await vi.advanceTimersByTimeAsync(SELECT_ALL_DOUBLE_MS)
    await pressKey({ key: 'v' })
    expect(native.state?.selectionMode).toBe('lasso')

    // Trace a closed lasso around the stroke, starting on empty canvas.
    await pointerDown({ clientX: 60, clientY: 60 })
    await pointerMove({ clientX: 200, clientY: 60 })
    await pointerMove({ clientX: 200, clientY: 200 })
    await pointerMove({ clientX: 60, clientY: 200 })
    await pointerUp({ clientX: 60, clientY: 60 })
    await pressKey({ key: 'Delete' })

    expect(native.state?.canClear).toBe(false)
  })

  it('uses the release point even when the last lasso preview excluded the stroke', async () => {
    native.config.general.selectionMode = 'lasso'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pointerDown({ clientX: 90, clientY: 170 })
    await pointerMove({ clientX: 110, clientY: 170 })
    await pointerUp({ clientX: 110, clientY: 170 })
    expect(native.state?.canClear).toBe(true)
    await pressKey({ key: 'v' })
    await pointerDown({ clientX: 60, clientY: 60 })
    await pointerMove({ clientX: 200, clientY: 60 })
    await pointerMove({ clientX: 200, clientY: 200 })
    // Only pointer-up turns the upper-right triangle into a square.
    await pointerUp({ clientX: 60, clientY: 200 })
    await pressKey({ key: 'Delete' })
    expect(native.state?.canClear).toBe(false)
  })

  it('starts from the persisted lasso mode', async () => {
    native.config.general.selectionMode = 'lasso'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pressKey({ key: 'v' })
    expect(native.state?.currentTool).toBe('select')
    expect(native.state?.selectionMode).toBe('lasso')
    expect(host.querySelector('.overlay-toast')?.textContent).toContain('Free selection (lasso)')
  })

  it('remembers the lasso mode after leaving and re-entering the select tool', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pressKey({ key: 'v' })
    await vi.advanceTimersByTimeAsync(SELECT_ALL_DOUBLE_MS)
    await pressKey({ key: 'v' })
    expect(native.state?.selectionMode).toBe('lasso')
    // The mode-toggle tip already names the newly active shape.
    expect(host.querySelector('.overlay-toast')?.textContent).toContain('Free selection (lasso)')

    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'pen' })
    await vi.advanceTimersByTimeAsync(SELECT_ALL_DOUBLE_MS)
    await pressKey({ key: 'v' })
    expect(native.state?.currentTool).toBe('select')
    expect(native.state?.selectionMode).toBe('lasso')
    expect(host.querySelector('.overlay-toast')?.textContent).toContain('Free selection (lasso)')
  })

  it('double-pressing V selects every annotation without changing the selection mode', async () => {
    native.config.general.selectionMode = 'lasso'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await drawStroke()
    expect(native.state?.canClear).toBe(true)

    // First press enters Select (lasso), the quick second press selects all.
    await pressKey({ key: 'v' })
    expect(native.state?.currentTool).toBe('select')
    expect(native.state?.selectionMode).toBe('lasso')
    await pressKey({ key: 'v' })
    expect(native.state?.selectionMode).toBe('lasso')
    expect(host.querySelector('.overlay-toast')?.textContent).toContain('Selected all 1 object')
  })

  it('a second V double-press clears the selection and keeps the mode', async () => {
    native.config.general.selectionMode = 'lasso'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await drawStroke()

    await pressKey({ key: 'v' })
    await pressKey({ key: 'v' })
    expect(host.querySelector('.overlay-toast')?.textContent).toContain('Selected all 1 object')

    // The next pair toggles the all-selected state off; the mode still ends up unchanged.
    await pressKey({ key: 'v' })
    await pressKey({ key: 'v' })
    expect(native.state?.selectionMode).toBe('lasso')
    expect(host.querySelector('.overlay-toast')?.textContent).toContain('Selection cleared')
  })

  it('a toolbar click between two V presses is not a double-press', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    await pressKey({ key: 'v' })
    expect(native.state?.currentTool).toBe('select')
    // No settle here: both V presses stay inside the double-press window.
    await emit(TOOLBAR_POINTER_UP_EVENT)
    await pressKey({ key: 'v' })

    expect(native.state?.selectionMode).toBe('lasso')
    expect(host.querySelector('.overlay-toast')?.textContent).toContain('Free selection (lasso)')
    expect(host.querySelector('.overlay-toast')?.textContent).not.toContain('Selected all')
  })
})

describe('interrupted pointer gestures', () => {
  async function activate() {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
  }

  function cancelPointer() {
    window.dispatchEvent(pointerEvent('pointercancel', { button: -1, buttons: 0, clientX: 0, clientY: 0 }))
  }

  it.each([0, 2])('does not sweep the object eraser to the cancellation coordinates (button %i)', async (button) => {
    native.config.general.eraserMode = 'object'
    await activate()
    await pointerDown({ clientX: 300, clientY: 100 })
    await pointerMove({ clientX: 300, clientY: 200 })
    await pointerUp({ clientX: 300, clientY: 200 })
    if (button === 0) await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'eraser' })
    await pointerDown({ button, buttons: button === 2 ? 2 : 1, clientX: 600, clientY: 300 })
    expect(native.state?.canClear).toBe(true)
    cancelPointer()
    await settle()
    expect(native.state?.canClear).toBe(true)
  })

  it('restores the one-shot shape tool after losing focus during a temporary erase', async () => {
    native.config.general.autoRevertToPen = true
    await activate()
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await pointerDown({ button: 2, buttons: 2 })
    expect(native.state?.currentTool).toBe('eraser')
    window.dispatchEvent(new Event('blur'))
    await settle()
    await pointerUp({ button: 2, buttons: 0 })
    expect(native.state?.currentTool).toBe('rect')
    await drawStroke()
    expect(native.state?.currentTool).toBe('pen')
  })

  it.each(['rect', 'lasso'] as const)('restores selection when a %s gesture is interrupted', async (mode) => {
    native.config.general.selectionMode = mode
    await activate()
    await drawStroke()
    const press = async (key: string) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key }))
      await settle()
    }
    await press('v')
    await press('v')
    expect(host.querySelector('.overlay-toast')?.textContent).toContain('Selected all 1 object')
    await pointerDown({ clientX: 600, clientY: 300 })
    await pointerMove({ clientX: 700, clientY: 350 })
    if (mode === 'rect') cancelPointer()
    else window.dispatchEvent(new Event('blur'))
    await settle()
    await press('Delete')
    expect(native.state?.canClear).toBe(false)
  })

  async function pressDuringResize(button: number) {
    window.dispatchEvent(new Event('resize'))
    await vi.advanceTimersByTimeAsync(100)
    previewCanvas().dispatchEvent(pointerEvent('pointerdown', { button, buttons: button === 2 ? 2 : 1 }))
    await vi.advanceTimersByTimeAsync(5)
    expect(previewCanvas().setPointerCapture).not.toHaveBeenCalled()
  }

  it.each([0, 2])('discards a deferred press on blur (button %i)', async (button) => {
    await activate()
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'select' })
    await pressDuringResize(button)
    window.dispatchEvent(new Event('blur'))
    await vi.advanceTimersByTimeAsync(500)
    expect(previewCanvas().setPointerCapture).not.toHaveBeenCalled()
    expect(native.state?.currentTool).toBe('select')
    await pointerDown()
    expect(previewCanvas().setPointerCapture).toHaveBeenCalled()
    await pointerUp()
  })

  it.each(['pointercancel', 'pointerup'])(
    'handles %s before layout settles without recapturing the pen',
    async (event) => {
      await activate()
      await pressDuringResize(0)
      if (event === 'pointercancel') cancelPointer()
      else previewCanvas().dispatchEvent(pointerEvent('pointerup'))
      await vi.advanceTimersByTimeAsync(500)
      expect(previewCanvas().setPointerCapture).not.toHaveBeenCalled()
      expect(native.state?.canClear).toBe(event === 'pointerup')
    },
  )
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

  it('commits a pen stroke on window blur and accepts a fresh press', async () => {
    await activatePen()
    await pointerDown({ ...pen, pressure: 0.8 })
    window.dispatchEvent(new Event('blur'))
    await settle()
    expect(native.state?.canClear).toBe(true)
    await pointerDown({ ...pen, pressure: 0.8 })
    await pointerUp({ ...pen })
    expect(strokeEndPointCounts()).toHaveLength(1)
  })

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

  it('starts drawing immediately without waiting for raise_toolbar IPC and skips it when toolbar is hidden', async () => {
    native.config.general.toolbarVisibility = 'always'
    let release!: () => void
    native.raiseToolbarBarrier = new Promise<void>((resolve) => {
      release = resolve
    })
    await activatePen()

    // Even with a pinned toolbar whose raise_toolbar IPC is still pending, early moves are captured.
    previewCanvas().dispatchEvent(pointerEvent('pointerdown', { clientX: 20, clientY: 20 }))
    await nextTick()
    previewCanvas().dispatchEvent(pointerEvent('pointermove', { clientX: 80, clientY: 80 }))
    previewCanvas().dispatchEvent(pointerEvent('pointerup', { clientX: 120, clientY: 120 }))
    release()
    native.raiseToolbarBarrier = null
    await settle()

    expect(strokeEndPointCounts()[0]).toBeGreaterThanOrEqual(2)
    expect(native.calls.some((call) => call.command === 'raise_toolbar')).toBe(true)

    // With toolbar hidden (space mode), pointerdown must not invoke raise_toolbar at all.
    native.config.general.toolbarVisibility = 'space'
    await sendEvent('config-changed', native.config)
    native.calls.length = 0
    await pointerDown({ clientX: 10, clientY: 10 })
    await pointerMove({ clientX: 40, clientY: 40 })
    await pointerUp({ clientX: 60, clientY: 60 })
    expect(native.calls.some((call) => call.command === 'raise_toolbar')).toBe(false)
    expect(native.calls.some((call) => call.command === 'plugin:event|emit')).toBe(false)
  })
})

describe('static zoom (issue #92)', () => {
  beforeEach(() => {
    // jsdom has no ImageData; the overlay only hands it to the (mocked) 2D context.
    vi.stubGlobal(
      'ImageData',
      class {
        constructor(
          public data: Uint8ClampedArray,
          public width: number,
          public height: number,
        ) {}
      },
    )
  })

  it('restores a cold zoom once even with whiteboard as the default entry', async () => {
    native.config.general.defaultEntryMode = 'whiteboard'
    native.initialMode = { mode: 'drawing', revision: ++native.revision, zoomFrom: 'hidden' }
    await mountOverlay()
    await sendEvent('overlay-mode-changed', native.initialMode)
    expect(native.state?.whiteboardMode).toBe(false)
    expect(zoomLayer()).not.toBeNull()
    expect(callsOf('zoom_capture')).toHaveLength(1)
    await key({ key: 'Escape' })
    expect(callsOf('zoom_finish')[0].payload).toEqual({ restoreMode: 'hidden' })
  })

  function zoomLayer(): HTMLCanvasElement | null {
    return host.querySelector('canvas.zoom-layer')
  }

  /** The drawing input canvas; the zoom layer shifts canvas indexes while it is mounted. */
  function inputCanvas(): Element {
    return host.querySelector('canvas.touch-none')!
  }

  async function key(init: KeyboardEventInit) {
    window.dispatchEvent(new KeyboardEvent('keydown', init))
    await settle()
    // Leaving zoom animates back to 1x first (capped at ~320ms).
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
  }

  async function lockZoomView() {
    zoomLayer()!.dispatchEvent(pointerEvent('pointerdown', { clientX: 200, clientY: 150 }))
    await settle()
  }

  function callsOf(command: string) {
    return native.calls.filter((call) => call.command === command)
  }

  it('freezes the screen, draws on the zoomed view and brings the old annotations back on Esc', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await drawStroke()
    expect(native.state?.canClear).toBe(true)

    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(callsOf('zoom_capture')).toHaveLength(1)
    expect(zoomLayer()?.classList.contains('zoom-layer--pan')).toBe(true)
    // The annotations are part of the frozen frame and leave the live canvas.
    expect(native.state?.canClear).toBe(false)

    await lockZoomView()
    expect(zoomLayer()?.classList.contains('zoom-layer--draw')).toBe(true)
    inputCanvas().dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 300 }))
    await settle()
    inputCanvas().dispatchEvent(pointerEvent('pointerup', { clientX: 340, clientY: 340 }))
    await settle()
    expect(native.state?.canClear).toBe(true)

    // First Esc goes back to panning, the second leaves zoom.
    await key({ key: 'Escape' })
    expect(zoomLayer()?.classList.contains('zoom-layer--pan')).toBe(true)
    await key({ key: 'Escape' })
    expect(zoomLayer()).toBeNull()
    // Exactly the original stroke is back: one undo empties the canvas.
    expect(native.state?.canClear).toBe(true)
    await key({ key: 'z', ctrlKey: true })
    expect(native.state?.canClear).toBe(false)
    // Zoom started inside a drawing session: the session continues, and Rust still
    // gets the call so it can lift the pins back above the overlay.
    expect(callsOf('zoom_finish').map((call) => call.payload)).toEqual([{ restoreMode: 'drawing' }])
  })

  it('swallows drawing shortcuts while panning; a tool key freezes the view and picks the tool', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    const color = native.state?.currentColor

    // Q (previous color) does nothing while the view still moves.
    await key({ key: 'q' })
    expect(native.state?.currentColor).toBe(color)
    expect(zoomLayer()?.classList.contains('zoom-layer--pan')).toBe(true)

    await key({ key: '3' })
    expect(zoomLayer()?.classList.contains('zoom-layer--draw')).toBe(true)
    expect(native.state?.currentTool).toBe('arrow')

    // W would leave the zoomed scene for the whiteboard.
    await key({ key: 'w' })
    expect(native.state?.whiteboardMode).toBe(false)
    expect(zoomLayer()).not.toBeNull()
  })

  it('freezes on the current tool key without cycling that tool', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })

    await key({ key: '1' })
    expect(zoomLayer()?.classList.contains('zoom-layer--draw')).toBe(true)
    expect(native.state?.currentTool).toBe('pen')
    expect(native.diagnostics.some((event) => event.message === 'pen cursor style cycled')).toBe(false)
  })

  it('tells the user that drawings on the zoomed view are dropped on exit', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await lockZoomView()
    inputCanvas().dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 300 }))
    await settle()
    inputCanvas().dispatchEvent(pointerEvent('pointerup', { clientX: 340, clientY: 340 }))
    await settle()

    await key({ key: 'Escape' })
    await key({ key: 'Escape' })
    expect(zoomLayer()).toBeNull()
    expect(host.textContent).toContain('drawings on the zoomed view were not kept')
  })

  it('exits without that notice when nothing was drawn while zoomed', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await key({ key: 'Escape' })
    expect(zoomLayer()).toBeNull()
    expect(host.textContent).not.toContain('were not kept')
  })

  it('does not hand the session back twice when it ends during the exit animation', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', { mode: 'drawing', revision: ++native.revision, zoomFrom: 'hidden' })
    expect(zoomLayer()).not.toBeNull()

    // Esc starts the zoom-out; the global toggle ends the session before it finishes.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await emit('overlay-mode-changed', { mode: 'hidden', revision: ++native.revision, zoomFrom: null })
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()

    expect(zoomLayer()).toBeNull()
    expect(callsOf('zoom_finish')).toHaveLength(0)
  })

  it('shows the pins hidden for the zoom again on every way out', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(callsOf('zoom_release_pins')).toHaveLength(0)
    await key({ key: 'Escape' })
    expect(callsOf('zoom_release_pins')).toHaveLength(1)

    // Leaving drawing mode while zoomed.
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await sendEvent('overlay-mode-changed', 'penetration')
    expect(callsOf('zoom_release_pins')).toHaveLength(2)
  })

  it('shows the pins again when the zoom fails after the screen was read', async () => {
    native.zoomCapture = () => new ArrayBuffer(3)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(zoomLayer()).toBeNull()
    expect(callsOf('zoom_release_pins').length).toBeGreaterThan(0)
  })

  it('tells the user why the zoom did not start', async () => {
    native.zoomCapture = () => new ArrayBuffer(3)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(zoomLayer()).toBeNull()
    expect(host.textContent).toContain('the screen could not be captured')
  })

  it('keeps the pins hidden while Alt+S captures the zoomed view', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await sendEvent('capture-prepare')
    await sendEvent('capture-ended')
    expect(zoomLayer()).not.toBeNull()
    expect(callsOf('zoom_release_pins')).toHaveLength(0)
  })

  it('reports zoom to the toolbar so its button can show the state', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.zoomActive).toBe(false)
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(native.state?.zoomActive).toBe(true)
    await key({ key: 'Escape' })
    expect(native.state?.zoomActive).toBe(false)
  })

  it('still opens the toolbar popup with Space while zoomed', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })

    // Panning: Space opens the panel without leaving the zoom.
    await key({ key: ' ' })
    expect(callsOf('set_toolbar_popup').map((call) => (call.payload as { visible: boolean }).visible)).toEqual([true])
    expect(zoomLayer()).not.toBeNull()

    // Drawing on the frozen view: Space closes it again.
    await lockZoomView()
    await key({ key: ' ' })
    expect(callsOf('set_toolbar_popup').map((call) => (call.payload as { visible: boolean }).visible)).toEqual([
      true,
      false,
    ])
    expect(zoomLayer()?.classList.contains('zoom-layer--draw')).toBe(true)
  })

  it('takes the pinned toolbar off the magnified screen and puts it back after the zoom', async () => {
    native.config.general.toolbarVisibility = 'always'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(callsOf('set_toolbar_visible').map((call) => (call.payload as { visible: boolean }).visible)).toEqual([
      false,
    ])

    await key({ key: 'Escape' })
    expect(callsOf('set_toolbar_visible').map((call) => (call.payload as { visible: boolean }).visible)).toEqual([
      false,
      true,
    ])
  })

  it('puts the pinned toolbar back when the zoom fails after hiding it', async () => {
    native.config.general.toolbarVisibility = 'always'
    native.zoomCapture = () => new ArrayBuffer(3)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(callsOf('set_toolbar_visible').map((call) => (call.payload as { visible: boolean }).visible)).toEqual([
      false,
      true,
    ])
  })

  it('keeps the pinned toolbar hidden when the zoom ends the drawing session', async () => {
    native.config.general.toolbarVisibility = 'always'
    await mountOverlay()
    // A shortcut-opened zoom starts before the drawing session is active.
    await sendEvent('overlay-mode-changed', { mode: 'drawing', revision: ++native.revision, zoomFrom: 'hidden' })
    expect(callsOf('set_toolbar_visible').map((call) => (call.payload as { visible: boolean }).visible)).toEqual([
      false,
    ])

    await key({ key: 'Escape' })
    expect(callsOf('set_toolbar_visible').map((call) => (call.payload as { visible: boolean }).visible)).toEqual([
      false,
    ])
  })

  it('hands a session opened by the zoom shortcut back to the mode it came from', async () => {
    native.config.general.defaultEntryMode = 'whiteboard'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', { mode: 'drawing', revision: ++native.revision, zoomFrom: 'hidden' })
    expect(zoomLayer()).not.toBeNull()
    // The zoom shortcut magnifies the screen even when whiteboard is the default entry.
    expect(native.state?.whiteboardMode).toBe(false)

    await key({ key: 'Escape' })
    expect(zoomLayer()).toBeNull()
    expect(callsOf('zoom_finish').map((call) => call.payload)).toEqual([{ restoreMode: 'hidden' }])
  })

  it('closes a pending toolbar popup on Escape without leaving drawing', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }))
    await key({ key: 'Escape' })
    expect(callsOf('set_toolbar_popup').map((call) => (call.payload as { visible: boolean }).visible)).toEqual([false])
    expect(callsOf('exit_drawing')).toHaveLength(0)
  })

  it('leaves Escape to the input method during composition', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await key({ key: 'Escape', isComposing: true })
    expect(callsOf('exit_drawing')).toHaveLength(0)
  })

  const pngBytes = new Uint8Array([137, 80, 78, 71]).buffer
  function encodePng(callback: BlobCallback) {
    callback({ size: pngBytes.byteLength, type: 'image/png', arrayBuffer: async () => pngBytes } as Blob)
  }

  it.each(['zoom', 'whiteboard'])('allows retry after %s export throws', async (mode) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    if (mode === 'zoom') await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    else await key({ key: 'w' })
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(() => {
      throw new Error('export failed')
    })
    await key({ key: 'Control', ctrlKey: true })
    await key({ key: 'c', ctrlKey: true })
    expect(encode).toHaveBeenCalled()
    expect(callsOf('copy_whiteboard')).toHaveLength(0)
    encode.mockImplementation(encodePng)
    await key({ key: 'c', ctrlKey: true })
    expect(callsOf('copy_whiteboard')).toHaveLength(1)
    expect(callsOf('copy_whiteboard')[0].payload).toEqual(pngBytes)
  })

  it('copies the magnified view, not the desktop under it', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(encodePng)
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })

    await key({ key: 'c', ctrlKey: true })
    await lockZoomView()
    await key({ key: 'Control' })
    await key({ key: 'c', ctrlKey: true })

    expect(callsOf('copy_whiteboard')).toHaveLength(2)
    expect(callsOf('copy_screen')).toHaveLength(0)
  })

  it('bakes the magnified view into Alt+S and keeps zooming after the screenshot', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await lockZoomView()

    await sendEvent('capture-prepare')
    const frames = callsOf('submit_capture_frame')
    expect(frames).toHaveLength(1)
    // Bare full-viewport RGBA as the raw body (the size travels in headers).
    const body = frames[0].payload as Uint8Array
    expect(body).toBeInstanceOf(Uint8Array)
    const viewCanvas = zoomLayer()!
    expect(body.byteLength).toBe(viewCanvas.width * viewCanvas.height * 4)
    // The sparse-ink path would bake the bare desktop under the screenshot.
    expect(callsOf('submit_capture_ink')).toHaveLength(0)
    // The capture UI can paint this frame before Rust's preview PNG exists.
    expect(localCaptureFrame.value?.width).toBe(viewCanvas.width)

    await sendEvent('capture-ended')
    expect(localCaptureFrame.value).toBeNull()
    expect(zoomLayer()?.classList.contains('zoom-layer--draw')).toBe(true)
  })

  it('does not offer a zoom frame to a capture taken outside zoom', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await drawStroke()
    await sendEvent('capture-prepare')
    expect(localCaptureFrame.value).toBeNull()
    expect(callsOf('submit_capture_frame')).toHaveLength(0)
  })

  it('cancels Alt+S instead of publishing an unzoomed frame when the zoom frame cannot be sent', async () => {
    native.submitCaptureFrame = () => {
      throw new Error('ipc failed')
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await lockZoomView()

    await sendEvent('capture-prepare')
    expect(callsOf('submit_capture_frame')).toHaveLength(2)
    // The plain-ink fallback would bake magnified ink over the unzoomed desktop.
    expect(callsOf('submit_capture_ink')).toHaveLength(0)
    expect(callsOf('capture_cancel').map((call) => call.payload)).toEqual([{ generation: 7 }])
    // The cancelled capture must not keep showing the zoom frame.
    expect(localCaptureFrame.value).toBeNull()
  })

  it('keeps the frozen whiteboard view visible while drawing on it', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    expect(native.state?.whiteboardMode).toBe(true)
    const inkCanvas = () => host.querySelector('canvas.pointer-events-none') as HTMLCanvasElement
    expect(inkCanvas().style.backgroundColor).not.toBe('')

    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(zoomLayer()).not.toBeNull()
    // An opaque ink canvas above the zoom layer would hide the frozen board.
    expect(inkCanvas().style.backgroundColor).toBe('')

    await key({ key: 'Escape' })
    expect(inkCanvas().style.backgroundColor).not.toBe('')
  })

  it('keeps the pinned dot grid through a zoom, which stashes the ink it is pinned for', async () => {
    const originalWidth = window.innerWidth
    const gridLeft = () => host.querySelector<HTMLElement>('[data-whiteboard-grid]')!.style.left
    native.config.general.whiteboardPattern = 'dots'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    await drawStroke()
    const pinned = gridLeft()

    try {
      // A width that would centre the grid elsewhere: only the pin keeps it in place.
      window.innerWidth = originalWidth + 250
      window.dispatchEvent(new Event('resize'))
      await vi.advanceTimersByTimeAsync(2000)
      await nextTick()
      expect(gridLeft()).toBe(pinned)

      await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
      expect(zoomLayer()).not.toBeNull()
      // The scene is empty while zoomed; that must not read as "the board was cleared".
      expect(native.state?.canClear).toBe(false)
      expect(gridLeft()).toBe(pinned)

      await key({ key: 'Escape' })
      expect(zoomLayer()).toBeNull()
      expect(native.state?.canClear).toBe(true)
      expect(gridLeft()).toBe(pinned)
    } finally {
      window.innerWidth = originalWidth
    }
  })

  function zoomResumes() {
    return native.diagnostics
      .filter((event) => event.message === 'zoom panning resumed')
      .map((event) => (event.detail as { reason?: string; baked?: boolean } | undefined) ?? {})
  }

  it('bakes the drawings into the frozen view when Esc goes back to panning', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await lockZoomView()
    inputCanvas().dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 300 }))
    await settle()
    inputCanvas().dispatchEvent(pointerEvent('pointerup', { clientX: 340, clientY: 340 }))
    await settle()
    expect(native.state?.canClear).toBe(true)

    await key({ key: 'Escape' })
    expect(zoomLayer()?.classList.contains('zoom-layer--pan')).toBe(true)
    // The stroke now lives in the frozen image, not on the editable canvas.
    expect(native.state?.canClear).toBe(false)
    expect(zoomResumes()).toEqual([{ reason: 'keyboard', baked: true }])
  })

  it('lets Esc clear a selection before it leaves the frozen view', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await lockZoomView()
    inputCanvas().dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 300 }))
    await settle()
    inputCanvas().dispatchEvent(pointerEvent('pointerup', { clientX: 340, clientY: 340 }))
    await settle()
    // Ctrl+A selects everything on the frozen view.
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }))
    await settle()

    await key({ key: 'Escape' })
    expect(zoomLayer()?.classList.contains('zoom-layer--draw')).toBe(true)
    await key({ key: 'Escape' })
    expect(zoomLayer()?.classList.contains('zoom-layer--pan')).toBe(true)
  })

  it('goes back to panning on a plain wheel, keeping what was drawn', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await lockZoomView()
    inputCanvas().dispatchEvent(pointerEvent('pointerdown', { clientX: 300, clientY: 300 }))
    await settle()
    inputCanvas().dispatchEvent(pointerEvent('pointerup', { clientX: 340, clientY: 340 }))
    await settle()

    inputCanvas().dispatchEvent(new WheelEvent('wheel', { deltaY: -100, bubbles: true, cancelable: true }))
    await settle()
    expect(zoomLayer()?.classList.contains('zoom-layer--pan')).toBe(true)
    expect(zoomResumes()).toEqual([{ reason: 'wheel', baked: true }])
  })

  it('shows the zoom level, flags the limit and reopens at the last level', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })

    await key({ key: 'ArrowUp' })
    expect(host.textContent).toContain('Zoom 2.5×')
    await key({ key: 'Escape' })

    // The next zoom opens at 2.5×, so one step lands on 3.1×.
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await key({ key: 'ArrowUp' })
    expect(host.textContent).toContain('Zoom 3.1×')

    for (let i = 0; i < 12; i++) await key({ key: 'ArrowUp' })
    expect(host.textContent).toContain('Maximum zoom (8×)')
  })

  it('leaves zoom when the zoom shortcut is pressed again', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(zoomLayer()).not.toBeNull()
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    expect(zoomLayer()).toBeNull()
  })

  it('ends zoom and restores the annotations when the session leaves drawing mode', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await drawStroke()
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(native.state?.canClear).toBe(false)

    await sendEvent('overlay-mode-changed', 'penetration')
    expect(zoomLayer()).toBeNull()
    expect(native.state?.canClear).toBe(true)
  })

  it('reports a failed screen read and returns to the previous mode', async () => {
    native.zoomCapture = () => {
      throw new Error('screen capture denied')
    }
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mountOverlay()
    await sendEvent('overlay-mode-changed', { mode: 'drawing', revision: ++native.revision, zoomFrom: 'preserved' })

    expect(zoomLayer()).toBeNull()
    expect(callsOf('zoom_finish').map((call) => call.payload)).toEqual([{ restoreMode: 'preserved' }])
  })

  it('rejects a malformed frame instead of zooming garbage', async () => {
    native.zoomCapture = () => new ArrayBuffer(3)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await drawStroke()
    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })

    expect(zoomLayer()).toBeNull()
    expect(native.state?.canClear).toBe(true)
  })

  it('shows zoom-in directly without flashing the pen cursor or guide lines while entering zoom from hidden', async () => {
    native.config.general.guideLines = true
    let resolveCapture!: (frame: ArrayBuffer) => void
    native.zoomCapture = () =>
      new Promise<ArrayBuffer>((resolve) => {
        resolveCapture = resolve
      })

    await mountOverlay()
    await sendEvent('overlay-mode-changed', { mode: 'drawing', revision: ++native.revision, zoomFrom: 'hidden' })

    const canvas = inputCanvas() as HTMLElement
    const cursor = canvas.nextElementSibling as HTMLElement
    const guideH = host.querySelector('.overlay-guide-line--h') as HTMLElement
    const guideV = host.querySelector('.overlay-guide-line--v') as HTMLElement

    // While zoom_capture is still reading the screen, the pen cursor and guide lines stay hidden.
    expect(zoomLayer()).toBeNull()
    expect(cursor.style.display).toBe('none')
    expect(guideH.style.display).toBe('none')
    expect(guideV.style.display).toBe('none')
    expect(canvas.style.cursor).toBe('zoom-in')

    resolveCapture(zoomFrame(4, 4))
    await settle()

    expect(zoomLayer()?.classList.contains('zoom-layer--pan')).toBe(true)
    expect(cursor.style.display).toBe('none')

    // Locking the zoomed view enters draw phase, where the pen cursor belongs.
    await lockZoomView()
    expect(cursor.style.display).not.toBe('none')
  })

  it('replaces the pen cursor with zoom-in immediately when starting zoom from drawing mode', async () => {
    let resolveCapture!: (frame: ArrayBuffer) => void
    native.zoomCapture = () =>
      new Promise<ArrayBuffer>((resolve) => {
        resolveCapture = resolve
      })

    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    const canvas = inputCanvas() as HTMLElement
    const cursor = canvas.nextElementSibling as HTMLElement
    expect(cursor.style.display).not.toBe('none')

    await sendEvent('zoom-toggle', { restoreMode: 'drawing' })
    expect(zoomLayer()).toBeNull()
    expect(cursor.style.display).toBe('none')
    expect(canvas.style.cursor).toBe('zoom-in')

    resolveCapture(zoomFrame(4, 4))
    await settle()
    expect(zoomLayer()?.classList.contains('zoom-layer--pan')).toBe(true)

    // Returning to the original drawing session restores the pen cursor.
    await key({ key: 'Escape' })
    expect(zoomLayer()).toBeNull()
    expect(cursor.style.display).not.toBe('none')
  })

  it('does not flash the pen cursor while exiting zoom back to hidden', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', { mode: 'drawing', revision: ++native.revision, zoomFrom: 'hidden' })
    expect(zoomLayer()).not.toBeNull()

    await key({ key: 'Escape' })
    const canvas = inputCanvas() as HTMLElement
    const cursor = canvas.nextElementSibling as HTMLElement

    // Before Rust emits overlay-mode-changed('hidden'), the pen cursor must not flash back.
    expect(zoomLayer()).toBeNull()
    expect(cursor.style.display).toBe('none')
    expect(canvas.style.cursor).toBe('default')

    // Once the mode settles, a later normal drawing session shows the pen cursor again.
    await sendEvent('overlay-mode-changed', 'hidden')
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(cursor.style.display).not.toBe('none')
  })

  it('does not flash the pen cursor when zoom capture fails for a hidden session', async () => {
    native.zoomCapture = () => new ArrayBuffer(3)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await mountOverlay()
    await sendEvent('overlay-mode-changed', { mode: 'drawing', revision: ++native.revision, zoomFrom: 'hidden' })

    const canvas = inputCanvas() as HTMLElement
    const cursor = canvas.nextElementSibling as HTMLElement
    expect(zoomLayer()).toBeNull()
    expect(cursor.style.display).toBe('none')
    expect(callsOf('zoom_finish').map((call) => call.payload)).toEqual([{ restoreMode: 'hidden' }])
  })
})

describe('mosaic fill (M)', () => {
  async function pressKey(init: KeyboardEventInit) {
    window.dispatchEvent(new KeyboardEvent('keydown', init))
    await settle()
  }

  function sampleRequests() {
    return native.calls
      .filter((call) => call.command === 'sample_region')
      .map((call) => (call.payload as { request: Record<string, unknown> }).request)
  }

  it('samples the drawn box on drop and sends the overlay viewport with it', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await pressKey({ key: 'm' })

    await pointerDown({ clientX: 100, clientY: 100 })
    await pointerMove({ clientX: 200, clientY: 150 })
    await pointerUp({ clientX: 300, clientY: 200 })

    const requests = sampleRequests()
    // The live preview must never hide the overlay; the drop may.
    expect(requests.some((request) => request.allowHide === false)).toBe(true)
    const commit = requests.find((request) => request.allowHide === true)
    expect(commit).toMatchObject({ x: 100, y: 100, width: 100, height: 50 })
    expect(commit?.viewportWidth).toBe(window.innerWidth)
    expect(commit?.viewportHeight).toBe(window.innerHeight)
  })

  it('does not sample the desktop on the whiteboard', async () => {
    native.config.general.defaultEntryMode = 'whiteboard'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    expect(native.state?.whiteboardMode).toBe(true)

    native.calls.length = 0
    await pressKey({ key: 'm' })

    expect(sampleRequests()).toHaveLength(0)
    expect(native.diagnostics.some((event) => event.message === 'shape mosaic refused')).toBe(true)
  })

  it('ignores an auto-repeated M press', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pressKey({ key: 'm', repeat: true })
    expect(native.diagnostics.some((event) => event.message === 'shape mosaic armed')).toBe(false)
  })

  it('keeps the mosaic armed when M is pressed again', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await pressKey({ key: 'm' })
    await pressKey({ key: 'm' })

    await pointerDown({ clientX: 20, clientY: 20 })
    await pointerMove({ clientX: 120, clientY: 70 })
    await pointerUp({ clientX: 120, clientY: 70 })
    expect(sampleRequests().some((request) => request.allowHide === true)).toBe(true)
  })

  it('leaves the armed mosaic for a color fill when F is pressed', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await pressKey({ key: 'm' })
    await pressKey({ key: 'f' })

    // F returns to a normal color fill, which must not read the desktop.
    await pointerDown({ clientX: 20, clientY: 20 })
    await pointerMove({ clientX: 120, clientY: 70 })
    await pointerUp({ clientX: 120, clientY: 70 })
    expect(sampleRequests()).toHaveLength(0)
  })

  it('drops an armed mosaic when entering the whiteboard, so no desktop read happens', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pressKey({ key: 'm' })
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'toggleWhiteboard' })
    expect(native.state?.whiteboardMode).toBe(true)

    native.calls.length = 0
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await pointerDown({ clientX: 10, clientY: 10 })
    await pointerMove({ clientX: 60, clientY: 50 })
    await pointerUp({ clientX: 60, clientY: 50 })

    expect(sampleRequests()).toHaveLength(0)
  })
})

describe('select mode cursor (issue #122)', () => {
  async function pressKey(init: KeyboardEventInit) {
    window.dispatchEvent(new KeyboardEvent('keydown', init))
    await settle()
  }

  function cursorOverlay() {
    const canvas = host.querySelectorAll('canvas')[1] as HTMLCanvasElement
    const container = canvas.nextElementSibling as HTMLElement
    return { canvas, container }
  }

  it('shows a custom select cursor in Select mode (V) and switches badge between rect and lasso', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pressKey({ key: 'v' })
    await pointerMove({ clientX: 200, clientY: 150, buttons: 0 })

    const { canvas, container } = cursorOverlay()
    expect(container.style.display).not.toBe('none')
    expect(canvas.style.cursor).toBe('none')
    expect(container.style.transform).toBe('translate(197px, 148px)')
    const svg = container.querySelector('svg[data-cursor-glyph="select"]')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('data-selection-mode')).toBe('rect')

    await vi.advanceTimersByTimeAsync(SELECT_ALL_DOUBLE_MS)
    await pressKey({ key: 'v' })
    expect(container.querySelector('svg[data-cursor-glyph="select"]')?.getAttribute('data-selection-mode')).toBe(
      'lasso',
    )
  })

  it('restores the standard system mouse pointer in click-through mode (X) and resumes select cursor on return', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pressKey({ key: 'v' })

    const { canvas, container } = cursorOverlay()
    expect(container.style.display).not.toBe('none')
    expect(canvas.style.cursor).toBe('none')

    await sendEvent('overlay-mode-changed', 'penetration')
    expect(container.style.display).toBe('none')
    expect(canvas.style.cursor).toBe('default')

    await sendEvent('overlay-mode-changed', 'drawing')
    expect(container.style.display).not.toBe('none')
    expect(canvas.style.cursor).toBe('none')
    expect(container.querySelector('svg[data-cursor-glyph="select"]')).not.toBeNull()
  })

  it('yields to contextual move and resize cursors when hovering annotations or reshape handles', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    // Draw a rectangle from (100, 100) to (220, 180)
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await pointerDown({ clientX: 100, clientY: 100 })
    await pointerMove({ clientX: 220, clientY: 180 })
    await pointerUp({ clientX: 220, clientY: 180 })

    // Enter select mode on empty canvas → custom select cursor
    await pressKey({ key: 'v' })
    await pointerMove({ clientX: 20, clientY: 20, buttons: 0 })
    const { canvas, container } = cursorOverlay()
    expect(container.style.display).not.toBe('none')
    expect(canvas.style.cursor).toBe('none')

    // Hover the rectangle's top edge → contextual move cursor
    await pointerMove({ clientX: 160, clientY: 100, buttons: 0 })
    expect(container.style.display).toBe('none')
    expect(canvas.style.cursor).toBe('move')

    // Click to select the rectangle, then hover its bottom-right corner handle → contextual resize cursor
    await pointerDown({ clientX: 160, clientY: 100 })
    await pointerUp({ clientX: 160, clientY: 100 })
    await pointerMove({ clientX: 220, clientY: 180, buttons: 0 })
    expect(container.style.display).toBe('none')
    expect(canvas.style.cursor).toBe('nwse-resize')

    // Move back to empty canvas → custom select cursor returns
    await pointerMove({ clientX: 20, clientY: 20, buttons: 0 })
    expect(container.style.display).not.toBe('none')
    expect(canvas.style.cursor).toBe('none')
  })

  it('keeps the custom select cursor active during marquee drag even if a hover rAF was pending', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    // Draw a rectangle from (100, 100) to (220, 180)
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectTool', tool: 'rect' })
    await pointerDown({ clientX: 100, clientY: 100 })
    await pointerMove({ clientX: 220, clientY: 180 })
    await pointerUp({ clientX: 220, clientY: 180 })

    await pressKey({ key: 'v' })
    const { canvas, container } = cursorOverlay()

    // Dispatch a hover move near the rectangle WITHOUT settling timers, then immediately
    // start a marquee drag on empty canvas before the hover rAF can run.
    previewCanvas().dispatchEvent(pointerEvent('pointermove', { clientX: 160, clientY: 100, buttons: 0 }))
    await pointerDown({ clientX: 20, clientY: 20 })
    await pointerMove({ clientX: 160, clientY: 140 })

    expect(container.style.display).not.toBe('none')
    expect(canvas.style.cursor).toBe('none')

    await pointerUp({ clientX: 160, clientY: 140 })
  })

  it('restores drawing color, fill color, and fill opacity from config on startup', async () => {
    native.config.general.drawingColor = '#007AFF'
    native.config.general.shapeFillColor = '#34C759'
    native.config.general.shapeFill = 0.25

    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    expect(native.state?.currentColor).toBe('#007AFF')
    expect(native.state?.shapeFillColor).toBe('#34C759')

    // Pressing F once should advance from restored 0.25 to 0.50 (not 0 -> 0.25).
    await pressKey({ key: 'f' })
    await vi.advanceTimersByTimeAsync(300)
    const saves = native.calls.filter((call) => call.command === 'save_drawing_style')
    expect(saves.at(-1)?.payload).toEqual({
      drawingColor: '#007AFF',
      shapeFillColor: '#34C759',
      shapeFill: 0.5,
    })
  })

  it('preserves outline-only fill opacity when config has a saved fill color with shapeFill 0', async () => {
    native.config.general.drawingColor = '#007AFF'
    native.config.general.shapeFillColor = '#34C759'
    native.config.general.shapeFill = 0

    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    expect(native.state?.shapeFillColor).toBe('#34C759')

    // Pressing F once should advance from 0 to 0.25 (proving 0 was not bumped to 0.25 on load).
    await pressKey({ key: 'f' })
    await vi.advanceTimersByTimeAsync(300)
    const saves = native.calls.filter((call) => call.command === 'save_drawing_style')
    expect(saves.at(-1)?.payload).toEqual({
      drawingColor: '#007AFF',
      shapeFillColor: '#34C759',
      shapeFill: 0.25,
    })
  })

  it('persists drawing color, fill color, and fill opacity changes and flushes on exit', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectColor', color: '#007AFF' })
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectFillColor', color: '#FFCC02' })
    await pressKey({ key: 'f' })

    // Exiting before the 250ms debounce flushes immediately.
    await sendEvent('overlay-mode-changed', 'hidden')

    const saves = native.calls.filter((call) => call.command === 'save_drawing_style')
    expect(saves.length).toBeGreaterThan(0)
    expect(saves.at(-1)?.payload).toEqual({
      drawingColor: '#007AFF',
      shapeFillColor: '#FFCC02',
      shapeFill: 0.5,
    })
  })

  it.each(['manual', 'automatic'])('targets the pen color after a %s return from rectangle', async (mode) => {
    native.config.general.autoRevertToPen = mode === 'automatic'
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pressKey({ key: '4' })
    await pressKey({ key: 'g' })
    await pressKey({ key: 'q' })
    const preset = native.state?.shapeFillColor
    const stroke = native.state?.currentColor
    expect(preset).toBeTruthy()
    if (mode === 'manual') {
      await pressKey({ key: '1' })
    } else {
      await pointerDown()
      await pointerUp({ clientX: 180, clientY: 160 })
    }
    expect(native.state?.currentTool).toBe('pen')
    expect(native.state?.colorTarget).toBe('stroke')
    await pressKey({ key: 'e' })
    expect(native.state?.currentColor).not.toBe(stroke)
    expect(native.state?.shapeFillColor).toBe(preset)
  })

  it.each([
    ['rect', { ctrlKey: true }],
    ['ellipse', { shiftKey: true }],
    ['line', { altKey: true }],
    ['arrow', { ctrlKey: true, shiftKey: true }],
    ['eraser', { button: 2, buttons: 2 }],
  ] as const)('preserves the pen fill target across temporary %s gestures', async (tool, keys) => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pressKey({ key: 'g' })
    await pressKey({ key: 'q' })
    const preset = native.state?.shapeFillColor
    const stroke = native.state?.currentColor
    await pointerDown(keys)
    expect(native.state?.currentTool).toBe(tool)
    await pointerUp({ button: tool === 'eraser' ? 2 : 0, buttons: 0, clientX: 180, clientY: 160 })
    expect(native.state?.currentTool).toBe('pen')
    expect(native.state?.colorTarget).toBe('fill')
    expect(native.state?.shapeFillColor).toBe(preset)
    await pressKey({ key: 'e' })
    expect(native.state?.currentColor).toBe(stroke)
    expect(native.state?.shapeFillColor).not.toBe(preset)
  })

  it('reports independent fills across the entire selection and clears them on reset', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')
    await pressKey({ key: '4' })
    for (const x of [50, 250]) {
      if (x === 250) await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectFillColor', color: '#336699' })
      await pointerDown({ clientX: x, clientY: 50 })
      await pointerMove({ clientX: x + 80, clientY: 120 })
      await pointerUp({ clientX: x + 80, clientY: 120 })
    }
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectAll' })
    expect(native.state).toMatchObject({
      hasFillableSelection: true,
      shapeFillColor: null,
      selectionHasFillColor: true,
    })
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectFillColor', color: null })
    expect(native.state?.selectionHasFillColor).toBe(false)
  })

  it('toggles outline/fill color target with G and routes Q/E to the active target', async () => {
    await mountOverlay()
    await sendEvent('overlay-mode-changed', 'drawing')

    const penColor = native.state?.currentColor
    await pressKey({ key: 'g' })
    expect(native.state?.colorTarget).toBe('fill')
    await pressKey({ key: 'q' })
    const preset = native.state?.shapeFillColor
    expect(preset).toBeTruthy()
    expect(native.state?.currentColor).toBe(penColor)
    await pointerDown({ ctrlKey: true })
    expect(native.state?.currentTool).toBe('rect')
    await pointerUp({ clientX: 180, clientY: 160 })
    expect(native.state?.currentTool).toBe('pen')
    expect(native.state?.shapeFillColor).toBe(preset)
    await pressKey({ key: 'g' })
    expect(native.state?.colorTarget).toBe('stroke')

    await pressKey({ key: '4' })
    const initialStroke = native.state?.currentColor
    await pressKey({ key: 'g' })
    expect(native.state?.colorTarget).toBe('fill')

    await pressKey({ key: 'e' })
    expect(native.state?.currentColor).toBe(initialStroke)
    expect(native.state?.shapeFillColor).not.toBeNull()
    const cycledFill = native.state?.shapeFillColor

    // Toolbar selectColorTarget back to stroke routes Q/E to outline color again.
    await sendEvent(TOOLBAR_ACTION_EVENT, { type: 'selectColorTarget', target: 'stroke' })
    expect(native.state?.colorTarget).toBe('stroke')
    await pressKey({ key: 'e' })
    expect(native.state?.currentColor).not.toBe(initialStroke)
    expect(native.state?.shapeFillColor).toBe(cycledFill)

    await pressKey({ key: 'g' })
    expect(native.state?.colorTarget).toBe('fill')

    // Temporary RMB hold-erase must not lose the fill target once released.
    await pointerDown({ button: 2, buttons: 2, clientX: 120, clientY: 120 })
    await pointerUp({ button: 2, buttons: 0, clientX: 120, clientY: 120 })
    expect(native.state?.currentTool).toBe('rect')
    expect(native.state?.colorTarget).toBe('fill')

    await pressKey({ key: '6' })
    await pressKey({ key: 'g' })
    expect(native.state?.colorTarget).toBe('stroke')
  })
})
