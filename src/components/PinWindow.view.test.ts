/** @vitest-environment jsdom */
import { createApp, nextTick, type App } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit } from '@tauri-apps/api/event'
import PinWindow from './PinWindow.vue'

let app: App | null = null
let host: HTMLDivElement
const setSize = vi.fn()
const setPosition = vi.fn()
const startDragging = vi.fn()
const closePin = vi.fn()
let mockScale = 1
const menuCalls: Array<Record<string, unknown>> = []
const mockImage = { width: 600, height: 400 }
const originalWidth = window.innerWidth
const originalHeight = window.innerHeight

async function waitForLayout() {
  await nextTick()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  // Match the payload size (600x400 + 2x12 pad) so the first read is 100%.
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 624 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 424 })
  sessionStorage.clear()
  window.location.hash = '#pin/1'
  mockWindows('pin-1')
  setSize.mockClear()
  setPosition.mockClear()
  startDragging.mockClear()
  closePin.mockClear()
  mockScale = 1
  menuCalls.length = 0
  mockImage.width = 600
  mockImage.height = 400
  mockIPC(
    (command, args) => {
      if (command === 'get_pin_image') {
        return {
          label: 'pin-1',
          path: '',
          width: mockImage.width,
          height: mockImage.height,
          background: '#111111',
          pad: 12,
        }
      }
      if (command === 'get_pin_data_url') return 'data:image/png;base64,AAAA'
      if (command === 'show_pin_window') return null
      if (command === 'pin_copy' || command === 'pin_save') return null
      if (command === 'pin_close') return closePin()
      if (command === 'pin_show_menu') {
        menuCalls.push(args as Record<string, unknown>)
        return null
      }
      if (command === 'plugin:window|outer_position') return { x: 200, y: 150 }
      if (command === 'plugin:window|scale_factor') return mockScale
      if (command === 'plugin:window|set_size') {
        setSize(args)
        const size = (args as { value?: { size?: { width: number; height: number } } } | undefined)?.value?.size
        if (!size) return null
        // jsdom does not resize the viewport; mirror a real window so a second
        // glow toggle reads the size the first one just applied.
        Object.defineProperty(window, 'innerWidth', {
          configurable: true,
          value: size.width,
        })
        Object.defineProperty(window, 'innerHeight', {
          configurable: true,
          value: size.height,
        })
        return null
      }
      if (command === 'plugin:window|set_position') return setPosition(args)
      if (command === 'plugin:window|set_focus') return null
      if (command === 'plugin:window|start_dragging') return startDragging()
      return null
    },
    { shouldMockEvents: true },
  )
  host = document.createElement('div')
  app = createApp(PinWindow)
  app.mount(host)
})

afterEach(() => {
  app?.unmount()
  app = null
  window.location.hash = ''
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalWidth })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalHeight })
  clearMocks()
})

function root() {
  return host.querySelector('.pin-root') as HTMLElement
}

async function remountPin(width: number, height: number) {
  app?.unmount()
  sessionStorage.clear()
  mockImage.width = width
  mockImage.height = height
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width + 24 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height + 24 })
  setSize.mockClear()
  setPosition.mockClear()
  app = createApp(PinWindow)
  app.mount(host)
  await waitForLayout()
}

function wheel(options: WheelEventInit) {
  root().dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...options }))
}

it('changes pin opacity with Ctrl+wheel and restores it with Ctrl+0', async () => {
  await waitForLayout()
  expect(root().style.getPropertyValue('--pin-opacity')).toBe('1')

  wheel({ ctrlKey: true, deltaY: 100 })
  await nextTick()
  expect(root().style.getPropertyValue('--pin-opacity')).toBe('0.95')

  wheel({ ctrlKey: true, deltaY: -100 })
  await nextTick()
  expect(root().style.getPropertyValue('--pin-opacity')).toBe('1')

  wheel({ ctrlKey: true, deltaY: 100 })
  await nextTick()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: '0', ctrlKey: true, bubbles: true, cancelable: true }))
  await nextTick()
  expect(root().style.getPropertyValue('--pin-opacity')).toBe('1')
})

it('locks position from the keyboard and keeps the lock state visible', async () => {
  await waitForLayout()

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))
  await nextTick()

  expect(root().querySelector('.pin-action--lock.pin-action--active')).not.toBeNull()

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))
  await nextTick()
  expect(root().querySelector('.pin-action--lock.pin-action--active')).toBeNull()
})

it('hides the glow by collapsing the margin and restores it with G', async () => {
  await waitForLayout()
  const surface = () => root().querySelector('.pin-surface') as HTMLElement

  expect(surface().classList.contains('pin-surface--no-glow')).toBe(false)

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(setSize).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalledOnce())

  const hiddenSize = setSize.mock.calls[0][0].value.size
  expect(hiddenSize.width).toBe(600)
  expect(hiddenSize.height).toBe(400)
  const hiddenPosition = setPosition.mock.calls[0][0].value.position
  expect(hiddenPosition.x).toBe(212)
  expect(hiddenPosition.y).toBe(162)
  await vi.waitFor(() => expect(surface().classList.contains('pin-surface--no-glow')).toBe(true))
  expect(root().style.getPropertyValue('--pin-pad')).toBe('0px')

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(setSize).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(surface().classList.contains('pin-surface--no-glow')).toBe(false))
  const shownSize = setSize.mock.calls[1][0].value.size
  expect(shownSize.width).toBe(624)
  expect(shownSize.height).toBe(424)
})

it('keeps the hidden glow after a webview remount', async () => {
  await waitForLayout()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(setSize).toHaveBeenCalledOnce())
  await vi.waitFor(() => {
    const surface = root().querySelector('.pin-surface') as HTMLElement
    expect(surface.classList.contains('pin-surface--no-glow')).toBe(true)
  })

  // The native window keeps its collapsed size across a webview reload.
  app?.unmount()
  app = createApp(PinWindow)
  app.mount(host)
  await vi.waitFor(() => {
    const surface = root().querySelector('.pin-surface') as HTMLElement
    expect(surface.classList.contains('pin-surface--no-glow')).toBe(true)
  })
  expect(root().style.getPropertyValue('--pin-pad')).toBe('0px')
})

it('resizes and repositions the window for a wheel zoom', async () => {
  await waitForLayout()

  wheel({ deltaY: -100 })

  await vi.waitFor(() => expect(setSize).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalledOnce())
  const size = setSize.mock.calls[0][0].value.size
  expect(size.width).toBeGreaterThan(600)
})

it('folds the toolbar to more + close on medium pins and opens the native menu', async () => {
  await waitForLayout()
  expect(root().querySelector('.pin-actions--full')).not.toBeNull()

  // 120px of content (144px window minus 2×12px pad) fits only the compact pair.
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 144 })
  window.dispatchEvent(new Event('resize'))
  await nextTick()

  expect(root().querySelector('.pin-actions--compact')).not.toBeNull()
  expect(root().querySelectorAll('.pin-action')).toHaveLength(2)
  expect(root().querySelector('.pin-action--more')).not.toBeNull()
  expect(root().querySelector('.pin-action--lock')).toBeNull()

  root().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  await waitForLayout()
  expect(menuCalls).toHaveLength(1)
  expect(menuCalls[0]).toMatchObject({
    locked: false,
    glowVisible: true,
    labels: {
      copy: expect.any(String),
      save: expect.any(String),
      lock: expect.any(String),
      glow: expect.any(String),
      reset: expect.any(String),
      close: expect.any(String),
    },
  })
})

it('collapses to a single more trigger on tiny pins', async () => {
  await waitForLayout()
  // Minimum 40px image width with the 12px glow margin on both sides.
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 64 })
  window.dispatchEvent(new Event('resize'))
  await nextTick()

  expect(root().querySelector('.pin-actions--tiny')).not.toBeNull()
  expect(root().querySelectorAll('.pin-action')).toHaveLength(1)
  const more = root().querySelector('.pin-action--more') as HTMLButtonElement
  expect(more).not.toBeNull()

  more.click()
  await waitForLayout()
  expect(menuCalls).toHaveLength(1)
})

it('applies native pin menu actions in the pin window', async () => {
  await waitForLayout()

  await emit('pin-menu-action', 'lock')
  await nextTick()

  expect(root().querySelector('.pin-action--lock.pin-action--active')).not.toBeNull()
})

it('shrinks the toolbar density on short wide pins instead of clipping it', async () => {
  await waitForLayout()
  // 600×32px content: full row stays, but buttons drop from 26px to 20px.
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 56 })
  window.dispatchEvent(new Event('resize'))
  await nextTick()

  expect(root().querySelector('.pin-actions--full.pin-actions--small')).not.toBeNull()
  expect(root().querySelectorAll('.pin-action')).toHaveLength(6)

  // 600×20px content: micro density fits the 20px minimum image height.
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 44 })
  window.dispatchEvent(new Event('resize'))
  await nextTick()

  expect(root().querySelector('.pin-actions--full.pin-actions--micro')).not.toBeNull()
  expect(root().querySelectorAll('.pin-action')).toHaveLength(6)
  expect(root().querySelector('.pin-state-badge')).toBeNull()
})

it('keeps a compact micro toolbar on the minimum 40×20 pin', async () => {
  await waitForLayout()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 64 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 44 })
  window.dispatchEvent(new Event('resize'))
  await nextTick()

  expect(root().querySelector('.pin-actions--compact.pin-actions--micro')).not.toBeNull()
  expect(root().querySelectorAll('.pin-action')).toHaveLength(2)
})

it('keeps a minimal overflow margin after hiding glow on an image shorter than the toolbar', async () => {
  await remountPin(16, 16)
  expect(root().style.getPropertyValue('--pin-pad')).toBe('12px')

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true }))
  await vi.waitFor(() => expect(root().style.getPropertyValue('--pin-pad')).toBe('2px'))

  const size = setSize.mock.calls[0][0].value.size
  // 2px margin on each side is enough for the 20px micro trigger to fit in the
  // 16px image's native window: 16 + 2 * 2 = 20.
  expect(size.width).toBe(20)
  expect(size.height).toBe(20)
  expect(root().style.getPropertyValue('--pin-toolbar-right')).toBe('0px')
  expect(root().style.getPropertyValue('--pin-toolbar-top')).toBe('0px')
  expect(root().querySelector('.pin-actions--tiny.pin-actions--micro')).not.toBeNull()
})

it('clamps the toolbar inside the window for an ultra-tiny pin without growing the margin', async () => {
  await remountPin(4, 4)
  await waitForLayout()

  expect(root().style.getPropertyValue('--pin-pad')).toBe('12px')
  expect(setSize).not.toHaveBeenCalled()
  // The 20px micro trigger fits the 28px window by moving 8px from the edge.
  expect(root().style.getPropertyValue('--pin-toolbar-right')).toBe('8px')
  expect(root().style.getPropertyValue('--pin-toolbar-top')).toBe('8px')
  expect(root().querySelector('.pin-actions--micro')).not.toBeNull()
})

it('only grows the margin as far as the toolbar window minimum requires', async () => {
  await remountPin(4, 100)
  await vi.waitFor(() => expect(root().style.getPropertyValue('--pin-pad')).toBe('15px'))

  const size = setSize.mock.calls[0][0].value.size
  // 4px-wide image + 2 * 15px = 34px, exactly the regular tiny toolbar width.
  expect(size.width).toBe(34)
  expect(size.height).toBe(130)
  expect(root().style.getPropertyValue('--pin-toolbar-right')).toBe('0px')
  expect(root().style.getPropertyValue('--pin-toolbar-top')).toBe('19px')
})

it('keeps a state indicator on a full toolbar that is too narrow for the chip', async () => {
  await waitForLayout()
  // 250px content: full regular toolbar, below the 300px chip threshold.
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 274 })
  window.dispatchEvent(new Event('resize'))
  await nextTick()
  vi.useFakeTimers()
  try {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))
    await nextTick()
    expect(root().querySelector('.pin-state')).toBeNull()
    // Wait for lock feedback to clear so the persistent badge is visible.
    vi.advanceTimersByTime(1300)
    await nextTick()
    const badge = root().querySelector('.pin-state-badge')
    expect(badge).not.toBeNull()
    expect(badge?.textContent).toContain('%')
  } finally {
    vi.useRealTimers()
  }
})

it('keeps the state badge on short wide pins instead of dropping it', async () => {
  await waitForLayout()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 624 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 54 })
  window.dispatchEvent(new Event('resize'))
  await nextTick()
  vi.useFakeTimers()
  try {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))
    await nextTick()
    vi.advanceTimersByTime(1300)
    await nextTick()

    expect(root().querySelector('.pin-actions--full.pin-actions--small')).not.toBeNull()
    expect(root().querySelector('.pin-state')).toBeNull()
    const badge = root().querySelector('.pin-state-badge')
    expect(badge).not.toBeNull()
    expect(badge?.textContent).toContain('%')
  } finally {
    vi.useRealTimers()
  }
})

type PointerInit = MouseEventInit & { pointerType?: string; pointerId?: number }

/** Press at client (100, 80) with the window at screen (200, 150), unless overridden. */
function pointer(type: string, options: PointerInit = {}) {
  const buttons = options.buttons ?? (type === 'pointerup' ? 0 : 1)
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    pointerId: 7,
    pointerType: 'pen',
    clientX: 100,
    clientY: 80,
    screenX: 300,
    screenY: 230,
    ...options,
    buttons,
  })
  // jsdom reports `buttons` as 0 on synthetic pointer events.
  Object.defineProperty(event, 'buttons', { value: buttons })
  root().dispatchEvent(event)
}

function lastPosition() {
  return setPosition.mock.calls.at(-1)?.[0].value.position
}

it('moves the window itself for a pen drag instead of starting an OS drag', async () => {
  await waitForLayout()

  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })

  // The OS move loop follows the mouse button, which a pen never presses.
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalled())
  expect(startDragging).not.toHaveBeenCalled()
  // Window started at (200, 150); the pen travelled 30 right and 20 down.
  expect(lastPosition()).toMatchObject({ x: 230, y: 170 })

  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 360, screenY: 210 })
  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 260, y: 130 }))
})

it('lands a pen drag on the point where the pen lifted', async () => {
  await waitForLayout()

  pointer('pointerdown')
  pointer('pointermove', { screenX: 320, screenY: 240, clientX: 120, clientY: 90 })
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalled())
  // Reported and lifted within one frame: the move must not be dropped.
  pointer('pointermove', { screenX: 400, screenY: 300, clientX: 100, clientY: 80 })
  pointer('pointerup', { screenX: 400, screenY: 300, clientX: 100, clientY: 80 })

  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 300, y: 220 }))

  // The drag is over: a hovering pen no longer moves the pin.
  const calls = setPosition.mock.calls.length
  pointer('pointermove', { screenX: 500, screenY: 400, buttons: 0 })
  await waitForLayout()
  expect(setPosition).toHaveBeenCalledTimes(calls)
})

it('follows the pen when WebView2 reports no screen position for it', async () => {
  await waitForLayout()
  Object.defineProperty(window, 'screenX', { configurable: true, value: 200 })
  Object.defineProperty(window, 'screenY', { configurable: true, value: 150 })
  try {
    pointer('pointerdown', { screenX: 0, screenY: 0 })
    pointer('pointermove', { clientX: 140, clientY: 110, screenX: 0, screenY: 0 })

    // Screen (0, 0) would throw the pin to the corner; the window origin stands in.
    await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 240, y: 180 }))
  } finally {
    Object.defineProperty(window, 'screenX', { configurable: true, value: 0 })
    Object.defineProperty(window, 'screenY', { configurable: true, value: 0 })
  }
})

it('does not turn a pen tap into a drag', async () => {
  await waitForLayout()

  pointer('pointerdown')
  pointer('pointermove', { clientX: 102, clientY: 81, screenX: 302, screenY: 231 })
  pointer('pointerup', { clientX: 102, clientY: 81, screenX: 302, screenY: 231 })
  await waitForLayout()

  expect(setPosition).not.toHaveBeenCalled()
  expect(startDragging).not.toHaveBeenCalled()
})

it('keeps a locked pin in place under a pen', async () => {
  await waitForLayout()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))
  await nextTick()

  pointer('pointerdown')
  pointer('pointermove', { clientX: 160, clientY: 120, screenX: 360, screenY: 270 })
  await waitForLayout()

  expect(setPosition).not.toHaveBeenCalled()
  expect(startDragging).not.toHaveBeenCalled()
})

it('still hands a mouse drag to the OS', async () => {
  await waitForLayout()

  pointer('pointerdown', { pointerType: 'mouse' })
  pointer('pointermove', { pointerType: 'mouse', clientX: 130, clientY: 100, screenX: 330, screenY: 250 })

  await vi.waitFor(() => expect(startDragging).toHaveBeenCalledOnce())
  expect(setPosition).not.toHaveBeenCalled()
})

/** Long enough for a scheduled frame to run, so "nothing moved" is not a race. */
async function settleFrames() {
  await new Promise((resolve) => setTimeout(resolve, 50))
}

function click(type: 'click' | 'dblclick') {
  root().dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
}

it('does not jump when a second finger lands on the pin', async () => {
  await waitForLayout()
  const first = { pointerType: 'touch', pointerId: 11 }
  const second = { pointerType: 'touch', pointerId: 12 }

  pointer('pointerdown', { ...first, clientX: 50, clientY: 50, screenX: 250, screenY: 200 })
  pointer('pointerdown', { ...second, clientX: 300, clientY: 200, screenX: 500, screenY: 350 })
  // One pixel of travel must not be measured against the other finger's press.
  pointer('pointermove', { ...first, clientX: 51, clientY: 50, screenX: 251, screenY: 200 })
  await settleFrames()
  expect(setPosition).not.toHaveBeenCalled()

  // The finger that pressed last drags, from its own press point.
  pointer('pointermove', { ...second, clientX: 330, clientY: 220, screenX: 530, screenY: 370 })
  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 230, y: 170 }))
})

it('keeps dragging when focus flickers during a pen drag', async () => {
  await waitForLayout()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 230, y: 170 }))

  // Taking focus on the press makes the WebView report a blur and a focus again.
  await emit('tauri://blur')
  await emit('tauri://focus')
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 400, screenY: 300 })

  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 300, y: 220 }))
})

it('keeps the pen drag when a palm touches the pin', async () => {
  await waitForLayout()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 230, y: 170 }))

  const palm = { pointerType: 'touch', pointerId: 21 }
  pointer('pointerdown', { ...palm, clientX: 400, clientY: 300, screenX: 600, screenY: 450 })
  pointer('pointermove', { ...palm, clientX: 420, clientY: 320, screenX: 620, screenY: 470 })
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 400, screenY: 300 })

  // Still measured from the pen's press, not the palm's.
  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 300, y: 220 }))
})

it('lets a new press drag the pin after a drag that never saw its release', async () => {
  await waitForLayout()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 230, y: 170 }))

  // A capture hid the pin mid-drag; the pen comes back later as a new pointer.
  const now = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 5000)
  try {
    pointer('pointerdown', { pointerId: 8 })
    pointer('pointermove', { pointerId: 8, clientX: 110, clientY: 80, screenX: 310, screenY: 230 })
    await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 210, y: 150 }))
  } finally {
    now.mockRestore()
  }
  expect(startDragging).not.toHaveBeenCalled()
})

it('sends window moves one at a time so the last position wins', async () => {
  await waitForLayout()
  let release: () => void = () => {}
  setPosition.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
  )

  pointer('pointerdown')
  pointer('pointermove', { clientX: 110, clientY: 80, screenX: 310, screenY: 230 })
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalledOnce())

  // Two more samples and the lift while the first move is still on its way.
  pointer('pointermove', { screenX: 350, screenY: 230 })
  await settleFrames()
  pointer('pointermove', { screenX: 380, screenY: 240 })
  pointer('pointerup', { screenX: 380, screenY: 240 })
  await settleFrames()
  expect(setPosition).toHaveBeenCalledOnce()

  release()
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalledTimes(2))
  expect(lastPosition()).toMatchObject({ x: 280, y: 160 })
})

it('converts pen travel with the window scale factor', async () => {
  await waitForLayout()
  mockScale = 1.5

  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })

  // 30 CSS px right and 20 down are 45 and 30 physical pixels at 150%.
  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 245, y: 180 }))
})

it('measures the rest of a pen drag at the new scale after a monitor change', async () => {
  await waitForLayout()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 230, y: 170 }))

  await emit('tauri://scale-change', { scaleFactor: 2, size: { width: 1248, height: 848 } })
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 340, screenY: 250 })

  // 10 more CSS px at 200% is 20 physical px from where the pin already was.
  await vi.waitFor(() => expect(lastPosition()).toMatchObject({ x: 250, y: 170 }))
})

it('does not close the pin when two quick pen drags read as a double-click', async () => {
  await waitForLayout()
  const far = { clientX: 130, clientY: 100, screenX: 330, screenY: 250 }

  pointer('pointerdown')
  pointer('pointermove', far)
  pointer('pointerup', far)
  click('click')
  pointer('pointerdown')
  pointer('pointermove', far)
  pointer('pointerup', far)
  click('click')
  click('dblclick')
  await settleFrames()
  expect(closePin).not.toHaveBeenCalled()

  // A drag followed by one tap is not a double-tap either.
  pointer('pointerdown')
  pointer('pointerup')
  click('click')
  click('dblclick')
  await settleFrames()
  expect(closePin).not.toHaveBeenCalled()

  // Two plain taps still close the pin.
  pointer('pointerdown')
  pointer('pointerup')
  click('click')
  click('dblclick')
  await vi.waitFor(() => expect(closePin).toHaveBeenCalledOnce())
})
