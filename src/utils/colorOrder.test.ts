import { describe, expect, it } from 'vitest'
import { COLOR_PALETTE } from '../constants/colors'
import {
  isDefaultColorOrder,
  moveColor,
  nearestSlotIndex,
  normalizeColorOrder,
  resolveColorPalette,
  stepPaletteColor,
} from './colorOrder'

const RED = '#FF3B30'
const YELLOW = '#FFCC02'
const GREEN = '#34C759'
const BLUE = '#007AFF'
const BLACK = '#000000'

describe('colorOrder', () => {
  it('uses the default palette when no order is saved', () => {
    expect(resolveColorPalette()).toEqual(COLOR_PALETTE)
    expect(resolveColorPalette({})).toEqual(COLOR_PALETTE)
    expect(resolveColorPalette({ colorOrder: [] })).toEqual(COLOR_PALETTE)
    expect(resolveColorPalette({ colorOrder: null })).toEqual(COLOR_PALETTE)
  })

  it('keeps a saved permutation as is', () => {
    const order = [GREEN, RED, ...COLOR_PALETTE.filter((c) => c !== GREEN && c !== RED)]
    expect(resolveColorPalette({ colorOrder: order })).toEqual(order)
  })

  it('appends presets missing from a partial order after the saved entries', () => {
    const order = normalizeColorOrder([BLUE, RED])
    expect(order.slice(0, 2)).toEqual([BLUE, RED])
    expect(order.slice(2)).toEqual(COLOR_PALETTE.filter((c) => c !== BLUE && c !== RED))
  })

  it('drops unknown, duplicate and non-string entries and ignores case', () => {
    const order = normalizeColorOrder(['#123456', 42, null, GREEN.toLowerCase(), GREEN, ` ${RED} `])
    expect(order.slice(0, 2)).toEqual([GREEN, RED])
    expect(order).toHaveLength(COLOR_PALETTE.length)
    expect(new Set(order).size).toBe(COLOR_PALETTE.length)
  })

  it('detects the default order', () => {
    expect(isDefaultColorOrder(COLOR_PALETTE)).toBe(true)
    expect(isDefaultColorOrder([])).toBe(true)
    expect(isDefaultColorOrder([GREEN])).toBe(false)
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
