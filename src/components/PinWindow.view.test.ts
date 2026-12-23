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
const fallbackImage = vi.fn()
const showPin = vi.fn()
const getPinImage = vi.fn()
const imagePath = 'C:/Temp/MarkerOn/pin-1.png'
let mockScale = 1
let mockOuterPhysical = { x: 200, y: 150 }
/** When set, the window position is only answered once this settles. */
let outerGate: Promise<void> | null = null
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
  fallbackImage.mockReset().mockResolvedValue('data:image/png;base64,AAAA')
  showPin.mockClear()
  getPinImage.mockReset()
  const internals = (window as unknown as { __TAURI_INTERNALS__: Record<string, unknown> }).__TAURI_INTERNALS__
  internals.convertFileSrc = (path: string, protocol: string) => protocol + '://localhost/' + encodeURIComponent(path)
  mockScale = 1
  mockOuterPhysical = { x: 200, y: 150 }
  outerGate = null
  menuCalls.length = 0
  mockImage.width = 600
  mockImage.height = 400
  mockIPC(
    (command, args) => {
      if (command === 'get_pin_image') {
        return (
          getPinImage() ?? {
            label: 'pin-1',
            path: imagePath,
            width: mockImage.width,
            height: mockImage.height,
            background: '#111111',
            pad: 12,
          }
        )
      }
      if (command === 'get_pin_data_url') return fallbackImage()
      if (command === 'show_pin_window') return showPin()
      if (command === 'pin_copy' || command === 'pin_save') return null
      if (command === 'pin_close') return closePin()
      if (command === 'pin_show_menu') {
        menuCalls.push(args as Record<string, unknown>)
        return null
      }
      if (command === 'plugin:window|outer_position') {
        const outer = mockOuterPhysical
        return outerGate ? outerGate.then(() => outer) : outer
      }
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
  vi.restoreAllMocks()
  vi.useRealTimers()
  clearMocks()
})

it('loads the native PNG without data URL IPC and shows only after load', async () => {
  await waitForLayout()
  const image = host.querySelector('.pin-image') as HTMLImageElement
  expect(image.getAttribute('src')).toBe('markeron://localhost/' + encodeURIComponent(imagePath))
  expect(fallbackImage).not.toHaveBeenCalled()
  expect(showPin).not.toHaveBeenCalled()
  image.dispatchEvent(new Event('load'))
  image.dispatchEvent(new Event('load'))
  await vi.waitFor(() => expect(showPin).toHaveBeenCalledOnce())
})

async function mountPinWithTimers(platform = 'MacIntel') {
  app?.unmount()
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform)
  vi.useFakeTimers()
  app = createApp(PinWindow)
  app.mount(host)
  await vi.advanceTimersByTimeAsync(0)
  getPinImage.mockClear()
  return host.querySelector('.pin-image') as HTMLImageElement
}

it.each(['Win32', 'MacIntel'])('hides the %s surface until decode and waits for paint', async (platform) => {
  const image = await mountPinWithTimers(platform)
  const surface = root()
  expect(surface.style.display).toBe('none')
  let decoded!: () => void
  image.decode = () =>
    new Promise<void>((resolve) => {
      decoded = resolve
    })
  image.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(16)
  expect(surface.style.display).toBe('none')
  expect(showPin).not.toHaveBeenCalled()
  decoded()
  await vi.advanceTimersByTimeAsync(16)
  expect(surface.style.display).not.toBe('none')
  expect(showPin).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(16)
  expect(showPin).toHaveBeenCalledOnce()
})

it.each(['Win32', 'MacIntel'])('shows a decoded %s pin when hidden frames are suspended', async (platform) => {
  const image = await mountPinWithTimers(platform)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  image.decode = async () => {}
  image.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(5)
  expect(root().style.display).not.toBe('none')
  expect(showPin).toHaveBeenCalledOnce()
})

it.each(['decode', 'frames'])('releases the capture when macOS stalls during %s', async (stall) => {
  const image = await mountPinWithTimers()
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  image.decode = () => (stall === 'decode' ? new Promise<void>(() => {}) : Promise.reject(new Error('decode')))
  image.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(100)
  expect(root().style.display).not.toBe('none')
  expect(showPin).toHaveBeenCalledOnce()
})

it('shows a timeout over the pending image and clears it when the image arrives', async () => {
  const image = await mountPinWithTimers()
  await vi.advanceTimersByTimeAsync(4100)
  expect(showPin).toHaveBeenCalledOnce()
  expect(host.querySelector('.pin-loading')?.textContent).toBeTruthy()
  expect(root().style.display).not.toBe('none')
  image.dispatchEvent(new Event('load'))
  await nextTick()
  expect(host.querySelector('.pin-loading')).toBeNull()
  expect(root().style.display).not.toBe('none')
  expect(showPin).toHaveBeenCalledOnce()
})

it('does not show a closed macOS pin when decode times out', async () => {
  const image = await mountPinWithTimers()
  image.decode = () => new Promise<void>(() => {})
  image.dispatchEvent(new Event('load'))
  app?.unmount()
  app = null
  await vi.advanceTimersByTimeAsync(4500)
  expect(showPin).not.toHaveBeenCalled()
})

it.each(['retry', 'visible'])('recovers a lost warm image once on %s', async (trigger) => {
  window.location.hash = '#pin/warm'
  await mountPinWithTimers()
  if (trigger === 'retry') window.dispatchEvent(new CustomEvent('markeron-pin-retry'))
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(1)
  window.dispatchEvent(new CustomEvent('markeron-pin-retry'))
  expect(getPinImage).toHaveBeenCalledOnce()
  const image = host.querySelector('.pin-image') as HTMLImageElement
  image.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(4100)
  expect(showPin).toHaveBeenCalledOnce()
  expect(root().style.display).not.toBe('none')
  expect(host.querySelector('.pin-loading')).toBeNull()
})

it('keeps a timed out warm retry recoverable until the image arrives', async () => {
  window.location.hash = '#pin/warm'
  await mountPinWithTimers()
  getPinImage.mockReturnValueOnce(new Promise(() => {}))
  window.dispatchEvent(new CustomEvent('markeron-pin-retry'))
  await vi.advanceTimersByTimeAsync(4100)
  expect(host.querySelector('.pin-loading')?.textContent).toBeTruthy()
  expect(root().style.display).not.toBe('none')
  await emit('pin-image', { label: 'pin-1', path: imagePath, width: 600, height: 400, pad: 12, background: '#111111' })
  await nextTick()
  host.querySelector('.pin-image')!.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(100)
  expect(host.querySelector('.pin-loading')).toBeNull()
  expect(showPin).toHaveBeenCalledOnce()
})

it('shows a pin from the fallback when the protocol is unavailable', async () => {
  await waitForLayout()
  const image = host.querySelector('.pin-image') as HTMLImageElement
  image.dispatchEvent(new Event('error'))
  await waitForLayout()
  expect(image.src).toBe('data:image/png;base64,AAAA')
  image.dispatchEvent(new Event('load'))
  await vi.waitFor(() => expect(showPin).toHaveBeenCalledOnce())
})

it.each([true, false])('accepts a late fallback without showing the window twice (early error %s)', async (early) => {
  app?.unmount()
  vi.useFakeTimers()
  app = createApp(PinWindow)
  app.mount(host)
  await vi.advanceTimersByTimeAsync(10)
  let resolve!: (url: string) => void
  fallbackImage.mockReturnValueOnce(
    new Promise<string>((done) => {
      resolve = done
    }),
  )
  const image = host.querySelector('.pin-image') as HTMLImageElement
  if (early) image.dispatchEvent(new Event('error'))
  await vi.advanceTimersByTimeAsync(4500)
  expect(showPin).toHaveBeenCalledOnce()
  if (!early) image.dispatchEvent(new Event('error'))
  expect(fallbackImage).toHaveBeenCalledOnce()
  resolve('data:image/png;base64,BBBB')
  await vi.advanceTimersByTimeAsync(10)
  expect(image.src).toBe('data:image/png;base64,BBBB')
  image.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(10)
  expect(showPin).toHaveBeenCalledOnce()
})

it('retries a failed protocol load once and releases the overlay on final failure', async () => {
  await waitForLayout()
  const image = host.querySelector('.pin-image') as HTMLImageElement
  image.dispatchEvent(new Event('error'))
  image.dispatchEvent(new Event('error'))
  await waitForLayout()
  expect(image.src).toBe('data:image/png;base64,AAAA')
  expect(fallbackImage).toHaveBeenCalledOnce()
  expect(showPin).not.toHaveBeenCalled()
  image.dispatchEvent(new Event('error'))
  await waitForLayout()
  expect(fallbackImage).toHaveBeenCalledOnce()
  expect(showPin).toHaveBeenCalledOnce()
  expect(host.querySelector('.pin-image')).toBeNull()
})

it('only accepts its own warm handoff and ignores duplicate image delivery', async () => {
  app?.unmount()
  window.location.hash = '#pin/warm'
  app = createApp(PinWindow)
  app.mount(host)
  await waitForLayout()
  const payload = { label: 'pin-1', path: imagePath, width: 600, height: 400, pad: 12, background: '#111111' }
  await emit('pin-image', { ...payload, label: 'pin-2' })
  expect(host.querySelector('.pin-image')).toBeNull()
  await emit('pin-image', payload)
  await emit('pin-image', { ...payload, path: 'wrong.png' })
  await waitForLayout()
  const image = host.querySelector('.pin-image') as HTMLImageElement
  expect(image.getAttribute('src')).toBe('markeron://localhost/' + encodeURIComponent(imagePath))
  expect(fallbackImage).not.toHaveBeenCalled()
  image.dispatchEvent(new Event('load'))
  await vi.waitFor(() => expect(showPin).toHaveBeenCalledOnce())
})

function root() {
  return host.querySelector('.pin-root') as HTMLElement
}

async function loadPin() {
  await waitForLayout()
  host.querySelector('.pin-image')!.dispatchEvent(new Event('load'))
  await vi.waitFor(() => expect(showPin).toHaveBeenCalledOnce())
}

it('keeps all controls hidden and ignores shortcuts until the image arrives', async () => {
  const image = await mountPinWithTimers('Win32')
  await vi.advanceTimersByTimeAsync(301)
  expect(root().style.display).toBe('none')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }))
  await nextTick()
  expect(root().querySelector('.pin-state')).toBeNull()
  image.dispatchEvent(new Event('load'))
  await vi.advanceTimersByTimeAsync(100)
  expect(root().style.display).not.toBe('none')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l' }))
  await nextTick()
  expect(root().querySelector('.pin-state')).not.toBeNull()
})

it.each(['Win32', 'MacIntel'])(
  'shows a narrow %s pin despite stalled positioning and ignores late replies',
  async (platform) => {
    mockImage.width = 4
    mockImage.height = 100
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 28 })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 124 })
    let release!: () => void
    outerGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const image = await mountPinWithTimers(platform)
    image.dispatchEvent(new Event('load'))
    await vi.advanceTimersByTimeAsync(200)
    expect(showPin).toHaveBeenCalledOnce()
    expect(root().style.display).not.toBe('none')
    release()
    await vi.advanceTimersByTimeAsync(10)
    expect(setSize).not.toHaveBeenCalled()
    expect(setPosition).not.toHaveBeenCalled()
    wheel({ deltaY: -100 })
    await vi.advanceTimersByTimeAsync(200)
    expect(setSize).toHaveBeenCalled()
    expect(showPin).toHaveBeenCalledOnce()
  },
)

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
  await loadPin()
}

function wheel(options: WheelEventInit) {
  root().dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, ...options }))
}

it('changes pin opacity with Ctrl+wheel and restores it with Ctrl+0', async () => {
  await loadPin()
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
  await loadPin()

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))
  await nextTick()

  expect(root().querySelector('.pin-action--lock.pin-action--active')).not.toBeNull()

  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))
  await nextTick()
  expect(root().querySelector('.pin-action--lock.pin-action--active')).toBeNull()
})

it('hides the glow by collapsing the margin and restores it with G', async () => {
  await loadPin()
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
  await loadPin()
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
  await loadPin()

  wheel({ deltaY: -100 })

  await vi.waitFor(() => expect(setSize).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalledOnce())
  const size = setSize.mock.calls[0][0].value.size
  expect(size.width).toBeGreaterThan(600)
})

it('folds the toolbar to more + close on medium pins and opens the native menu', async () => {
  await loadPin()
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
  await loadPin()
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
  await loadPin()

  await emit('pin-menu-action', 'lock')
  await nextTick()

  expect(root().querySelector('.pin-action--lock.pin-action--active')).not.toBeNull()
})

it('shrinks the toolbar density on short wide pins instead of clipping it', async () => {
  await loadPin()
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
  await loadPin()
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
  await loadPin()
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
  await loadPin()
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

function lastPositionPhysical() {
  return setPosition.mock.calls.at(-1)?.[0].value.position
}

it('moves the window itself for a pen drag instead of starting an OS drag', async () => {
  await loadPin()

  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })

  // The OS move loop follows the mouse button, which a pen never presses.
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalled())
  expect(startDragging).not.toHaveBeenCalled()
  // Window started at (200, 150); the pen travelled 30 right and 20 down.
  expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 })

  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 360, screenY: 210 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 260, y: 130 }))
})

it('lands a pen drag on the point where the pen lifted', async () => {
  await loadPin()

  pointer('pointerdown')
  pointer('pointermove', { screenX: 320, screenY: 240, clientX: 120, clientY: 90 })
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalled())
  // Reported and lifted within one frame: the move must not be dropped.
  pointer('pointermove', { screenX: 400, screenY: 300, clientX: 100, clientY: 80 })
  pointer('pointerup', { screenX: 400, screenY: 300, clientX: 100, clientY: 80 })

  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 300, y: 220 }))

  // The drag is over: a hovering pen no longer moves the pin.
  const calls = setPosition.mock.calls.length
  pointer('pointermove', { screenX: 500, screenY: 400, buttons: 0 })
  await waitForLayout()
  expect(setPosition).toHaveBeenCalledTimes(calls)
})

it('follows the pen when WebView2 reports no screen position for it', async () => {
  await loadPin()
  Object.defineProperty(window, 'screenX', { configurable: true, value: 200 })
  Object.defineProperty(window, 'screenY', { configurable: true, value: 150 })
  try {
    pointer('pointerdown', { screenX: 0, screenY: 0 })
    pointer('pointermove', { clientX: 140, clientY: 110, screenX: 0, screenY: 0 })

    // Screen (0, 0) would throw the pin to the corner; the window origin stands in.
    await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 240, y: 180 }))
  } finally {
    Object.defineProperty(window, 'screenX', { configurable: true, value: 0 })
    Object.defineProperty(window, 'screenY', { configurable: true, value: 0 })
  }
})

it('does not turn a pen tap into a drag', async () => {
  await loadPin()

  pointer('pointerdown')
  pointer('pointermove', { clientX: 102, clientY: 81, screenX: 302, screenY: 231 })
  pointer('pointerup', { clientX: 102, clientY: 81, screenX: 302, screenY: 231 })
  await waitForLayout()

  expect(setPosition).not.toHaveBeenCalled()
  expect(startDragging).not.toHaveBeenCalled()
})

it('keeps a locked pin in place under a pen', async () => {
  await loadPin()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'l', bubbles: true, cancelable: true }))
  await nextTick()

  pointer('pointerdown')
  pointer('pointermove', { clientX: 160, clientY: 120, screenX: 360, screenY: 270 })
  await waitForLayout()

  expect(setPosition).not.toHaveBeenCalled()
  expect(startDragging).not.toHaveBeenCalled()
})

it('still hands a mouse drag to the OS', async () => {
  await loadPin()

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
  await loadPin()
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
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))
})

it('keeps dragging when focus flickers during a pen drag', async () => {
  await loadPin()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))

  // Taking focus on the press makes the WebView report a blur and a focus again.
  await emit('tauri://blur')
  await emit('tauri://focus')
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 400, screenY: 300 })

  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 300, y: 220 }))
})

it('hands the pin to a new press from another pointer', async () => {
  await loadPin()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))
  mockOuterPhysical = { x: 230, y: 170 }

  const finger = { pointerType: 'touch', pointerId: 21 }
  pointer('pointerdown', { ...finger, clientX: 400, clientY: 300, screenX: 630, screenY: 470 })
  const calls = setPosition.mock.calls.length

  // The pen no longer moves the pin, even if its release never arrived.
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 500, screenY: 400 })
  await settleFrames()
  expect(setPosition).toHaveBeenCalledTimes(calls)

  // The finger drags it from where it is, measured from its own press.
  pointer('pointermove', { ...finger, clientX: 430, clientY: 320, screenX: 660, screenY: 490 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 260, y: 190 }))
  expect(startDragging).not.toHaveBeenCalled()
})

it('drops a position the pen reported just before another press', async () => {
  await loadPin()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))
  const calls = setPosition.mock.calls.length

  // Reported and interrupted within one frame: the interruption wins.
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 500, screenY: 400 })
  pointer('pointerdown', { pointerType: 'mouse', pointerId: 1 })
  await settleFrames()
  expect(setPosition).toHaveBeenCalledTimes(calls)
})

it('ends a pen drag when a toolbar button is pressed', async () => {
  await loadPin()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))
  const calls = setPosition.mock.calls.length

  // The toolbar keeps its presses from the pin, but they still end a drag.
  const button = host.querySelector('.pin-action') as HTMLElement
  button.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse' }),
  )
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 500, screenY: 400 })
  await settleFrames()
  expect(setPosition).toHaveBeenCalledTimes(calls)
})

it('ends a pen drag when the wheel zooms the pin', async () => {
  await loadPin()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))

  // No release is needed first: this is also how a drag that lost its release is freed.
  wheel({ deltaY: -100 })
  await vi.waitFor(() => expect(setSize).toHaveBeenCalledOnce())
  await vi.waitFor(() => expect(setPosition).toHaveBeenCalledTimes(2))

  // The zoom placed the pin; the old drag must not move it again.
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 500, screenY: 400 })
  await settleFrames()
  expect(setPosition).toHaveBeenCalledTimes(2)
})

it('ends a pen drag when a key acts on the pin, but not for a bare modifier', async () => {
  await loadPin()
  const key = (name: string) =>
    window.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))

  // Pen tablets map side buttons to modifiers; holding one keeps the drag.
  key('Control')
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 340, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 240, y: 170 }))

  key('+')
  await vi.waitFor(() => expect(setSize).toHaveBeenCalledOnce())
  await settleFrames()
  const calls = setPosition.mock.calls.length
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 500, screenY: 400 })
  await settleFrames()
  expect(setPosition).toHaveBeenCalledTimes(calls)
})

it('lets a new press drag the pin after a drag that never saw its release', async () => {
  await loadPin()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))

  // A capture hid the pin mid-drag; the pen comes back as a new pointer.
  pointer('pointerdown', { pointerId: 8 })
  pointer('pointermove', { pointerId: 8, clientX: 110, clientY: 80, screenX: 310, screenY: 230 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 210, y: 150 }))
  expect(startDragging).not.toHaveBeenCalled()
})

it('sends window moves one at a time so the last position wins', async () => {
  await loadPin()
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
  expect(lastPositionPhysical()).toMatchObject({ x: 280, y: 160 })
})

it('converts pen travel with the window scale factor', async () => {
  await loadPin()
  mockScale = 1.5

  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })

  // 30 logical px right and 20 down are 45 and 30 physical px at 150%.
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 245, y: 180 }))
})

it('grabs the pin again under the pen after a monitor scale change', async () => {
  await loadPin()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))

  // The pin crossed onto a 200% monitor: it came to rest somewhere else, and the
  // pen's screen position is now measured on that monitor's terms.
  let answer: () => void = () => {}
  mockOuterPhysical = { x: 2000, y: 100 }
  mockScale = 2
  outerGate = new Promise<void>((resolve) => {
    answer = resolve
  })
  await emit('tauri://scale-change', { scaleFactor: 2, size: { width: 1248, height: 848 } })
  const calls = setPosition.mock.calls.length

  // Travel measured across the change would throw the pin hundreds of pixels.
  const after = { clientX: 160, clientY: 90, screenX: 1180, screenY: 140 }
  pointer('pointermove', after)
  await settleFrames()
  expect(setPosition).toHaveBeenCalledTimes(calls)

  answer()
  await settleFrames()
  // The pen is 60 right of and 10 below the point it grabbed (100, 80); at 200%
  // the window moves 120 and 20 from where it rests to put that point back.
  pointer('pointermove', after)
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 2120, y: 120 }))

  // From there on the pen is followed at the new scale.
  pointer('pointermove', { clientX: 100, clientY: 80, screenX: 1190, screenY: 140 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 2140, y: 120 }))
})

it('leaves the pin in place when the pen hovers back after a lost release', async () => {
  await loadPin()
  pointer('pointerdown')
  pointer('pointermove', { clientX: 130, clientY: 100, screenX: 330, screenY: 250 })
  await vi.waitFor(() => expect(lastPositionPhysical()).toMatchObject({ x: 230, y: 170 }))
  await settleFrames()
  const calls = setPosition.mock.calls.length

  // The last point was sent long ago; ending the drag must not send it again.
  pointer('pointermove', { buttons: 0, clientX: 300, clientY: 200, screenX: 500, screenY: 350 })
  await settleFrames()
  expect(setPosition).toHaveBeenCalledTimes(calls)
})

it('does not close the pin when two quick pen drags read as a double-click', async () => {
  await loadPin()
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
