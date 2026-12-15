/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, type App } from 'vue'
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks'
import ToolToolbar from './ToolToolbar.vue'
import { COLOR_PALETTE } from '../constants/colors'
import { createDefaultTextOutline } from '../constants/textOutline'
import type { Tool } from '../composables/drawingTypes'

const [RED, ORANGE, YELLOW, GREEN, BLUE, PURPLE, WHITE, BLACK] = COLOR_PALETTE

let app: App | null = null
let host: HTMLDivElement
let reorders: string[][]
let replaced: Array<{ index: number; color: string; recordRecent: boolean }>
let recordedRecent: string[]
let selected: string[]
let selectedFill: Array<string | null>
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

async function mount(
  options: {
    colors?: string[]
    recentColors?: string[]
    currentTool?: Tool
    shapeFillColor?: string | null
    hasFillableSelection?: boolean
  } = {},
): Promise<HTMLElement[]> {
  app = createApp({
    render: () =>
      h(ToolToolbar, {
        pinned: false,
        standaloneWindow: true,
        currentTool: options.currentTool ?? 'pen',
        currentColor: RED,
        shapeFillColor: options.shapeFillColor ?? null,
        hasFillableSelection: options.hasFillableSelection ?? false,
        lineWidth: 3,
        textOutline: createDefaultTextOutline(),
        whiteboardMode: false,
        canUndo: true,
        canRedo: true,
        canClear: true,
        colors: options.colors ?? COLOR_PALETTE,
        recentColors: options.recentColors ?? [],
        anchorX: 100,
        anchorY: 100,
        pointerX: 100,
        pointerY: 100,
        onReorderColors: (order: string[]) => reorders.push(order),
        onReplaceColor: (payload: { index: number; color: string; recordRecent: boolean }) => replaced.push(payload),
        onRecordRecentColor: (color: string) => recordedRecent.push(color),
        onSelectColor: (color: string) => selected.push(color),
        onSelectFillColor: (color: string | null) => selectedFill.push(color),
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
  replaced = []
  recordedRecent = []
  selected = []
  selectedFill = []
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

  it('opens inline color picker on right-click and replaces the targeted swatch', async () => {
    const swatches = await mount({ recentColors: ['#112233'] })

    swatches[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await nextTick()

    expect(host.querySelector('[data-color-picker-panel]')).not.toBeNull()
    expect(swatches[1].classList.contains('color-swatch--editing')).toBe(true)

    const hexInput = host.querySelector<HTMLInputElement>('[data-color-input="hex"]')!
    hexInput.value = '#224466'
    hexInput.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    host.querySelector<HTMLButtonElement>('[data-color-picker-confirm]')!.click()
    await nextTick()

    expect(replaced).toEqual([{ index: 1, color: '#224466', recordRecent: true }])
    expect(selected).toEqual(['#224466'])
    expect(host.querySelector('[data-color-picker-panel]')).toBeNull()
  })

  it('restores a customized swatch from the header restore button without recording recent history', async () => {
    const customPalette = ['#123456', ...COLOR_PALETTE.slice(1)]
    const swatches = await mount({ colors: customPalette })

    expect(swatches[0].getAttribute('title')).toContain('#123456')
    expect(swatches[0].getAttribute('title')).not.toContain('colors.#123456')

    swatches[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await nextTick()

    const restoreBtn = host.querySelector<HTMLButtonElement>('[data-color-picker-restore]')!
    restoreBtn.click()
    await nextTick()

    expect(replaced).toEqual([{ index: 0, color: RED, recordRecent: false }])
    expect(selected).toEqual([RED])
  })

  it('uses the + button for temporary custom color selection without replacing palette swatches', async () => {
    await mount()

    host.querySelector<HTMLButtonElement>('[data-custom-color-trigger]')!.click()
    await nextTick()

    const hexInput = host.querySelector<HTMLInputElement>('[data-color-input="hex"]')!
    hexInput.value = '#336699'
    hexInput.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    host.querySelector<HTMLButtonElement>('[data-color-picker-confirm]')!.click()
    await nextTick()

    expect(replaced).toEqual([])
    expect(selected).toEqual(['#336699'])
    expect(recordedRecent).toEqual(['#336699'])
  })

  it('closes the inline color picker when a swatch drag starts', async () => {
    const swatches = await mount()
    layout(swatches)

    swatches[1].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    await nextTick()
    expect(host.querySelector('[data-color-picker-panel]')).not.toBeNull()

    swatches[0].dispatchEvent(pointer('pointerdown', { clientX: 10, clientY: 10 }))
    window.dispatchEvent(pointer('pointermove', { clientX: 70, clientY: 12 }))
    await nextTick()
    expect(host.querySelector('[data-color-picker-panel]')).toBeNull()

    window.dispatchEvent(pointer('pointerup', { clientX: 70, clientY: 12 }))
  })
})

function unmountApp() {
  app?.unmount()
  app = null
}

describe('ToolToolbar stroke/fill ring switcher', () => {
  it('hides the switcher for non-fillable tools and shows it for rect, ellipse, and fillable selection', async () => {
    await mount({ currentTool: 'pen' })
    expect(host.querySelector('[data-color-target-switcher]')).toBeNull()
    unmountApp()

    await mount({ currentTool: 'rect' })
    expect(host.querySelector('[data-color-target-switcher]')).not.toBeNull()
    unmountApp()

    await mount({ currentTool: 'select', hasFillableSelection: true })
    expect(host.querySelector('[data-color-target-switcher]')).not.toBeNull()
  })

  it('routes swatch clicks to stroke or fill based on active ring target and resets fill on right-click', async () => {
    const swatches = await mount({ currentTool: 'rect', shapeFillColor: BLUE })

    // Default target is stroke.
    swatches[3].click()
    expect(selected).toEqual([GREEN])
    expect(selectedFill).toEqual([])

    // Switch to fill target.
    const fillChip = host.querySelector<HTMLButtonElement>('[data-color-target="fill"]')!
    fillChip.click()
    await nextTick()
    expect(fillChip.getAttribute('aria-pressed')).toBe('true')

    swatches[2].click()
    expect(selected).toEqual([GREEN])
    expect(selectedFill).toEqual([YELLOW])

    // Right-clicking the fill chip resets fill to match stroke.
    fillChip.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(selectedFill).toEqual([YELLOW, null])
  })

  it('still emits fill reset on right-click for a fillable selection even when session shapeFillColor is null', async () => {
    await mount({ currentTool: 'select', hasFillableSelection: true, shapeFillColor: null })

    const fillChip = host.querySelector<HTMLButtonElement>('[data-color-target="fill"]')!
    fillChip.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(selectedFill).toEqual([null])
  })

  it('resets target back to stroke when switching away from fillable tools', async () => {
    const toolRef = ref<Tool>('rect')
    app = createApp({
      render: () =>
        h(ToolToolbar, {
          pinned: false,
          standaloneWindow: true,
          currentTool: toolRef.value,
          currentColor: RED,
          shapeFillColor: BLUE,
          lineWidth: 3,
          textOutline: createDefaultTextOutline(),
          whiteboardMode: false,
          canUndo: true,
          canRedo: true,
          canClear: true,
          colors: COLOR_PALETTE,
          recentColors: [],
          anchorX: 100,
          anchorY: 100,
          pointerX: 100,
          pointerY: 100,
          onSelectColor: (color: string) => selected.push(color),
          onSelectFillColor: (color: string | null) => selectedFill.push(color),
        }),
    })
    app.mount(host)
    await nextTick()

    host.querySelector<HTMLButtonElement>('[data-color-target="fill"]')!.click()
    await nextTick()

    toolRef.value = 'pen'
    await nextTick()
    expect(host.querySelector('[data-color-target-switcher]')).toBeNull()

    toolRef.value = 'ellipse'
    await nextTick()
    expect(host.querySelector<HTMLButtonElement>('[data-color-target="stroke"]')!.getAttribute('aria-pressed')).toBe(
      'true',
    )
  })

  it('triggers eyedropper with the active stroke or fill target', async () => {
    const onStartEyedropper = vi.fn()
    app = createApp(ToolToolbar, {
      pinned: true,
      currentTool: 'rect',
      currentColor: '#FF3B30',
      shapeFillColor: null,
      lineWidth: 3.25,
      textOutline: { enabled: true, colorMode: 'auto', color: '#FFFFFF', width: 2 },
      whiteboardMode: false,
      canUndo: false,
      canRedo: false,
      canClear: false,
      anchorX: 100,
      anchorY: 100,
      pointerX: 100,
      pointerY: 100,
      onStartEyedropper,
    })
    app.mount(host)
    await nextTick()

    host.querySelector<HTMLButtonElement>('[data-eyedropper-trigger]')!.click()
    await nextTick()
    expect(onStartEyedropper).toHaveBeenCalledWith('stroke')

    // Switching to the fill ring routes the eyedropper to fill color.
    host.querySelector<HTMLButtonElement>('[data-color-target="fill"]')!.click()
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-eyedropper-trigger]')!.click()
    await nextTick()
    expect(onStartEyedropper).toHaveBeenLastCalledWith('fill')
  })

  it('syncs active target from colorTarget prop and emits selectColorTarget on chip clicks', async () => {
    const colorTargetRef = ref<'stroke' | 'fill'>('stroke')
    const emittedTargets: Array<'stroke' | 'fill'> = []
    app = createApp({
      render: () =>
        h(ToolToolbar, {
          pinned: false,
          standaloneWindow: true,
          currentTool: 'rect',
          currentColor: RED,
          shapeFillColor: BLUE,
          colorTarget: colorTargetRef.value,
          lineWidth: 3,
          textOutline: createDefaultTextOutline(),
          whiteboardMode: false,
          canUndo: true,
          canRedo: true,
          canClear: true,
          colors: COLOR_PALETTE,
          recentColors: [],
          anchorX: 100,
          anchorY: 100,
          pointerX: 100,
          pointerY: 100,
          onSelectColorTarget: (target: 'stroke' | 'fill') => emittedTargets.push(target),
        }),
    })
    app.mount(host)
    await nextTick()

    const strokeChip = host.querySelector<HTMLButtonElement>('[data-color-target="stroke"]')!
    const fillChip = host.querySelector<HTMLButtonElement>('[data-color-target="fill"]')!
    expect(strokeChip.getAttribute('aria-pressed')).toBe('true')

    colorTargetRef.value = 'fill'
    await nextTick()
    expect(fillChip.getAttribute('aria-pressed')).toBe('true')

    strokeChip.click()
    await nextTick()
    expect(emittedTargets).toEqual(['stroke'])
  })
})
