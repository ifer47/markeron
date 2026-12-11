/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import ToolToolbar from './ToolToolbar.vue'
import { COLOR_PALETTE } from '../constants/colors'
import { createDefaultTextOutline } from '../constants/textOutline'

const [RED, ORANGE, YELLOW, GREEN, BLUE, PURPLE, WHITE, BLACK] = COLOR_PALETTE

let app: App | null = null
let host: HTMLDivElement
let reorders: string[][]
let selected: string[]
let captures: HTMLElement[]
const originalSetPointerCapture = HTMLElement.prototype.setPointerCapture
const originalReleasePointerCapture = HTMLElement.prototype.releasePointerCapture

function pointer(type: string, init: PointerEventInit = {}): PointerEvent {
  const buttons = init.buttons ?? (type === 'pointerup' ? 0 : 1)
  const event = new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: 10,
    clientY: 10,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    ...init,
    buttons,
  })
  // jsdom reports `buttons` as 0 on synthetic pointer events.
  Object.defineProperty(event, 'buttons', { value: buttons })
  return event
}

async function mount(): Promise<HTMLElement[]> {
  app = createApp({
    render: () =>
      h(ToolToolbar, {
        pinned: false,
        standaloneWindow: true,
        currentTool: 'pen',
        currentColor: RED,
        lineWidth: 3,
        textOutline: createDefaultTextOutline(),
        whiteboardMode: false,
        canUndo: true,
        canRedo: true,
        canClear: true,
        colors: COLOR_PALETTE,
        anchorX: 100,
        anchorY: 100,
        pointerX: 100,
        pointerY: 100,
        onReorderColors: (order: string[]) => reorders.push(order),
        onSelectColor: (color: string) => selected.push(color),
      }),
  })
  app.mount(host)
  await nextTick()
  return [...host.querySelectorAll<HTMLElement>('[data-color-slot]')]
}

/** Slot i is a 20px swatch starting at x = i * 30, so its center is i * 30 + 10. */
function layout(swatches: HTMLElement[]) {
  swatches.forEach((el, index) => {
    const left = index * 30
    el.getBoundingClientRect = () =>
      ({ left, top: 0, width: 20, height: 20, right: left + 20, bottom: 20, x: left, y: 0 }) as DOMRect
  })
}

function renderedOrder(): (string | null)[] {
  return [...host.querySelectorAll('[data-color-slot]')].map((el) => el.getAttribute('data-color-slot'))
}

beforeEach(() => {
  clearMocks()
  mockIPC(() => null)
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    media: '',
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }))
  // jsdom has no pointer capture; record calls so tests can check when it starts.
  captures = []
  HTMLElement.prototype.setPointerCapture = function (this: HTMLElement) {
    captures.push(this)
  }
  HTMLElement.prototype.releasePointerCapture = () => {}
  reorders = []
  selected = []
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
  HTMLElement.prototype.setPointerCapture = originalSetPointerCapture
  HTMLElement.prototype.releasePointerCapture = originalReleasePointerCapture
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('ToolToolbar color order', () => {
  it('previews and emits a reordered palette when a swatch is dragged', async () => {
    const swatches = await mount()
    layout(swatches)

    swatches[0].dispatchEvent(pointer('pointerdown', { clientX: 10, clientY: 10 }))
    expect(captures).toEqual([])
    window.dispatchEvent(pointer('pointermove', { clientX: 105, clientY: 12 }))
    await nextTick()
    // Capture goes on the row once the press becomes a drag, so reordering nodes keeps it.
    expect(captures).toEqual([host.querySelector('[data-color-row]')])
    expect(renderedOrder()).toEqual([ORANGE, YELLOW, GREEN, RED, BLUE, PURPLE, WHITE, BLACK])

    const ghost = host.querySelector<HTMLElement>('.color-swatch-ghost')
    expect(ghost).not.toBeNull()
    expect(ghost?.style.left).toBe('105px')
    expect(ghost?.style.top).toBe('12px')
    expect(ghost?.style.width).toBe('22px')
    expect(ghost?.style.backgroundColor).toBe('rgb(255, 59, 48)')
    expect(swatches[0].classList.contains('color-swatch--origin')).toBe(true)
    expect(swatches[0].classList.contains('color-swatch--dragging')).toBe(false)

    window.dispatchEvent(pointer('pointerup', { clientX: 105, clientY: 12 }))
    expect(reorders).toEqual([[ORANGE, YELLOW, GREEN, RED, BLUE, PURPLE, WHITE, BLACK]])

    // The click that follows pointerup must not also select a color.
    swatches[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(selected).toEqual([])

    await nextTick()
    expect(host.querySelector('.color-swatch-ghost')).toBeNull()
    expect(host.querySelector('.color-swatch--origin')).toBeNull()
  })

  it('selects a swatch on a press that does not move', async () => {
    const swatches = await mount()
    layout(swatches)

    swatches[2].dispatchEvent(pointer('pointerdown', { clientX: 70, clientY: 10 }))
    window.dispatchEvent(pointer('pointermove', { clientX: 72, clientY: 11 }))
    window.dispatchEvent(pointer('pointerup', { clientX: 72, clientY: 11 }))
    // Chromium sends the click to a capture target, so a press below the drag
    // threshold must not capture or the swatch button would never be clicked.
    expect(captures).toEqual([])
    swatches[2].dispatchEvent(new MouseEvent('click', { bubbles: true }))

    expect(selected).toEqual([YELLOW])
    expect(reorders).toEqual([])
    expect(renderedOrder()).toEqual(COLOR_PALETTE)
  })
})
