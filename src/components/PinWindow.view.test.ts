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
      if (command === 'pin_show_menu') {
        menuCalls.push(args as Record<string, unknown>)
        return null
      }
      if (command === 'plugin:window|outer_position') return { x: 200, y: 150 }
      if (command === 'plugin:window|scale_factor') return 1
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
