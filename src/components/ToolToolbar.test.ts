/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, type App } from 'vue'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import ToolToolbar from './ToolToolbar.vue'
import ToolbarWindow from './ToolbarWindow.vue'
import { useI18n } from '../i18n'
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
    selectionHasFillColor?: boolean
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
        selectionHasFillColor: options.selectionHasFillColor ?? false,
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
  it('keeps the same selected swatch and check mark in both layouts', async () => {
    const [red] = await mount()
    const toggle = host.querySelector<HTMLButtonElement>('[aria-expanded]')!
    for (const expanded of [false, true, false]) {
      if (toggle.getAttribute('aria-expanded') !== String(expanded)) toggle.click()
      await nextTick()
      expect(host.querySelectorAll('[data-color-slot][aria-pressed="true"]')).toHaveLength(1)
      expect(host.querySelector('[data-color-slot][aria-pressed="true"]')).toBe(red)
      expect(red.textContent).toContain('✓')
    }
  })

  it('cancels a reorder before closing the popup and leaves keyboard activation usable', async () => {
    mockWindows('toolbar')
    const close = vi.fn()
    mockIPC(
      (command, payload) => {
        if (command === 'get_config') return { general: { toolbarVisibility: 'space' }, shortcuts: {} }
        if (command === 'set_toolbar_popup') close(payload)
        return null
      },
      { shouldMockEvents: true },
    )
    app = createApp(ToolbarWindow)
    app.mount(host)
    await nextTick()
    const slots = Array.from(host.querySelectorAll<HTMLElement>('[data-color-slot]'))
    layout(slots)
    const press = (key: string, repeat = false) =>
      slots[0].dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true, cancelable: true }))
    expect(press('Tab')).toBe(true)
    expect(press('Enter')).toBe(true)
    slots[0].dispatchEvent(pointer('pointerdown'))
    window.dispatchEvent(pointer('pointermove', { clientX: 105 }))
    await nextTick()
    expect(renderedOrder()).not.toEqual(COLOR_PALETTE)
    expect(press('Escape')).toBe(false)
    window.dispatchEvent(pointer('pointerup', { clientX: 105 }))
    press('Escape', true)
    await nextTick()
    expect(renderedOrder()).toEqual(COLOR_PALETTE)
    expect(host.querySelector('.color-swatch-ghost')).toBeNull()
    expect(close).not.toHaveBeenCalled()
    press('Escape')
    await vi.waitFor(() => expect(close).toHaveBeenCalledWith(expect.objectContaining({ visible: false })))
  })

  it('ignores the release click after blur but accepts the next keyboard or pointer choice', async () => {
    const slots = await mount()
    layout(slots)
    slots[0].dispatchEvent(pointer('pointerdown'))
    window.dispatchEvent(pointer('pointermove', { clientX: 105 }))
    await nextTick()
    window.dispatchEvent(new Event('blur'))
    await nextTick()
    expect(renderedOrder()).toEqual(COLOR_PALETTE)
    expect(reorders).toEqual([])
    slots[0].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(selected).toEqual([])
    slots[1].click()
    slots[2].dispatchEvent(pointer('pointerdown', { clientX: 70 }))
    window.dispatchEvent(pointer('pointerup', { clientX: 70 }))
    slots[2].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    expect(selected).toEqual([ORANGE, YELLOW])
  })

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
    swatches[0].dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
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

  it('uses a double-click for temporary custom color selection without replacing palette swatches', async () => {
    await mount()

    await doubleClickTarget()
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

function clickTarget(detail = 1) {
  host
    .querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
    .dispatchEvent(new MouseEvent('click', { detail }))
}

async function doubleClickTarget() {
  const button = host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
  clickTarget()
  await nextTick()
  clickTarget(2)
  await nextTick()
  button.dispatchEvent(new MouseEvent('dblclick', { detail: 2 }))
}

describe('ToolToolbar stroke/fill switcher', () => {
  it('commits a standalone pointer click once', async () => {
    await mount()
    vi.useFakeTimers()
    try {
      clickTarget()
      await vi.advanceTimersByTimeAsync(149)
      expect(host.querySelector('[data-color-target="stroke"]')).not.toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      expect(host.querySelector('[data-color-target="fill"]')).not.toBeNull()
      expect(host.querySelector('[data-color-picker-panel]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['stroke', 'fill'])('keeps the %s icon unchanged throughout a double-click', async (target) => {
    await mount({ shapeFillColor: BLUE })
    const button = host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
    if (target === 'fill') button.click()
    await nextTick()
    const icon = button.querySelector('svg')!.innerHTML
    vi.useFakeTimers()
    try {
      clickTarget()
      await vi.advanceTimersByTimeAsync(149)
      expect(button.querySelector('svg')!.innerHTML).toBe(icon)
      clickTarget(2)
      await nextTick()
      expect(button.querySelector('svg')!.innerHTML).toBe(icon)
      button.dispatchEvent(new MouseEvent('dblclick', { detail: 2 }))
      await vi.advanceTimersByTimeAsync(600)
      expect(button.dataset.colorTarget).toBe(target)
      expect(host.querySelector('[data-color-picker-panel]')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens the original target when the OS recognizes a slower double-click', async () => {
    await mount()
    vi.useFakeTimers()
    try {
      clickTarget()
      await vi.advanceTimersByTimeAsync(300)
      clickTarget(2)
      const button = host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
      button.dispatchEvent(new MouseEvent('dblclick', { detail: 2 }))
      await vi.advanceTimersByTimeAsync(300)
      expect(button.dataset.colorTarget).toBe('stroke')
      expect(host.querySelector('[data-color-picker-panel]')).not.toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('routes an immediate swatch click to the new target without waiting for a timer', async () => {
    const swatches = await mount()
    clickTarget()
    swatches[3].click()
    expect(selectedFill).toEqual([GREEN])
    expect(selected).toEqual([])
    await nextTick()
    expect(host.querySelector('[data-color-picker-panel]')).toBeNull()
  })

  it('keeps temporary colors available with one click on line tools', async () => {
    await mount({ currentTool: 'line' })
    host.querySelector<HTMLButtonElement>('[data-custom-color-trigger]')!.click()
    await nextTick()
    expect(host.querySelector('[data-color-picker-panel]')).not.toBeNull()
  })

  it('shows the active color even when the fill is outside the palette', async () => {
    await mount({ shapeFillColor: '#336699' })
    const toggle = host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
    const indicator = () => toggle.querySelector<HTMLElement>('.color-target-indicator')!.style.backgroundColor
    const stroke = indicator()
    expect(stroke).toBeTruthy()
    toggle.click()
    await nextTick()
    expect(indicator()).toBe('rgb(51, 102, 153)')
    toggle.click()
    await nextTick()
    expect(indicator()).toBe(stroke)
  })

  it('discards the open stroke picker when switching to fill and reopens with the fill color', async () => {
    await mount({ shapeFillColor: BLUE })
    await doubleClickTarget()
    await nextTick()
    expect(host.querySelector('[data-color-picker-panel]')).not.toBeNull()
    host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!.click()
    await nextTick()
    expect(host.querySelector('[data-color-picker-panel]')).toBeNull()
    expect(selectedFill).toEqual([])
    expect(selected).toEqual([])
    await doubleClickTarget()
    await nextTick()
    host.querySelector<HTMLButtonElement>('[data-color-picker-confirm]')!.click()
    expect(selectedFill).toEqual([BLUE])
  })

  it('keeps one toggle in both layouts and switches back to stroke from the expanded panel', async () => {
    await mount({ currentTool: 'pen' })
    const { t } = useI18n()
    const switcher = () => host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
    expect(host.querySelectorAll('[data-color-target-switcher]')).toHaveLength(1)
    clickTarget()
    await nextTick()
    const more = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === t('toolbar.more'))!
    more.click()
    await nextTick()
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelectorAll('[data-color-target-switcher]')).toHaveLength(1)
    expect(switcher().dataset.colorTarget).toBe('fill')
    switcher().click()
    await nextTick()
    expect(switcher().title).toBe(t('panel.strokeColorTargetHint'))
  })

  it('hides the switcher for line and shows it for pen, rect, ellipse, and fillable selection', async () => {
    await mount({ currentTool: 'pen' })
    expect(host.querySelector('[data-color-target-switcher]')).not.toBeNull()
    unmountApp()

    await mount({ currentTool: 'line' })
    expect(host.querySelector('[data-color-target-switcher]')).toBeNull()
    unmountApp()

    await mount({ currentTool: 'rect' })
    expect(host.querySelector('[data-color-target-switcher]')).not.toBeNull()
    unmountApp()

    await mount({ currentTool: 'select', hasFillableSelection: true })
    expect(host.querySelector('[data-color-target-switcher]')).not.toBeNull()
  })

  it('routes swatch clicks to stroke or fill based on active target and resets fill on right-click', async () => {
    const swatches = await mount({ currentTool: 'rect', shapeFillColor: BLUE })

    // Default target is stroke.
    swatches[3].click()
    expect(selected).toEqual([GREEN])
    expect(selectedFill).toEqual([])

    // Switch to fill target.
    const toggle = host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
    toggle.click()
    await nextTick()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')

    swatches[2].click()
    expect(selected).toEqual([GREEN])
    expect(selectedFill).toEqual([YELLOW])

    // Right-clicking the switcher resets fill to match stroke.
    toggle.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(selectedFill).toEqual([YELLOW, null])
    await nextTick()
    expect(host.querySelector('[role="status"]')?.textContent).toBe(useI18n().t('tools.shapeFillColorReset'))
  })

  it('acknowledges repeated resets without changing an already linked fill', async () => {
    await mount({ shapeFillColor: null })
    vi.useFakeTimers()
    try {
      const toggle = host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
      for (let i = 0; i < 2; i++) {
        toggle.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
        await vi.advanceTimersByTimeAsync(1000)
        expect(host.querySelector('[role="status"]')?.textContent).toBe(useI18n().t('tools.shapeFillColorFollowing'))
      }
      expect(selectedFill).toEqual([])
      await vi.advanceTimersByTimeAsync(500)
      expect(host.querySelector('[role="status"]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports an already linked selection without resetting the session fill', async () => {
    await mount({ currentTool: 'select', hasFillableSelection: true })
    host.querySelector('[data-color-target-switcher]')!.dispatchEvent(new MouseEvent('contextmenu'))
    await nextTick()
    expect(selectedFill).toEqual([])
    expect(host.querySelector('[role="status"]')?.textContent).toBe(useI18n().t('tools.shapeFillColorFollowing'))
  })

  it('resets a mixed selection even when the first shape has no independent fill', async () => {
    await mount({ currentTool: 'select', hasFillableSelection: true, selectionHasFillColor: true })

    const toggle = host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
    toggle.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
    expect(selectedFill).toEqual([null])
  })

  it('resets target back to stroke when switching away from fillable tools', async () => {
    const toolRef = ref<Tool>('rect')
    const liveFill = ref<string | null>(BLUE)
    app = createApp({
      render: () =>
        h(ToolToolbar, {
          pinned: false,
          standaloneWindow: true,
          currentTool: toolRef.value,
          currentColor: RED,
          shapeFillColor: liveFill.value,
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

    host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!.click()
    await nextTick()

    const reset = () => host.querySelector('[data-color-target-switcher]')!.dispatchEvent(new MouseEvent('contextmenu'))
    reset()
    liveFill.value = null
    await nextTick()
    expect(host.querySelector('[role="status"]')).not.toBeNull()
    liveFill.value = GREEN
    await nextTick()
    expect(host.querySelector('[role="status"]')).toBeNull()
    reset()
    await nextTick()
    expect(host.querySelector('[role="status"]')).not.toBeNull()
    toolRef.value = 'pen'
    await nextTick()
    expect(host.querySelector('[role="status"]')).toBeNull()

    toolRef.value = 'line'
    await nextTick()
    expect(host.querySelector('[data-color-target-switcher]')).toBeNull()

    toolRef.value = 'ellipse'
    await nextTick()
    expect(host.querySelector<HTMLButtonElement>('[data-color-target="stroke"]')!.getAttribute('aria-pressed')).toBe(
      'false',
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

    clickTarget()
    host.querySelector<HTMLButtonElement>('[data-eyedropper-trigger]')!.click()
    await nextTick()
    expect(onStartEyedropper).toHaveBeenLastCalledWith('fill')
  })

  it('syncs active target from colorTarget prop and emits selectColorTarget on toggle', async () => {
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

    const toggle = host.querySelector<HTMLButtonElement>('[data-color-target-switcher]')!
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    const outline = toggle.querySelector('svg')!.innerHTML

    await doubleClickTarget()
    await nextTick()
    expect(emittedTargets).toEqual([])
    expect(toggle.dataset.colorTarget).toBe('stroke')
    expect(host.querySelector('[data-color-picker-panel]')).not.toBeNull()
    colorTargetRef.value = 'fill'
    await nextTick()
    expect(host.querySelector('[data-color-picker-panel]')).toBeNull()
    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(toggle.querySelector('svg')!.innerHTML).not.toBe(outline)

    toggle.click()
    await nextTick()
    expect(emittedTargets).toEqual(['stroke'])
  })
})

describe('ToolToolbar panel drag', () => {
  it('keeps the browser from taking a pen drag on either handle as its own pan gesture', async () => {
    // Ending a drag reads the window's position to save it.
    mockWindows('toolbar')
    mockIPC((command) => {
      if (command === 'plugin:window|outer_position') return { x: 0, y: 0 }
      if (command === 'plugin:window|scale_factor') return 1
      return null
    })
    await mount()
    const { t } = useI18n()
    const pen = { pointerType: 'pen', pointerId: 7 }

    host.querySelector<HTMLElement>('.cursor-grab')!.dispatchEvent(pointer('pointerdown', pen))
    window.dispatchEvent(pointer('pointerup', pen))

    const more = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.trim() === t('toolbar.more'))!
    more.click()
    await nextTick()
    const title = Array.from(host.querySelectorAll('span')).find((s) => s.textContent?.trim() === t('panel.tools'))!
    title.dispatchEvent(pointer('pointerdown', pen))
    window.dispatchEvent(pointer('pointerup', pen))
    // Let the window resize for the expanded panel finish before the toolbar unmounts.
    await new Promise((resolve) => setTimeout(resolve, 0))

    // WebView2 treats a pen moving across an element as a pan and cancels the pointer
    // (`pointercancel`) unless the element that holds the drag opts out.
    expect(captures).toHaveLength(2)
    expect(captures[0]).not.toBe(captures[1])
    for (const handle of captures) expect(handle.classList.contains('touch-none')).toBe(true)
  })
})
