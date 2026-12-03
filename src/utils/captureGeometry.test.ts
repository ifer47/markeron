import { describe, it, expect } from 'vitest'
import {
  clampRect,
  hitTestHandle,
  moveRect,
  normalizeRect,
  physicalSize,
  pointInRect,
  previewCssSize,
  resizeRect,
} from './captureGeometry'

describe('captureGeometry', () => {
  it('normalizes a backwards drag', () => {
    expect(normalizeRect({ x: 80, y: 70 }, { x: 20, y: 10 })).toEqual({
      x: 20,
      y: 10,
      width: 60,
      height: 60,
    })
  })

  it('clamps a rect to the viewport', () => {
    expect(clampRect({ x: -10, y: -5, width: 120, height: 40 }, 100, 100)).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 35,
    })
  })

  it('moves a rect without leaving the viewport', () => {
    const rect = { x: 20, y: 20, width: 40, height: 30 }
    expect(moveRect(rect, -100, 10, 100, 100)).toEqual({
      x: 0,
      y: 30,
      width: 40,
      height: 30,
    })
    expect(moveRect(rect, 100, 100, 100, 100)).toEqual({
      x: 60,
      y: 70,
      width: 40,
      height: 30,
    })
  })

  it('resizes from the east edge', () => {
    expect(resizeRect({ x: 10, y: 10, width: 40, height: 30 }, 'e', 20, 0, 100, 100)).toEqual({
      x: 10,
      y: 10,
      width: 60,
      height: 30,
    })
  })

  it('resizes from the north-west corner', () => {
    expect(resizeRect({ x: 30, y: 30, width: 40, height: 40 }, 'nw', -10, -10, 100, 100)).toEqual({
      x: 20,
      y: 20,
      width: 50,
      height: 50,
    })
  })

  it('clamps resizing at the viewport edge', () => {
    expect(resizeRect({ x: 10, y: 10, width: 40, height: 30 }, 'se', 200, 200, 100, 100)).toEqual({
      x: 10,
      y: 10,
      width: 90,
      height: 90,
    })
  })

  it('detects corners before edges', () => {
    const rect = { x: 10, y: 20, width: 100, height: 80 }
    expect(hitTestHandle(rect, 10, 20)).toBe('nw')
    expect(hitTestHandle(rect, 110, 20)).toBe('ne')
    expect(hitTestHandle(rect, 10, 100)).toBe('sw')
    expect(hitTestHandle(rect, 110, 100)).toBe('se')
    expect(hitTestHandle(rect, 60, 20)).toBe('n')
    expect(hitTestHandle(rect, 60, 100)).toBe('s')
    expect(hitTestHandle(rect, 10, 60)).toBe('w')
    expect(hitTestHandle(rect, 110, 60)).toBe('e')
    expect(hitTestHandle(rect, 60, 60)).toBeNull()
  })

  it('checks points inside the selection', () => {
    const rect = { x: 10, y: 20, width: 100, height: 80 }
    expect(pointInRect(rect, 10, 20)).toBe(true)
    expect(pointInRect(rect, 110, 100)).toBe(true)
    expect(pointInRect(rect, 9, 20)).toBe(false)
    expect(pointInRect(rect, 111, 100)).toBe(false)
  })

  it('converts CSS size to physical pixels', () => {
    expect(physicalSize({ x: 0, y: 0, width: 100.4, height: 50.6 }, 2, 1.5)).toEqual({
      width: 201,
      height: 76,
    })
  })

  it('maps native preview pixels to device pixels without downscaling', () => {
    expect(previewCssSize(3840, 2160, 2)).toEqual({ width: 1920, height: 1080 })
    expect(previewCssSize(2560, 1440, 1.25)).toEqual({ width: 2048, height: 1152 })
    const fractional = previewCssSize(2560, 1440, 1.5)
    expect(fractional.width).toBeCloseTo(1706.67, 2)
    expect(fractional.height).toBeCloseTo(960, 2)
    // A missing/zero device scale must not divide by zero.
    expect(previewCssSize(800, 600, 0)).toEqual({ width: 800, height: 600 })
  })
})
