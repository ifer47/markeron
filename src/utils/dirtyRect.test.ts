import { describe, expect, it } from 'vitest'
import { cssBoundsToPixelRect, stylusNodesPixelRect, unionPixelRect } from './dirtyRect'

describe('dirtyRect', () => {
  it('converts CSS bounds with padding to clamped device-pixel rects', () => {
    expect(cssBoundsToPixelRect(10, 20, 30, 40, 2, 1.5, 1000, 800)).toEqual({
      x: 12,
      y: 27,
      w: 36,
      h: 36,
    })
  })

  it('clamps bounds overhanging canvas edges and rejects offscreen or invalid inputs', () => {
    expect(cssBoundsToPixelRect(-50, -10, 20, 30, 4, 1, 100, 100)).toEqual({
      x: 0,
      y: 0,
      w: 24,
      h: 34,
    })
    expect(cssBoundsToPixelRect(200, 200, 250, 250, 4, 1, 100, 100)).toBeNull()
    expect(cssBoundsToPixelRect(10, 10, 20, 20, 2, 1, 0, 100)).toBeNull()
    expect(cssBoundsToPixelRect(Number.NaN, 10, 20, 20, 2, 1, 100, 100)).toBeNull()
  })

  it('computes tight device-pixel bounds around stylus nodes including node radii', () => {
    const rect = stylusNodesPixelRect(
      [
        { x: 50, y: 60, r: 3 },
        { x: 100, y: 80, r: 5 },
      ],
      2,
      1920,
      1080,
      4,
    )
    // CSS x: [47 - 4, 105 + 4] = [43, 109] -> px [86, 218] (w = 132)
    // CSS y: [57 - 4, 85 + 4] = [53, 89] -> px [106, 178] (h = 72)
    expect(rect).toEqual({ x: 86, y: 106, w: 132, h: 72 })
    expect(stylusNodesPixelRect([], 2, 1920, 1080)).toBeNull()
  })

  it('unions pixel rects and handles nulls cleanly', () => {
    const a = { x: 10, y: 20, w: 30, h: 40 }
    const b = { x: 25, y: 5, w: 50, h: 30 }
    expect(unionPixelRect(a, null)).toBe(a)
    expect(unionPixelRect(null, b)).toBe(b)
    expect(unionPixelRect(null, null)).toBeNull()
    expect(unionPixelRect(a, b)).toEqual({ x: 10, y: 5, w: 65, h: 55 })
  })
})
