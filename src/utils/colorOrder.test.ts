import { describe, expect, it } from 'vitest'
import { COLOR_PALETTE } from '../constants/colors'
import {
  isDefaultColorOrder,
  MAX_RECENT_COLORS,
  moveColor,
  nearestSlotIndex,
  normalizeColorOrder,
  normalizeHexColor,
  normalizeRecentColors,
  pushRecentColor,
  replacePaletteColor,
  resolveColorPalette,
  resolveRecentColors,
  stepPaletteColor,
} from './colorOrder'

const RED = '#FF3B30'
const YELLOW = '#FFCC02'
const GREEN = '#34C759'
const BLUE = '#007AFF'
const BLACK = '#000000'
const CUSTOM = '#123456'

describe('colorOrder', () => {
  it('validates and uppercases 6-digit hex colors', () => {
    expect(normalizeHexColor(' #a1b2c3 ')).toBe('#A1B2C3')
    expect(normalizeHexColor('#FFF')).toBeNull()
    expect(normalizeHexColor('123456')).toBeNull()
    expect(normalizeHexColor('#GGGGGG')).toBeNull()
    expect(normalizeHexColor(42)).toBeNull()
  })

  it('uses the default palette when no order is saved', () => {
    expect(resolveColorPalette()).toEqual(COLOR_PALETTE)
    expect(resolveColorPalette({})).toEqual(COLOR_PALETTE)
    expect(resolveColorPalette({ colorOrder: [] })).toEqual(COLOR_PALETTE)
    expect(resolveColorPalette({ colorOrder: null })).toEqual(COLOR_PALETTE)
  })

  it('keeps a saved permutation or custom palette as is', () => {
    const order = [CUSTOM, GREEN, RED, ...COLOR_PALETTE.slice(0, 5).filter((c) => c !== GREEN && c !== RED)]
    const full = normalizeColorOrder(order)
    expect(full[0]).toBe(CUSTOM)
    expect(resolveColorPalette({ colorOrder: full })).toEqual(full)
  })

  it('appends presets missing from a partial order after the saved entries', () => {
    const order = normalizeColorOrder([BLUE, RED])
    expect(order.slice(0, 2)).toEqual([BLUE, RED])
    expect(order.slice(2)).toEqual(COLOR_PALETTE.filter((c) => c !== BLUE && c !== RED))
  })

  it('keeps valid custom hex entries, drops invalid or duplicate ones, and ignores case', () => {
    const order = normalizeColorOrder(['#123456', 'not-a-color', 42, null, GREEN.toLowerCase(), GREEN, ` ${RED} `])
    expect(order.slice(0, 3)).toEqual([CUSTOM, GREEN, RED])
    expect(order).toHaveLength(COLOR_PALETTE.length)
    expect(new Set(order).size).toBe(COLOR_PALETTE.length)
  })

  it('detects the default order', () => {
    expect(isDefaultColorOrder(COLOR_PALETTE)).toBe(true)
    expect(isDefaultColorOrder([])).toBe(true)
    expect(isDefaultColorOrder([GREEN])).toBe(false)
    expect(isDefaultColorOrder([CUSTOM, ...COLOR_PALETTE.slice(1)])).toBe(false)
  })

  it('replaces a swatch slot with a custom color', () => {
    const next = replacePaletteColor(COLOR_PALETTE, 1, ' #abcdef ')
    expect(next[1]).toBe('#ABCDEF')
    expect(next[0]).toBe(COLOR_PALETTE[0])
    expect(next).toHaveLength(COLOR_PALETTE.length)
  })

  it('swaps slots when replacing a swatch with a color already in the palette', () => {
    const next = replacePaletteColor(COLOR_PALETTE, 0, BLUE)
    expect(next[0]).toBe(BLUE)
    expect(next[4]).toBe(RED)
    expect(new Set(next).size).toBe(COLOR_PALETTE.length)
  })

  it('ignores out-of-range slots or invalid colors on replace', () => {
    expect(replacePaletteColor(COLOR_PALETTE, -1, CUSTOM)).toEqual(COLOR_PALETTE)
    expect(replacePaletteColor(COLOR_PALETTE, 8, CUSTOM)).toEqual(COLOR_PALETTE)
    expect(replacePaletteColor(COLOR_PALETTE, 0, 'invalid')).toEqual(COLOR_PALETTE)
  })

  it('normalizes and caps recent custom colors while deduplicating', () => {
    const recent = normalizeRecentColors([
      '#112233',
      'bad',
      '#112233',
      '#223344',
      '#334455',
      '#445566',
      '#556677',
      '#667788',
      '#778899',
      '#8899AA',
      '#99AABB',
    ])
    expect(recent).toHaveLength(MAX_RECENT_COLORS)
    expect(recent[0]).toBe('#112233')
    expect(recent[recent.length - 1]).toBe('#8899AA')
    expect(resolveRecentColors({ recentColors: recent })).toEqual(recent)
    expect(resolveRecentColors()).toEqual([])
  })

  it('pushes recent colors to the front without duplicates and caps at 8', () => {
    let recent: string[] = []
    for (let i = 1; i <= 9; i++) {
      recent = pushRecentColor(recent, `#00000${i}`)
    }
    expect(recent).toHaveLength(MAX_RECENT_COLORS)
    expect(recent[0]).toBe('#000009')
    expect(recent).not.toContain('#000001')

    const promoted = pushRecentColor(recent, '#000005')
    expect(promoted).toHaveLength(MAX_RECENT_COLORS)
    expect(promoted[0]).toBe('#000005')
    expect(promoted.filter((c) => c === '#000005')).toHaveLength(1)
  })

  it('moves a swatch forward and backward', () => {
    expect(moveColor([RED, YELLOW, GREEN, BLUE], 2, 0)).toEqual([GREEN, RED, YELLOW, BLUE])
    expect(moveColor([RED, YELLOW, GREEN, BLUE], 0, 3)).toEqual([YELLOW, GREEN, BLUE, RED])
  })

  it('leaves the order unchanged for out-of-range moves', () => {
    const order = [RED, YELLOW, GREEN]
    expect(moveColor(order, -1, 1)).toEqual(order)
    expect(moveColor(order, 0, 3)).toEqual(order)
    expect(moveColor(order, 1, 1)).toEqual(order)
  })

  it('picks the drop slot nearest to the pointer, clamped to the ends', () => {
    const centers = [10, 40, 70, 100]
    expect(nearestSlotIndex(centers, 38)).toBe(1)
    expect(nearestSlotIndex(centers, 86)).toBe(3)
    expect(nearestSlotIndex(centers, -50)).toBe(0)
    expect(nearestSlotIndex(centers, 500)).toBe(3)
    expect(nearestSlotIndex([], 5)).toBe(-1)
  })

  it('steps through the user order and wraps at both ends', () => {
    const palette = [RED, GREEN, BLUE, BLACK]
    expect(stepPaletteColor(palette, RED, 1)).toBe(GREEN)
    expect(stepPaletteColor(palette, RED, -1)).toBe(BLACK)
    expect(stepPaletteColor(palette, BLACK, 1)).toBe(RED)
  })

  it('restarts at the first swatch from a custom color', () => {
    expect(stepPaletteColor([GREEN, RED], '#123456', 1)).toBe(GREEN)
    expect(stepPaletteColor([GREEN, RED], '#123456', -1)).toBe(GREEN)
  })

  it('matches presets picked as lowercase hex', () => {
    expect(stepPaletteColor([GREEN, RED, BLUE], RED.toLowerCase(), 1)).toBe(BLUE)
  })
})
