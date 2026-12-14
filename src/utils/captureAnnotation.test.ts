import { describe, expect, it } from 'vitest'
import {
  CAPTURE_TOOL_DEFS,
  CAPTURE_WIDTH_PRESETS,
  captureFileName,
  computeCaptureBarLayout,
  nearestCaptureWidthIndex,
  resolveCaptureKeyAction,
  shouldShowCaptureSubBar,
  type CaptureKeyContext,
} from './captureAnnotation'

function keyCtx(overrides: Partial<CaptureKeyContext> = {}): CaptureKeyContext {
  return {
    key: '',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    isMac: false,
    hasSelection: true,
    isTextEditing: false,
    activeTool: null,
    hasSelectedObjects: false,
    ...overrides,
  }
}

describe('captureAnnotation', () => {
  it('exposes the expected tool palette in ergonomic screenshot order', () => {
    const ids = CAPTURE_TOOL_DEFS.map((t) => t.id)
    expect(ids).toEqual(['rect', 'ellipse', 'arrow', 'pen', 'highlighter', 'text', 'stamp', 'mosaic', 'select'])
  })

  it('shows the secondary bar only when the active tool accepts color or width', () => {
    expect(shouldShowCaptureSubBar(null)).toBe(false)
    expect(shouldShowCaptureSubBar('mosaic')).toBe(false)
    expect(shouldShowCaptureSubBar('select', false)).toBe(false)
    expect(shouldShowCaptureSubBar('select', true)).toBe(true)
    expect(shouldShowCaptureSubBar('rect')).toBe(true)
    expect(shouldShowCaptureSubBar('pen')).toBe(true)
    expect(shouldShowCaptureSubBar('highlighter')).toBe(true)
    expect(shouldShowCaptureSubBar('text')).toBe(true)
    expect(shouldShowCaptureSubBar('stamp')).toBe(true)
  })

  it('snaps arbitrary widths to the closest compact preset index', () => {
    expect(nearestCaptureWidthIndex(CAPTURE_WIDTH_PRESETS[0].value)).toBe(0)
    expect(nearestCaptureWidthIndex(CAPTURE_WIDTH_PRESETS[1].value)).toBe(1)
    expect(nearestCaptureWidthIndex(CAPTURE_WIDTH_PRESETS[2].value)).toBe(2)
    expect(nearestCaptureWidthIndex(1.15)).toBe(0)
    expect(nearestCaptureWidthIndex(9.2)).toBe(2)
  })

  it('formats capture filenames with local timestamp matching Rust validation', () => {
    const name = captureFileName(new Date(2026, 11, 14, 9, 5, 7))
    expect(name).toBe('MarkerOn-20261214-090507.png')
  })

  describe('computeCaptureBarLayout', () => {
    it('places the bar and sub-bar below the selection when space allows', () => {
      const layout = computeCaptureBarLayout({
        selection: { x: 300, y: 100, width: 400, height: 200 },
        viewportWidth: 1280,
        viewportHeight: 800,
        mainWidth: 560,
        hasSubBar: true,
      })
      expect(layout.top).toBe(308)
      expect(layout.subBarAbove).toBe(false)
      expect(layout.offsetX).toBe(500 - 640)
    })

    it('flips both bars above the selection when the bottom edge would clip', () => {
      const layout = computeCaptureBarLayout({
        selection: { x: 300, y: 550, width: 400, height: 200 },
        viewportWidth: 1280,
        viewportHeight: 800,
        mainWidth: 560,
        mainHeight: 46,
        subHeight: 40,
        hasSubBar: true,
      })
      expect(layout.subBarAbove).toBe(true)
      expect(layout.top).toBe(550 - 8 - (46 + 6 + 40))
    })

    it('tucks the bars inside the selection for full-screen captures', () => {
      const layout = computeCaptureBarLayout({
        selection: { x: 0, y: 0, width: 1280, height: 800 },
        viewportWidth: 1280,
        viewportHeight: 800,
        mainWidth: 560,
        mainHeight: 46,
        subHeight: 40,
        hasSubBar: true,
      })
      expect(layout.subBarAbove).toBe(true)
      expect(layout.top).toBe(800 - (46 + 6 + 40) - 8)
    })

    it('clamps horizontal offset so wide bars stay inside narrow edges', () => {
      const leftEdge = computeCaptureBarLayout({
        selection: { x: 0, y: 100, width: 80, height: 80 },
        viewportWidth: 1280,
        viewportHeight: 800,
        mainWidth: 600,
        hasSubBar: false,
      })
      expect(leftEdge.offsetX + 640 - 300).toBeGreaterThanOrEqual(8)

      const rightEdge = computeCaptureBarLayout({
        selection: { x: 1200, y: 100, width: 80, height: 80 },
        viewportWidth: 1280,
        viewportHeight: 800,
        mainWidth: 600,
        hasSubBar: false,
      })
      expect(rightEdge.offsetX + 640 + 300).toBeLessThanOrEqual(1272)
    })
  })

  describe('resolveCaptureKeyAction', () => {
    it('peels back Escape layers: text editor -> selected objects -> capture cancel', () => {
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Escape', isTextEditing: true }))).toEqual({ type: 'cancelText' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Escape', hasSelectedObjects: true }))).toEqual({
        type: 'clearSelectedObjects',
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Escape' }))).toEqual({ type: 'cancelCapture' })
    })

    it('keeps non-Escape keys inside the text editor while typing', () => {
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Enter', isTextEditing: true }))).toEqual({ type: 'none' })
      expect(resolveCaptureKeyAction(keyCtx({ key: '1', isTextEditing: true }))).toEqual({ type: 'none' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 's', ctrlKey: true, isTextEditing: true }))).toEqual({
        type: 'none',
      })
    })

    it('maps Ctrl+S, Ctrl+C, Enter, Undo, Redo, and Delete', () => {
      expect(resolveCaptureKeyAction(keyCtx({ key: 's', ctrlKey: true }))).toEqual({ type: 'save' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 's', metaKey: true, isMac: true }))).toEqual({ type: 'save' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'c', ctrlKey: true }))).toEqual({ type: 'copy' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Enter' }))).toEqual({ type: 'copy' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'z', ctrlKey: true }))).toEqual({ type: 'undo' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'z', ctrlKey: true, shiftKey: true }))).toEqual({ type: 'redo' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'y', ctrlKey: true }))).toEqual({ type: 'redo' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Delete', hasSelectedObjects: true }))).toEqual({
        type: 'deleteSelected',
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Delete', hasSelectedObjects: false }))).toEqual({ type: 'none' })
    })

    it('maps tool shortcuts and color/style shortcuts', () => {
      expect(resolveCaptureKeyAction(keyCtx({ key: 'v' }))).toEqual({ type: 'selectTool', tool: 'select' })
      expect(resolveCaptureKeyAction(keyCtx({ key: '2' }))).toEqual({ type: 'selectTool', tool: 'highlighter' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'm' }))).toEqual({ type: 'selectTool', tool: 'mosaic' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 't' }))).toEqual({ type: 'selectTool', tool: 'text' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'n' }))).toEqual({ type: 'selectTool', tool: 'stamp' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'q', activeTool: 'pen' }))).toEqual({
        type: 'stepColor',
        direction: -1,
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'e', activeTool: 'pen' }))).toEqual({
        type: 'stepColor',
        direction: 1,
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'f', activeTool: 'rect' }))).toEqual({
        type: 'cycleFill',
        direction: 1,
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'd', activeTool: 'arrow' }))).toEqual({
        type: 'cycleDash',
        direction: 1,
      })
    })
  })
})
