import { describe, expect, it } from 'vitest'
import {
  CAPTURE_TOOL_DEFS,
  CAPTURE_WIDTH_PRESETS,
  captureFileName,
  clampToolbarPosition,
  computeCaptureBarLayout,
  computeColorPickerPosition,
  getCaptureToolMemory,
  nearestCaptureWidthIndex,
  recordCaptureRecentColor,
  resetCaptureToolMemory,
  resolveCaptureKeyAction,
  shouldShowCaptureSubBar,
  updateCaptureToolMemory,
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

  it('shows the secondary bar when the active tool has width, grain, style, or color controls', () => {
    expect(shouldShowCaptureSubBar(null)).toBe(false)
    expect(shouldShowCaptureSubBar('mosaic')).toBe(true)
    expect(shouldShowCaptureSubBar('select', false)).toBe(false)
    expect(shouldShowCaptureSubBar('select', true)).toBe(true)
    expect(shouldShowCaptureSubBar('rect')).toBe(true)
    expect(shouldShowCaptureSubBar('pen')).toBe(true)
    expect(shouldShowCaptureSubBar('highlighter')).toBe(true)
    expect(shouldShowCaptureSubBar('text')).toBe(true)
    expect(shouldShowCaptureSubBar('stamp')).toBe(true)
  })

  it('tracks independent capture tool memory and recent colors across sessions', () => {
    resetCaptureToolMemory()
    expect(getCaptureToolMemory().color).toBeNull()
    expect(getCaptureToolMemory().mosaicGrain).toBe('medium')

    updateCaptureToolMemory({ color: '#007AFF', shapeFill: 1, shapeBorderless: true, mosaicGrain: 'coarse' })
    recordCaptureRecentColor('#007aff')
    recordCaptureRecentColor('#34C759')
    recordCaptureRecentColor('#007AFF')

    expect(getCaptureToolMemory().color).toBe('#007AFF')
    expect(getCaptureToolMemory().shapeFill).toBe(1)
    expect(getCaptureToolMemory().shapeBorderless).toBe(true)
    expect(getCaptureToolMemory().mosaicGrain).toBe('coarse')
    expect(getCaptureToolMemory().recentColors).toEqual(['#007AFF', '#34C759'])

    resetCaptureToolMemory()
    expect(getCaptureToolMemory().color).toBeNull()
    expect(getCaptureToolMemory().recentColors).toEqual([])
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

    it('flips and clamps the color picker popover inside viewport bounds', () => {
      // Near bottom edge: flips above the sub-bar instead of clipping off-screen.
      const bottom = computeColorPickerPosition({
        anchorRect: { x: 400, y: 680, width: 320, height: 40 },
        panelWidth: 236,
        panelHeight: 280,
        viewportWidth: 1280,
        viewportHeight: 800,
      })
      expect(bottom.top).toBe(680 - 8 - 280)
      expect(bottom.left).toBe(400 + 320 - 236)

      // Near left edge: clamps left >= gap.
      const left = computeColorPickerPosition({
        anchorRect: { x: 10, y: 100, width: 100, height: 40 },
        panelWidth: 236,
        panelHeight: 280,
        viewportWidth: 1280,
        viewportHeight: 800,
      })
      expect(left.left).toBe(8)
      expect(left.top).toBe(148)
    })

    it('clamps manually dragged toolbar coordinates inside the viewport', () => {
      expect(
        clampToolbarPosition({
          x: -50,
          y: 900,
          width: 560,
          height: 92,
          viewportWidth: 1280,
          viewportHeight: 800,
        }),
      ).toEqual({ x: 8, y: 700 })
    })
  })

  describe('resolveCaptureKeyAction', () => {
    it('peels back Escape layers: text editor -> color picker -> eyedropper -> selected objects -> capture cancel', () => {
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Escape', isTextEditing: true }))).toEqual({ type: 'cancelText' })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Escape', isColorPickerOpen: true }))).toEqual({
        type: 'cancelColorPicker',
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'Escape', eyedropperActive: true }))).toEqual({
        type: 'cancelEyedropper',
      })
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
      expect(resolveCaptureKeyAction(keyCtx({ key: 'N', shiftKey: true }))).toEqual({ type: 'resetStamp' })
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
      expect(resolveCaptureKeyAction(keyCtx({ key: 'b', activeTool: 'rect' }))).toEqual({
        type: 'toggleBorderless',
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'i', activeTool: 'rect' }))).toEqual({
        type: 'toggleEyedropper',
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'i', activeTool: 'mosaic' }))).toEqual({
        type: 'none',
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'i', activeTool: 'rect', eyedropperActive: true }))).toEqual({
        type: 'cancelEyedropper',
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'c', activeTool: 'rect', eyedropperActive: true }))).toEqual({
        type: 'copyEyedropperColor',
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'd', ctrlKey: true, hasSelectedObjects: true }))).toEqual({
        type: 'duplicateSelected',
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'ArrowUp', hasSelectedObjects: true }))).toEqual({
        type: 'nudgeSelected',
        dx: 0,
        dy: -1,
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'ArrowRight', shiftKey: true, hasSelectedObjects: true }))).toEqual({
        type: 'nudgeSelected',
        dx: 10,
        dy: 0,
      })
      expect(resolveCaptureKeyAction(keyCtx({ key: 'd', activeTool: 'arrow' }))).toEqual({
        type: 'cycleDash',
        direction: 1,
      })
    })
  })
})
