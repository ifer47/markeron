import { describe, expect, it } from 'vitest'
import type { DrawAction } from '../composables/drawingTypes'
import { computeHistoryExportRect, cropRgbaSubrect, exportActionExtraPad, findAlphaBounds } from './inkExport'

function makeRgba(
  width: number,
  height: number,
  pixels: { x: number; y: number; rgba: [number, number, number, number] }[],
) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (const { x, y, rgba } of pixels) {
    const idx = (y * width + x) * 4
    data[idx] = rgba[0]
    data[idx + 1] = rgba[1]
    data[idx + 2] = rgba[2]
    data[idx + 3] = rgba[3]
  }
  return data
}

describe('findAlphaBounds', () => {
  it('returns null when every pixel is transparent (even with non-zero RGB)', () => {
    const data = makeRgba(10, 8, [
      { x: 2, y: 3, rgba: [255, 128, 64, 0] },
      { x: 7, y: 5, rgba: [10, 20, 30, 0] },
    ])
    expect(findAlphaBounds(data, 10, 8)).toBeNull()
  })

  it('finds exact tight bounds across corners and scattered opaque/translucent pixels', () => {
    const data = makeRgba(20, 15, [
      { x: 3, y: 12, rgba: [255, 0, 0, 1] },
      { x: 17, y: 2, rgba: [0, 255, 0, 255] },
      { x: 9, y: 6, rgba: [0, 0, 255, 128] },
    ])
    expect(findAlphaBounds(data, 20, 15)).toEqual({ minX: 3, minY: 2, maxX: 17, maxY: 12 })
  })

  it('handles single-pixel corner bounds and invalid dimensions safely', () => {
    const corner = makeRgba(5, 5, [{ x: 0, y: 0, rgba: [1, 2, 3, 255] }])
    expect(findAlphaBounds(corner, 5, 5)).toEqual({ minX: 0, minY: 0, maxX: 0, maxY: 0 })
    expect(findAlphaBounds(new Uint8ClampedArray(0), 0, 0)).toBeNull()
  })
})

describe('cropRgbaSubrect', () => {
  it('returns the original buffer reference when cropping the full image', () => {
    const data = makeRgba(4, 3, [{ x: 1, y: 1, rgba: [10, 20, 30, 255] }])
    const cropped = cropRgbaSubrect(data, 4, 0, 0, 4, 3)
    expect(cropped).toBe(data)
  })

  it('copies multi-row sub-rectangle pixel bytes accurately', () => {
    const data = makeRgba(6, 5, [
      { x: 2, y: 1, rgba: [11, 22, 33, 255] },
      { x: 4, y: 1, rgba: [44, 55, 66, 200] },
      { x: 3, y: 3, rgba: [77, 88, 99, 150] },
      // Outside the cropped region — must not appear.
      { x: 0, y: 0, rgba: [255, 255, 255, 255] },
    ])
    const cropped = cropRgbaSubrect(data, 6, 2, 1, 3, 3)
    expect(cropped.length).toBe(3 * 3 * 4)
    // (2,1) -> (0,0)
    expect(Array.from(cropped.subarray(0, 4))).toEqual([11, 22, 33, 255])
    // (4,1) -> (2,0)
    expect(Array.from(cropped.subarray(8, 12))).toEqual([44, 55, 66, 200])
    // (3,3) -> (1,2) => index (2 * 3 + 1) * 4 = 28
    expect(Array.from(cropped.subarray(28, 32))).toEqual([77, 88, 99, 150])
  })
})

describe('exportActionExtraPad & computeHistoryExportRect', () => {
  const baseAction = (overrides: Partial<DrawAction>): DrawAction => ({
    tool: 'pen',
    color: '#ff0000',
    lineWidth: 4,
    opacity: 1,
    points: [
      { x: 100, y: 100 },
      { x: 140, y: 120 },
    ],
    bbox: { x1: 80, y1: 80, x2: 160, y2: 140 },
    ...overrides,
  })

  it('uses generous tool-aware padding for arrows, text, stamps, and ink', () => {
    expect(exportActionExtraPad({ tool: 'arrow', lineWidth: 12 })).toBe(36)
    expect(exportActionExtraPad({ tool: 'text', lineWidth: 3, fontSize: 60 })).toBe(36)
    expect(exportActionExtraPad({ tool: 'stamp', lineWidth: 3, fontSize: 60 })).toBe(30)
    expect(exportActionExtraPad({ tool: 'pen', lineWidth: 4 })).toBe(16)
  })

  it('returns null for empty history or completely off-canvas actions', () => {
    expect(computeHistoryExportRect([], (a) => a.bbox, 1, 1920, 1080)).toBeNull()
    const offscreen = baseAction({ bbox: { x1: -500, y1: -500, x2: -400, y2: -400 } })
    expect(computeHistoryExportRect([offscreen], (a) => a.bbox, 1, 1920, 1080)).toBeNull()
  })

  it('falls back to full canvas if any action lacks a bbox or has unmeasured textWidth', () => {
    const a1 = baseAction({})
    const a2 = baseAction({ bbox: undefined })
    expect(computeHistoryExportRect([a1, a2], (a) => a.bbox, 1, 1920, 1080)).toBe('full')

    const unmeasuredText = baseAction({ tool: 'text', text: 'very long unmeasured text', textWidth: undefined })
    expect(computeHistoryExportRect([unmeasuredText], (a) => a.bbox, 1, 1920, 1080)).toBe('full')
  })

  it('unions multiple action bboxes and scales cleanly by DPR clamped to canvas bounds', () => {
    const a1 = baseAction({ bbox: { x1: 10, y1: 10, x2: 50, y2: 40 }, lineWidth: 4 })
    const a2 = baseAction({ tool: 'arrow', bbox: { x1: 200, y1: 150, x2: 260, y2: 180 }, lineWidth: 10 })
    const rect = computeHistoryExportRect([a1, a2], (a) => a.bbox, 2, 1920, 1080)
    expect(rect).not.toBeNull()
    expect(rect).not.toBe('full')
    // a1 left: max(0, floor((10 - 16) * 2)) = 0
    // a2 right: min(1920, ceil((260 + 30) * 2)) = 580
    // a2 bottom: min(1080, ceil((180 + 30) * 2)) = 420
    expect(rect).toEqual({ x: 0, y: 0, w: 580, h: 420 })
  })
})
