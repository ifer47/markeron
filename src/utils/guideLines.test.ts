import { describe, expect, it } from 'vitest'
import type { Tool } from '../composables/drawingTypes'
import { shouldShowGuideLines, snapToDevicePixel, type GuideLineState } from './guideLines'

function state(overrides: Partial<GuideLineState> = {}): GuideLineState {
  return { enabled: true, tool: 'line', reshapeHandle: null, textBoxOpen: false, suppressed: false, ...overrides }
}

describe('shouldShowGuideLines', () => {
  it('stays hidden while the setting is off', () => {
    expect(shouldShowGuideLines(state({ enabled: false }))).toBe(false)
    expect(shouldShowGuideLines(state({ enabled: false, reshapeHandle: 'p1' }))).toBe(false)
  })

  it('shows for tools that place a point', () => {
    for (const tool of ['line', 'arrow', 'rect', 'ellipse', 'stamp', 'text'] as Tool[]) {
      expect(shouldShowGuideLines(state({ tool })), tool).toBe(true)
    }
  })

  it('stays hidden for freehand, laser, eraser and plain select', () => {
    for (const tool of ['pen', 'highlighter', 'laser', 'eraser', 'select'] as Tool[]) {
      expect(shouldShowGuideLines(state({ tool })), tool).toBe(false)
    }
  })

  it('shows while dragging an endpoint, bend or corner handle', () => {
    for (const handle of ['p0', 'p1', 'bend', 'tl', 'tr', 'br', 'bl'] as const) {
      expect(shouldShowGuideLines(state({ tool: 'select', reshapeHandle: handle })), handle).toBe(true)
    }
  })

  it('stays hidden while rotating, since the pointer is not a placed point', () => {
    expect(shouldShowGuideLines(state({ tool: 'select', reshapeHandle: 'rotate' }))).toBe(false)
  })

  it('hides while a text box is being edited', () => {
    expect(shouldShowGuideLines(state({ tool: 'text', textBoxOpen: true }))).toBe(false)
  })

  it('hides whenever the drawing cursor is suppressed', () => {
    expect(shouldShowGuideLines(state({ suppressed: true }))).toBe(false)
    expect(shouldShowGuideLines(state({ tool: 'select', reshapeHandle: 'p1', suppressed: true }))).toBe(false)
  })
})

describe('snapToDevicePixel', () => {
  it('floors to whole device pixels', () => {
    expect(snapToDevicePixel(10.7, 1)).toBe(10)
    expect(snapToDevicePixel(10.7, 2)).toBe(10.5)
    expect(snapToDevicePixel(10.2, 1.5)).toBeCloseTo(10)
  })

  it('treats an invalid ratio as 1', () => {
    expect(snapToDevicePixel(3.9, 0)).toBe(3)
    expect(snapToDevicePixel(3.9, Number.NaN)).toBe(3)
  })
})
