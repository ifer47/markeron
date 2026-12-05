/** @vitest-environment jsdom */
import { createApp, nextTick, type App } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import PinWindow from './PinWindow.vue'

let app: App | null = null
let host: HTMLDivElement
const setSize = vi.fn()
const setPosition = vi.fn()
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
  mockIPC(
    (command, args) => {
      if (command === 'get_pin_image') {
        return {
          label: 'pin-1',
          path: '',
          width: 600,
          height: 400,
          background: '#111111',
          pad: 12,
        }
      }
      if (command === 'get_pin_data_url') return 'data:image/png;base64,AAAA'
      if (command === 'show_pin_window') return null
      if (command === 'pin_copy' || command === 'pin_save') return null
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
