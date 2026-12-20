import { describe, expect, it } from 'vitest'
import {
  anchoredPinPosition,
  clampPinZoom,
  draggedPinPosition,
  fitPinZoom,
  minPinZoom,
  normalizeWheelDelta,
  pinLayoutPad,
  pinWindowSizeForZoom,
  pinZoomFromWindow,
  wheelOpacity,
  wheelZoomFactor,
} from './pinViewport'

describe('pinViewport wheel math', () => {
  it('normalizes line and page wheel deltas to pixels', () => {
    expect(normalizeWheelDelta(3, 0)).toBe(3)
    expect(normalizeWheelDelta(3, 1)).toBe(48)
    expect(normalizeWheelDelta(1, 2)).toBe(100)
  })

  it('clamps a single coarse wheel event', () => {
    expect(normalizeWheelDelta(-1000, 0)).toBe(-240)
    expect(normalizeWheelDelta(1000, 0)).toBe(240)
  })

  it('zooms in on wheel up and out on wheel down', () => {
    expect(wheelZoomFactor(-100)).toBeGreaterThan(1)
    expect(wheelZoomFactor(100)).toBeLessThan(1)
    expect(wheelZoomFactor(0)).toBe(1)
  })

  it('keeps zoom steps symmetric around the notch', () => {
    expect(wheelZoomFactor(-100) * wheelZoomFactor(100)).toBeCloseTo(1, 10)
  })

  it('raises opacity on wheel up and lowers it on wheel down', () => {
    expect(wheelOpacity(0.5, -100)).toBe(0.55)
    expect(wheelOpacity(0.5, 100)).toBe(0.45)
  })

  it('never lets opacity reach zero or exceed one', () => {
    expect(wheelOpacity(0.12, 100)).toBe(0.1)
    expect(wheelOpacity(0.98, -100)).toBe(1)
  })

  it('rounds opacity to whole percentages', () => {
    expect(wheelOpacity(0.5, -30)).toBe(0.52)
  })
})

describe('pinViewport geometry', () => {
  it('maps one bitmap pixel to one device pixel at 100%', () => {
    expect(pinWindowSizeForZoom(800, 600, 1, 2, 12)).toEqual({
      width: 424,
      height: 324,
    })
    expect(pinZoomFromWindow(424, 800, 2, 12)).toBeCloseTo(1, 6)
  })

  it('doubles the window when zoom doubles', () => {
    const atOneHundred = pinWindowSizeForZoom(800, 600, 1, 1, 12)
    const atTwoHundred = pinWindowSizeForZoom(800, 600, 2, 1, 12)
    expect(atTwoHundred.width - 24).toBe((atOneHundred.width - 24) * 2)
    expect(atTwoHundred.height - 24).toBe((atOneHundred.height - 24) * 2)
  })

  it('round-trips zoom from the window width', () => {
    const size = pinWindowSizeForZoom(1024, 768, 1.5, 1.25, 12)
    expect(pinZoomFromWindow(size.width, 1024, 1.25, 12)).toBeCloseTo(1.5, 2)
  })

  it('clamps zoom to the supported range', () => {
    expect(clampPinZoom(0)).toBe(0.1)
    expect(clampPinZoom(10)).toBe(4)
    expect(clampPinZoom(1.5)).toBe(1.5)
    expect(clampPinZoom(Number.NaN)).toBe(1)
  })

  it('keeps tiny captures at a usable size', () => {
    expect(minPinZoom(100, 1)).toBe(0.4)
    expect(minPinZoom(10_000, 1)).toBe(0.1)
  })

  it('fits an oversized capture inside the work area and never upscales past 100%', () => {
    expect(fitPinZoom(4000, 3000, 1, 12, 1920, 1080)).toBeLessThan(1)
    expect(fitPinZoom(200, 100, 1, 12, 1920, 1080)).toBe(1)
  })

  it('keeps the image point under the pointer fixed while zooming', () => {
    const oldWindow = { x: 100, y: 80, width: 612, height: 412 }
    const cursor = { x: 312, y: 212 }
    const pointerScreenX = oldWindow.x + cursor.x
    const pointerScreenY = oldWindow.y + cursor.y
    const next = pinWindowSizeForZoom(1200, 800, 2, 2, 12)
    const position = anchoredPinPosition({
      windowX: oldWindow.x,
      windowY: oldWindow.y,
      oldWindowWidth: oldWindow.width,
      oldWindowHeight: oldWindow.height,
      newWindowWidth: next.width,
      newWindowHeight: next.height,
      cursorX: cursor.x,
      cursorY: cursor.y,
      oldPad: 12,
      newPad: 12,
    })

    const oldFractionX = (cursor.x - 12) / (oldWindow.width - 24)
    const oldFractionY = (cursor.y - 12) / (oldWindow.height - 24)
    const newFractionX = (pointerScreenX - position.x - 12) / (next.width - 24)
    const newFractionY = (pointerScreenY - position.y - 12) / (next.height - 24)

    expect(newFractionX).toBeCloseTo(oldFractionX, 2)
    expect(newFractionY).toBeCloseTo(oldFractionY, 2)
  })

  it('anchors at the image edges without drifting outside the image', () => {
    const position = anchoredPinPosition({
      windowX: 50,
      windowY: 60,
      oldWindowWidth: 412,
      oldWindowHeight: 312,
      newWindowWidth: 812,
      newWindowHeight: 612,
      cursorX: 12,
      cursorY: 12,
      oldPad: 12,
      newPad: 12,
    })
    expect(position).toEqual({ x: 50, y: 60 })
  })

  it('keeps the image point fixed when the layout margin changes', () => {
    const oldWindow = { x: 100, y: 80, width: 64, height: 64 }
    const cursor = { x: 20, y: 20 }
    const pointerScreenX = oldWindow.x + cursor.x
    const pointerScreenY = oldWindow.y + cursor.y
    const next = pinWindowSizeForZoom(40, 40, 1, 1, 4)
    const position = anchoredPinPosition({
      windowX: oldWindow.x,
      windowY: oldWindow.y,
      oldWindowWidth: oldWindow.width,
      oldWindowHeight: oldWindow.height,
      newWindowWidth: next.width,
      newWindowHeight: next.height,
      cursorX: cursor.x,
      cursorY: cursor.y,
      oldPad: 12,
      newPad: 4,
    })
    const oldFractionX = (cursor.x - 12) / (oldWindow.width - 24)
    const newFractionX = (pointerScreenX - position.x - 4) / (next.width - 8)
    expect(newFractionX).toBeCloseTo(oldFractionX, 2)
    expect(position.y).toBe(Math.round(pointerScreenY - 4 - oldFractionX * (next.height - 8)))
  })

  it('computes the minimal margin needed to keep a toolbar unclipped', () => {
    const tinyPair = { width: 37, height: 20, offset: 0 }
    const tinyTrigger = { width: 20, height: 20, offset: 0 }
    expect(pinLayoutPad(40, 20, tinyPair)).toBe(0)
    expect(pinLayoutPad(30, 16, tinyPair)).toBe(4)
    expect(pinLayoutPad(16, 16, tinyTrigger)).toBe(2)
    expect(pinLayoutPad(4, 100, { width: 34, height: 34, offset: 4 })).toBe(15)
    expect(pinLayoutPad(16, 16, { width: 174, height: 34, offset: 6 })).toBe(79)
  })
})

describe('pinViewport pen drag', () => {
  const startWindowPhysical = { x: 400, y: 300 }
  const startPointerLogical = { x: 250, y: 200 }

  it('leaves the pin in place until the pointer moves', () => {
    expect(
      draggedPinPosition({
        startWindowPhysical,
        startPointerLogical,
        pointerLogical: startPointerLogical,
        deviceScale: 1.5,
      }),
    ).toEqual(startWindowPhysical)
  })

  it('moves the pin by the pointer offset in physical pixels', () => {
    const pointerLogical = { x: 290, y: 180 }
    expect(draggedPinPosition({ startWindowPhysical, startPointerLogical, pointerLogical, deviceScale: 1 })).toEqual({
      x: 440,
      y: 280,
    })
    // 150% display: 40 logical px right and 20 up are 60 and 30 physical px.
    expect(draggedPinPosition({ startWindowPhysical, startPointerLogical, pointerLogical, deviceScale: 1.5 })).toEqual({
      x: 460,
      y: 270,
    })
  })

  it('measures from the press point, so repeated samples do not drift', () => {
    const args = { startWindowPhysical, startPointerLogical, deviceScale: 1.25 }
    draggedPinPosition({ ...args, pointerLogical: { x: 251, y: 201 } })
    draggedPinPosition({ ...args, pointerLogical: { x: 252, y: 202 } })
    expect(draggedPinPosition({ ...args, pointerLogical: { x: 258, y: 208 } })).toEqual({ x: 410, y: 310 })
  })

  it('falls back to a 1:1 scale when the device scale is unusable', () => {
    const pointerLogical = { x: 260, y: 210 }
    expect(draggedPinPosition({ startWindowPhysical, startPointerLogical, pointerLogical, deviceScale: 0 })).toEqual({
      x: 410,
      y: 310,
    })
    expect(
      draggedPinPosition({ startWindowPhysical, startPointerLogical, pointerLogical, deviceScale: Number.NaN }),
    ).toEqual({
      x: 410,
      y: 310,
    })
  })
})
