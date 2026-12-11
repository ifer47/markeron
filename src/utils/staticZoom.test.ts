import { describe, expect, it } from 'vitest'
import {
  ZOOM_INITIAL,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
  clampZoom,
  consumeWheelSteps,
  easeZoomToward,
  easePointToward,
  CAPTURE_FRAME_HEIGHT_HEADER,
  CAPTURE_FRAME_WIDTH_HEADER,
  captureFrameHeaders,
  formatZoomLevel,
  initialZoomLevel,
  normalizeZoomRestoreMode,
  panSmoothingMs,
  parseZoomFrame,
  stepZoom,
  viewRectToSourcePixels,
  zoomKeyIntent,
  zoomLimitHit,
  zoomSourceRect,
} from './staticZoom'

const viewport = { width: 1920, height: 1080 }

function key(k: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) {
  return { key: k, ctrlKey: false, metaKey: false, altKey: false, ...mods }
}

function frameBytes(width: number, height: number, pixelBytes = width * height * 4): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(8 + pixelBytes))
  const view = new DataView(bytes.buffer)
  view.setUint32(0, width, true)
  view.setUint32(4, height, true)
  for (let i = 0; i < pixelBytes; i++) bytes[8 + i] = i % 256
  return bytes
}

describe('zoom level', () => {
  it('starts inside the zoom range', () => {
    expect(ZOOM_INITIAL).toBeGreaterThan(ZOOM_MIN)
    expect(ZOOM_INITIAL).toBeLessThanOrEqual(ZOOM_MAX)
  })

  it('clamps to the range and treats garbage as no zoom', () => {
    expect(clampZoom(0.2)).toBe(ZOOM_MIN)
    expect(clampZoom(100)).toBe(ZOOM_MAX)
    expect(clampZoom(Number.NaN)).toBe(ZOOM_MIN)
    expect(clampZoom(3)).toBe(3)
  })

  it('steps multiplicatively and stops at the limits', () => {
    expect(stepZoom(2, 1)).toBeCloseTo(2 * ZOOM_STEP)
    expect(stepZoom(2, -1)).toBeCloseTo(2 / ZOOM_STEP)
    expect(stepZoom(2, 1, 2)).toBeCloseTo(2 * ZOOM_STEP ** 2)
    expect(stepZoom(ZOOM_MAX, 1)).toBe(ZOOM_MAX)
    expect(stepZoom(ZOOM_MIN, -1)).toBe(ZOOM_MIN)
  })
})

describe('zoomSourceRect', () => {
  it('shows the whole screen at 1x wherever the pointer is', () => {
    expect(zoomSourceRect({ x: 1500, y: 200 }, viewport, 1)).toEqual({ x: 0, y: 0, ...viewport })
  })

  it('keeps the pointer over the same screen point it was over', () => {
    const focus = { x: 600, y: 300 }
    const rect = zoomSourceRect(focus, viewport, 4)
    expect(rect.width).toBe(480)
    expect(rect.height).toBe(270)
    // Screen point under the pointer after zoom = rect origin + focus / scale.
    expect(rect.x + focus.x / 4).toBeCloseTo(focus.x)
    expect(rect.y + focus.y / 4).toBeCloseTo(focus.y)
  })

  it('reaches every edge of the screen as the pointer reaches the viewport edge', () => {
    expect(zoomSourceRect({ x: 0, y: 0 }, viewport, 3)).toMatchObject({ x: 0, y: 0 })
    const bottomRight = zoomSourceRect({ x: 1920, y: 1080 }, viewport, 3)
    expect(bottomRight.x + bottomRight.width).toBeCloseTo(1920)
    expect(bottomRight.y + bottomRight.height).toBeCloseTo(1080)
  })

  it('never pans past the frozen screen for an off-screen pointer', () => {
    const rect = zoomSourceRect({ x: -500, y: 99999 }, viewport, 2)
    expect(rect.x).toBe(0)
    expect(rect.y + rect.height).toBeCloseTo(1080)
  })

  it('clamps the scale the same way the zoom level does', () => {
    expect(zoomSourceRect({ x: 0, y: 0 }, viewport, 0.5).width).toBe(1920)
    expect(zoomSourceRect({ x: 0, y: 0 }, viewport, 50).width).toBe(1920 / ZOOM_MAX)
  })
})

describe('easeZoomToward', () => {
  it('moves part of the way and never overshoots', () => {
    const next = easeZoomToward(1, 2, 16)
    expect(next).toBeGreaterThan(1)
    expect(next).toBeLessThan(2)
  })

  it('snaps to the target once the gap is invisible so the loop can stop', () => {
    expect(easeZoomToward(1.999, 2, 16)).toBe(2)
  })

  it('does not move without elapsed time', () => {
    expect(easeZoomToward(1.5, 2, 0)).toBe(1.5)
    expect(easeZoomToward(1.5, 2, Number.NaN)).toBe(1.5)
  })
})

describe('pan smoothing', () => {
  it('follows the pointer 1:1 up to 2x and eases more as the zoom grows', () => {
    expect(panSmoothingMs(1)).toBe(0)
    expect(panSmoothingMs(2)).toBe(0)
    expect(panSmoothingMs(4)).toBeGreaterThan(0)
    expect(panSmoothingMs(ZOOM_MAX)).toBeGreaterThan(panSmoothingMs(4))
    expect(panSmoothingMs(100)).toBe(panSmoothingMs(ZOOM_MAX))
  })

  it('jumps straight to the pointer without smoothing', () => {
    expect(easePointToward({ x: 0, y: 0 }, { x: 50, y: 20 }, 16, 0)).toEqual({ x: 50, y: 20 })
  })

  it('moves part of the way per frame and settles exactly on the pointer', () => {
    const next = easePointToward({ x: 0, y: 0 }, { x: 100, y: 0 }, 16, 60)
    expect(next.x).toBeGreaterThan(0)
    expect(next.x).toBeLessThan(100)
    expect(easePointToward({ x: 99.99, y: 0 }, { x: 100, y: 0 }, 16, 60)).toEqual({ x: 100, y: 0 })
  })

  it('does not move without elapsed time', () => {
    expect(easePointToward({ x: 5, y: 5 }, { x: 100, y: 0 }, 0, 60)).toEqual({ x: 5, y: 5 })
  })
})

describe('consumeWheelSteps', () => {
  it('turns one mouse notch up into one zoom-in step', () => {
    expect(consumeWheelSteps(0, -100)).toEqual({ steps: 1, carry: 0 })
    expect(consumeWheelSteps(0, 100)).toEqual({ steps: -1, carry: 0 })
  })

  it('accumulates small trackpad deltas before stepping', () => {
    let state = consumeWheelSteps(0, -40)
    expect(state.steps).toBe(0)
    state = consumeWheelSteps(state.carry, -40)
    expect(state.steps).toBe(0)
    state = consumeWheelSteps(state.carry, -40)
    expect(state.steps).toBe(1)
    expect(state.carry).toBeCloseTo(-20)
  })

  it('scales line-mode deltas to pixels', () => {
    // 3 lines = 99px: just short of a notch.
    expect(consumeWheelSteps(0, -3, 1).steps).toBe(0)
    expect(consumeWheelSteps(0, -4, 1).steps).toBe(1)
  })

  it('ignores non-finite deltas', () => {
    expect(consumeWheelSteps(30, Number.NaN)).toEqual({ steps: 0, carry: 30 })
  })
})

describe('zoomKeyIntent', () => {
  it('passes every key through when zoom is off', () => {
    expect(zoomKeyIntent(key('Escape'), { phase: 'off' })).toBe('pass')
    expect(zoomKeyIntent(key('w'), { phase: 'off' })).toBe('pass')
  })

  it('pans: Esc exits, zoom keys zoom, everything else is swallowed', () => {
    const pan = { phase: 'pan' as const }
    expect(zoomKeyIntent(key('Escape'), pan)).toBe('exit')
    expect(zoomKeyIntent(key('ArrowUp'), pan)).toBe('zoomIn')
    expect(zoomKeyIntent(key('+'), pan)).toBe('zoomIn')
    expect(zoomKeyIntent(key('='), pan)).toBe('zoomIn')
    expect(zoomKeyIntent(key('ArrowDown'), pan)).toBe('zoomOut')
    expect(zoomKeyIntent(key('-'), pan)).toBe('zoomOut')
    expect(zoomKeyIntent(key('1'), pan)).toBe('block')
    expect(zoomKeyIntent(key('z', { ctrlKey: true }), pan)).toBe('block')
    // Space opens the toolbar over the magnified view, but draws nothing.
    expect(zoomKeyIntent(key(' '), pan)).toBe('pass')
  })

  it('turns a tool key while panning into "freeze the view, then use that tool"', () => {
    expect(zoomKeyIntent(key('3'), { phase: 'pan', toolKey: 'other' })).toBe('lockAndPass')
    expect(zoomKeyIntent(key('1'), { phase: 'pan', toolKey: 'current' })).toBe('lock')
    expect(zoomKeyIntent(key('3', { ctrlKey: true }), { phase: 'pan', toolKey: 'other' })).toBe('block')
    expect(zoomKeyIntent(key('q'), { phase: 'pan', toolKey: null })).toBe('block')
    // Once drawing, tool keys are ordinary shortcuts.
    expect(zoomKeyIntent(key('3'), { phase: 'draw', toolKey: 'other' })).toBe('pass')
  })

  it('copies the magnified view with Mod+C while panning', () => {
    const pan = { phase: 'pan' as const }
    expect(zoomKeyIntent(key('c', { ctrlKey: true }), pan)).toBe('copy')
    expect(zoomKeyIntent(key('C', { metaKey: true }), pan)).toBe('copy')
    expect(zoomKeyIntent(key('c'), pan)).toBe('block')
    expect(zoomKeyIntent(key('c', { ctrlKey: true, altKey: true }), pan)).toBe('block')
  })

  it('draws: normal keys work, but whiteboard and click-through stay blocked', () => {
    const draw = { phase: 'draw' as const }
    expect(zoomKeyIntent(key('1'), draw)).toBe('pass')
    expect(zoomKeyIntent(key('ArrowUp'), draw)).toBe('pass')
    expect(zoomKeyIntent(key('z', { ctrlKey: true }), draw)).toBe('pass')
    expect(zoomKeyIntent(key('w'), draw)).toBe('block')
    expect(zoomKeyIntent(key('W'), draw)).toBe('block')
    expect(zoomKeyIntent(key('x'), draw)).toBe('block')
    expect(zoomKeyIntent({ ...key('`'), code: 'Backquote' }, draw)).toBe('block')
    // A dead key there is not the click-through alias, so it passes like any other key.
    expect(zoomKeyIntent({ ...key('Dead'), code: 'Backquote' }, draw)).toBe('pass')
    // Space may open the toolbar popup over the magnified view on purpose.
    expect(zoomKeyIntent(key(' '), draw)).toBe('pass')
    // Modifier chords (e.g. Ctrl+X) are not the whiteboard / click-through keys.
    expect(zoomKeyIntent(key('x', { ctrlKey: true }), draw)).toBe('pass')
  })

  it('unwinds Esc one level at a time: local UI, then panning, then exit', () => {
    expect(zoomKeyIntent(key('Escape'), { phase: 'draw', localEscape: true })).toBe('pass')
    expect(zoomKeyIntent(key('Escape'), { phase: 'draw', localEscape: false })).toBe('resumePan')
    // Panning has no local UI, so Esc always exits there.
    expect(zoomKeyIntent(key('Escape'), { phase: 'pan', localEscape: true })).toBe('exit')
  })
})

describe('initialZoomLevel', () => {
  it('reuses the last level of this run', () => {
    expect(initialZoomLevel(3.5)).toBe(3.5)
    expect(initialZoomLevel(50)).toBe(ZOOM_MAX)
  })

  it('starts from the default when there is no useful last level', () => {
    expect(initialZoomLevel(null)).toBe(ZOOM_INITIAL)
    expect(initialZoomLevel(undefined)).toBe(ZOOM_INITIAL)
    expect(initialZoomLevel(Number.NaN)).toBe(ZOOM_INITIAL)
    // 1x would look like the shortcut did nothing.
    expect(initialZoomLevel(ZOOM_MIN)).toBe(ZOOM_INITIAL)
  })
})

describe('formatZoomLevel', () => {
  it('shows one decimal without a trailing .0', () => {
    expect(formatZoomLevel(2)).toBe('2')
    expect(formatZoomLevel(2 * ZOOM_STEP)).toBe('2.5')
    expect(formatZoomLevel(2.44)).toBe('2.4')
    expect(formatZoomLevel(99)).toBe(String(ZOOM_MAX))
  })
})

describe('zoomLimitHit', () => {
  it('reports the end of the range only when a step had no effect', () => {
    expect(zoomLimitHit(ZOOM_MAX, ZOOM_MAX, 1)).toBe('max')
    expect(zoomLimitHit(ZOOM_MIN, ZOOM_MIN, -1)).toBe('min')
    expect(zoomLimitHit(4, 5, 1)).toBeNull()
    // Zooming out from the top is not a limit.
    expect(zoomLimitHit(ZOOM_MAX, ZOOM_MAX / ZOOM_STEP, -1)).toBeNull()
  })
})

describe('viewRectToSourcePixels', () => {
  it('scales the visible rect into a device-pixel source', () => {
    const rect = zoomSourceRect({ x: 960, y: 540 }, viewport, 4)
    expect(viewRectToSourcePixels(rect, viewport, { width: 3840, height: 2160 })).toEqual({
      x: rect.x * 2,
      y: rect.y * 2,
      width: rect.width * 2,
      height: rect.height * 2,
    })
  })

  it('maps the whole screen at 1x to the whole source', () => {
    const rect = zoomSourceRect({ x: 0, y: 0 }, viewport, 1)
    expect(viewRectToSourcePixels(rect, viewport, { width: 2880, height: 1620 })).toEqual({
      x: 0,
      y: 0,
      width: 2880,
      height: 1620,
    })
  })

  it('yields an empty rect for an empty viewport instead of dividing by zero', () => {
    const rect = { x: 1, y: 1, width: 1, height: 1 }
    expect(viewRectToSourcePixels(rect, { width: 0, height: 0 }, { width: 10, height: 10 })).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    })
  })
})

describe('normalizeZoomRestoreMode', () => {
  it('keeps known overlay modes', () => {
    for (const mode of ['hidden', 'drawing', 'penetration', 'preserved'] as const) {
      expect(normalizeZoomRestoreMode(mode)).toBe(mode)
    }
  })

  it('falls back to staying in the drawing session', () => {
    expect(normalizeZoomRestoreMode(undefined)).toBe('drawing')
    expect(normalizeZoomRestoreMode('whiteboard')).toBe('drawing')
    expect(normalizeZoomRestoreMode(3)).toBe('drawing')
  })
})

describe('captureFrameHeaders', () => {
  it('carries the frame size the Rust side validates the raw body against', () => {
    expect(captureFrameHeaders(3840, 2160)).toEqual({
      [CAPTURE_FRAME_WIDTH_HEADER]: '3840',
      [CAPTURE_FRAME_HEIGHT_HEADER]: '2160',
    })
  })

  it('never sends fractional or negative sizes', () => {
    expect(captureFrameHeaders(100.7, -4)).toEqual({
      [CAPTURE_FRAME_WIDTH_HEADER]: '100',
      [CAPTURE_FRAME_HEIGHT_HEADER]: '0',
    })
  })
})

describe('parseZoomFrame', () => {
  it('reads dimensions and pixels from an ArrayBuffer body', () => {
    const bytes = frameBytes(2, 3)
    const frame = parseZoomFrame(bytes.buffer)
    expect(frame?.width).toBe(2)
    expect(frame?.height).toBe(3)
    expect(frame?.pixels.length).toBe(24)
    expect(frame?.pixels[5]).toBe(5)
  })

  it('accepts typed-array views and plain number arrays', () => {
    const bytes = frameBytes(1, 1)
    expect(parseZoomFrame(bytes)?.pixels.length).toBe(4)
    expect(parseZoomFrame(Array.from(bytes))?.width).toBe(1)
  })

  it('honours the byte offset of a view into a larger buffer', () => {
    const inner = frameBytes(1, 1)
    const outer = new Uint8Array(inner.length + 5)
    outer.set(inner, 5)
    const frame = parseZoomFrame(outer.subarray(5))
    expect(frame?.width).toBe(1)
    expect(Array.from(frame!.pixels)).toEqual([0, 1, 2, 3])
  })

  it('rejects empty, truncated and zero-sized frames', () => {
    expect(parseZoomFrame(null)).toBeNull()
    expect(parseZoomFrame(new Uint8Array(4))).toBeNull()
    expect(parseZoomFrame(frameBytes(2, 2, 15))).toBeNull()
    expect(parseZoomFrame(frameBytes(0, 2, 0))).toBeNull()
  })
})
