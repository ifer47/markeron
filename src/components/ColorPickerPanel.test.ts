/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createApp, h, nextTick, type App } from 'vue'
import ColorPickerPanel from './ColorPickerPanel.vue'
import { COLOR_PALETTE } from '../constants/colors'

let app: App | null = null
let host: HTMLDivElement
let confirmed: Array<{ color: string; recordRecent: boolean }>
let cancelled: number

async function mount(props: { initialColor?: string; editingSlotIndex?: number | null; recentColors?: string[] } = {}) {
  app = createApp({
    render: () =>
      h(ColorPickerPanel, {
        initialColor: props.initialColor ?? COLOR_PALETTE[0],
        editingSlotIndex: props.editingSlotIndex === undefined ? 0 : props.editingSlotIndex,
        recentColors: props.recentColors ?? [],
        onConfirm: (payload: { color: string; recordRecent: boolean }) => confirmed.push(payload),
        onCancel: () => {
          cancelled += 1
        },
      }),
  })
  app.mount(host)
  await nextTick()
}

beforeEach(() => {
  confirmed = []
  cancelled = 0
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(() => {
  app?.unmount()
  app = null
  host.remove()
})

describe('ColorPickerPanel', () => {
  it('updates color via RGB inputs and confirms with recordRecent=true', async () => {
    await mount({ initialColor: '#000000', editingSlotIndex: 2 })

    const rInput = host.querySelector<HTMLInputElement>('[data-color-input="r"]')!
    const gInput = host.querySelector<HTMLInputElement>('[data-color-input="g"]')!
    const bInput = host.querySelector<HTMLInputElement>('[data-color-input="b"]')!
    const hexInput = host.querySelector<HTMLInputElement>('[data-color-input="hex"]')!

    rInput.value = '18'
    rInput.dispatchEvent(new Event('input', { bubbles: true }))
    gInput.value = '52'
    gInput.dispatchEvent(new Event('input', { bubbles: true }))
    bInput.value = '86'
    bInput.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()

    expect(hexInput.value).toBe('#123456')

    host.querySelector<HTMLButtonElement>('[data-color-picker-confirm]')!.click()
    await nextTick()

    expect(confirmed).toEqual([{ color: '#123456', recordRecent: true }])
  })

  it('renders 8 recent slots and confirms clicked recent color with recordRecent=true', async () => {
    await mount({ recentColors: ['#112233', '#445566'] })

    const recentButtons = host.querySelectorAll<HTMLButtonElement>('[data-recent-color]')
    const emptySlots = host.querySelectorAll('[data-recent-color-empty]')
    expect(recentButtons).toHaveLength(2)
    expect(emptySlots).toHaveLength(6)

    recentButtons[1].click()
    await nextTick()

    expect(confirmed).toEqual([{ color: '#445566', recordRecent: true }])
  })

  it('restores the default slot color from the header button without recording recent history', async () => {
    await mount({ initialColor: '#123456', editingSlotIndex: 3 })

    const restoreButton = host.querySelector<HTMLButtonElement>('[data-color-picker-restore]')!
    expect(restoreButton.disabled).toBe(false)

    restoreButton.click()
    await nextTick()

    expect(confirmed).toEqual([{ color: COLOR_PALETTE[3], recordRecent: false }])
  })

  it('hides the restore button when picking a temporary custom color', async () => {
    await mount({ initialColor: '#123456', editingSlotIndex: null })
    expect(host.querySelector('[data-color-picker-restore]')).toBeNull()
  })

  it('confirms on Enter and cancels on Escape inside inputs', async () => {
    await mount({ initialColor: '#ABCDEF', editingSlotIndex: 1 })
    const hexInput = host.querySelector<HTMLInputElement>('[data-color-input="hex"]')!

    hexInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(confirmed).toEqual([{ color: '#ABCDEF', recordRecent: true }])

    hexInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(cancelled).toBe(1)
  })

  it('resyncs RGB input values on blur when cleared or out of range', async () => {
    await mount({ initialColor: '#FF8000', editingSlotIndex: 0 })
    const rInput = host.querySelector<HTMLInputElement>('[data-color-input="r"]')!
    const gInput = host.querySelector<HTMLInputElement>('[data-color-input="g"]')!

    // Out-of-range value while channel is already at 255 snaps back on blur.
    rInput.value = '999'
    rInput.dispatchEvent(new Event('input', { bubbles: true }))
    rInput.dispatchEvent(new Event('blur', { bubbles: true }))
    await nextTick()
    expect(rInput.value).toBe('255')

    // Clearing a channel and blurring restores its current value.
    gInput.value = ''
    gInput.dispatchEvent(new Event('input', { bubbles: true }))
    gInput.dispatchEvent(new Event('blur', { bubbles: true }))
    await nextTick()
    expect(gInput.value).toBe('128')
  })
})
