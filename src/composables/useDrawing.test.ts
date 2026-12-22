/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ref, type Ref } from 'vue'
import { useDrawing } from './useDrawing'
import type { DrawAction, Point } from './drawingTypes'
import { setInkTaperEnabled } from '../constants/sweptStylus'
import type { MosaicRect } from '../utils/mosaic'

function createMockCanvas(): HTMLCanvasElement {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    stroke: vi.fn(),
    fill: vi.fn(),
    rect: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    clip: vi.fn(),
    quadraticCurveTo: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    setTransform: vi.fn(),
    setLineDash: vi.fn(),
    getLineDash: vi.fn(() => []),
    strokeRect: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    measureText: vi.fn(() => ({ width: 50 })),
    canvas: null as unknown as HTMLCanvasElement,
    globalCompositeOperation: 'source-over',
    globalAlpha: 1,
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textBaseline: 'alphabetic',
    miterLimit: 10,
    imageSmoothingEnabled: true,
  }

  const canvas = {
    width: 1920,
    height: 1080,
    style: { width: '1920px', height: '1080px' },
    getContext: vi.fn(() => ctx),
  } as unknown as HTMLCanvasElement

  ctx.canvas = canvas
  return canvas
}

function setup(options?: Parameters<typeof useDrawing>[2]) {
  const historyCanvas = createMockCanvas()
  const previewCanvas = createMockCanvas()
  const historyRef = ref(historyCanvas) as Ref<HTMLCanvasElement | null>
  const previewRef = ref(previewCanvas) as Ref<HTMLCanvasElement | null>

  const drawing = useDrawing(historyRef, previewRef, options)
  return { drawing, previewCanvas, historyCanvas }
}

// Mock requestAnimationFrame / cancelAnimationFrame for render scheduling
const syncRequestAnimationFrame = (cb: () => void) => {
  cb()
  return 1
}
vi.stubGlobal('requestAnimationFrame', syncRequestAnimationFrame)
vi.stubGlobal('cancelAnimationFrame', vi.fn())
vi.stubGlobal(
  'document',
  Object.assign(globalThis.document ?? {}, {
    createElement: vi.fn(() => createMockCanvas()),
  }),
)

describe('useDrawing', () => {
  let drawing: ReturnType<typeof setup>['drawing']
  let previewCanvas: HTMLCanvasElement

  beforeEach(() => {
    ;({ drawing, previewCanvas } = setup())
  })

  afterEach(() => {
    drawing.destroy()
    vi.useRealTimers()
  })

  describe('initial state', () => {
    it('starts with default tool as pen', () => {
      expect(drawing.currentTool.value).toBe('pen')
    })

    it('starts with default color as red', () => {
      expect(drawing.currentColor.value).toBe('#FF0000')
    })

    it('starts with the middle line width preset of 3.25', () => {
      expect(drawing.lineWidth.value).toBe(3.25)
    })

    it('applies persisted line widths per group', () => {
      drawing.setLineWidths({ stroke: 8, highlighter: 5, eraser: 2, text: 1 })
      drawing.currentTool.value = 'pen'
      expect(drawing.lineWidth.value).toBe(7.09)
      drawing.currentTool.value = 'highlighter'
      expect(drawing.lineWidth.value).toBe(5.47)
      drawing.currentTool.value = 'eraser'
      expect(drawing.lineWidth.value).toBe(1.93)
      drawing.currentTool.value = 'text'
      expect(drawing.lineWidth.value).toBe(1.15)
    })

    it('shares stroke width across pen and shapes; eraser is independent', () => {
      drawing.currentTool.value = 'pen'
      drawing.lineWidth.value = 9.2
      drawing.currentTool.value = 'arrow'
      expect(drawing.lineWidth.value).toBe(9.2)
      drawing.currentTool.value = 'rect'
      expect(drawing.lineWidth.value).toBe(9.2)
      drawing.currentTool.value = 'highlighter'
      expect(drawing.lineWidth.value).toBe(3.25)
      drawing.currentTool.value = 'eraser'
      expect(drawing.lineWidth.value).toBe(3.25)
      drawing.lineWidth.value = 2.51
      drawing.currentTool.value = 'pen'
      expect(drawing.lineWidth.value).toBe(9.2)
      drawing.currentTool.value = 'eraser'
      expect(drawing.lineWidth.value).toBe(2.51)
    })

    it('starts not drawing', () => {
      expect(drawing.isDrawing.value).toBe(false)
    })
  })

  describe('startDraw / draw / endDraw', () => {
    it('sets isDrawing to true on startDraw', () => {
      drawing.startDraw({ x: 100, y: 100 })
      expect(drawing.isDrawing.value).toBe(true)
    })

    it('records pointerType for pressure vs uniform ink', () => {
      drawing.startDraw({ x: 10, y: 10, pointerType: 'pen' })
      expect(drawing.getActiveStrokePointerType()).toBe('pen')
      drawing.cancelDraw()

      drawing.startDraw({ x: 10, y: 10 })
      expect(drawing.getActiveStrokePointerType()).toBe('mouse')
      drawing.cancelDraw()
    })

    it('adds action to history after endDraw', () => {
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 20, y: 20 })
      drawing.draw({ x: 30, y: 30 })
      drawing.endDraw()

      expect(drawing.isDrawing.value).toBe(false)
      // After endDraw, undo should be able to remove the action
      drawing.undo()
      // After undoing a single action, redo stack is non-empty
      drawing.redo()
    })

    it('draws with the current tool and color', () => {
      drawing.currentTool.value = 'arrow'
      drawing.currentColor.value = '#007AFF'
      drawing.lineWidth.value = 5

      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 50, y: 50 })
      drawing.endDraw()

      // Verify undo works (action was recorded correctly)
      drawing.undo()
      drawing.redo()
    })

    it('keeps the arrowhead on the press point when arrow direction is reversed', () => {
      drawing.setReverseArrowDirection(true)
      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 60, y: 10 })
      drawing.draw({ x: 100, y: 3 }, true)
      drawing.endDraw()

      // Stored order stays [tail, head]: the head is the press point, and Shift
      // snapping pivots around it rather than around the moving tail.
      const action = drawing.findActionAt({ x: 50, y: 0 })!.action
      expect(action.points).toHaveLength(2)
      expect(action.points[1]).toMatchObject({ x: 0, y: 0 })
      expect(action.points[0].x).toBeCloseTo(Math.hypot(100, 3))
      expect(action.points[0].y).toBeCloseTo(0)
    })

    it('draws arrows tail-first by default and leaves lines unaffected by the reverse setting', () => {
      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 50, y: 0 })!.action.points).toMatchObject([
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ])

      drawing.setReverseArrowDirection(true)
      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 0, y: 50 })
      drawing.draw({ x: 100, y: 50 })
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 50, y: 50 })!.action.points).toMatchObject([
        { x: 0, y: 50 },
        { x: 100, y: 50 },
      ])
    })

    it('records dash style on dashable tools and ignores it for highlighter', () => {
      drawing.setShapeDashStyle('dashed')

      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 50, y: 0 })!.action.dashStyle).toBe('dashed')

      drawing.setShapeDashStyle('dotted')
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 20 })
      drawing.draw({ x: 40, y: 20 })
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 20, y: 20 })!.action.dashStyle).toBe('dotted')

      drawing.currentTool.value = 'highlighter'
      drawing.startDraw({ x: 0, y: 40 })
      drawing.draw({ x: 40, y: 40 })
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 20, y: 40 })!.action.dashStyle).toBeUndefined()
    })

    it('can change dash style mid-gesture on a shape', () => {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 40, y: 30 })
      drawing.setShapeDashStyle('dotted')
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 10, y: 10 })!.action.dashStyle).toBe('dotted')
    })

    it('draws a perfect circle from the press point as center', () => {
      drawing.currentTool.value = 'ellipse'
      drawing.startDraw({ x: 100, y: 80 })
      drawing.draw({ x: 130, y: 80 }, true)
      drawing.endDraw()

      const action = drawing.findActionAt({ x: 130, y: 80 })!.action
      expect(action.points[0]).toMatchObject({ x: 70, y: 50 })
      expect(action.points[1]).toMatchObject({ x: 130, y: 110 })
      expect(action.ellipseHit).toMatchObject({ cx: 100, cy: 80, rx: 30, ry: 30 })
    })

    it('restores corner-drag ellipse when leaving perfect mode mid-gesture', () => {
      drawing.currentTool.value = 'ellipse'
      drawing.startDraw({ x: 100, y: 100 })
      drawing.draw({ x: 140, y: 100 }, true)
      drawing.draw({ x: 160, y: 140 }, false)
      drawing.endDraw()

      // Rightmost point of the free ellipse from (100,100)–(160,140).
      const action = drawing.findActionAt({ x: 160, y: 120 })!.action
      expect(action.points[0]).toMatchObject({ x: 100, y: 100 })
      expect(action.points[1]).toMatchObject({ x: 160, y: 140 })
    })

    it('keeps perfect squares corner-anchored', () => {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 50, y: 30 }, true)
      drawing.endDraw()

      const action = drawing.findActionAt({ x: 10, y: 10 })!.action
      expect(action.points[0]).toMatchObject({ x: 10, y: 10 })
      expect(action.points[1]).toMatchObject({ x: 50, y: 50 })
    })

    it('cancelDraw discards in-progress stroke without adding to history', () => {
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 20, y: 20 })
      drawing.cancelDraw()

      expect(drawing.isDrawing.value).toBe(false)
      expect(drawing.canUndo.value).toBe(false)
    })

    it('locks pen stroke to a line after holding still for 500ms, then previews by dragging', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0, pressure: 0.4 })
      for (let i = 1; i <= 10; i++) {
        drawing.draw({ x: i * 10, y: (i % 2) * 0.2, pressure: 0.5 })
      }
      expect(drawing.isStrokeLineLocked()).toBe(false)
      expect(drawing.getActiveStrokePointCount()).toBeGreaterThan(2)

      vi.advanceTimersByTime(500)
      expect(drawing.isStrokeLineLocked()).toBe(true)
      expect(drawing.getActiveStrokePointCount()).toBe(2)

      drawing.draw({ x: 200, y: 50, pressure: 0.9 })
      expect(drawing.getActiveStrokePointCount()).toBe(2)
      const tip = drawing.getActiveStrokeFirstPoint()
      expect(tip).toEqual({ x: 0, y: 0 })

      drawing.endDraw()
      const hit = drawing.findActionAt({ x: 100, y: 25 })
      expect(hit).toBeTruthy()
      expect(hit!.action.points).toHaveLength(2)
      // 线宽在锁定瞬间冻结：拖动笔尖不再用瞬时压感重刷整条线。
      expect(hit!.action.points[0]).toMatchObject({ x: 0, y: 0 })
      expect(hit!.action.points[1]).toMatchObject({ x: 200, y: 50 })
      expect(hit!.action.points[0].pressure).toBeCloseTo(0.5, 5)
      expect(hit!.action.points[0].pressure).toBe(hit!.action.points[1].pressure)
      expect(drawing.isStrokeLineLocked()).toBe(false)
      vi.useRealTimers()
    })

    it('keeps the locked line width when the tip drags with a light pressure', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0, pressure: 0.5, pointerType: 'pen' })
      for (let i = 1; i <= 10; i++) {
        drawing.draw({ x: i * 10, y: 0, pressure: 0.5, pointerType: 'pen' })
      }
      vi.advanceTimersByTime(500)
      expect(drawing.isStrokeLineLocked()).toBe(true)

      // 抬笔/轻触的低压感不能把整条线拉成发丝线
      for (let i = 0; i < 5; i++) {
        drawing.draw({ x: 140 + i * 10, y: 0, pressure: 0.05, pointerType: 'pen' })
      }
      drawing.endDraw()

      const hit = drawing.findActionAt({ x: 70, y: 0 })
      expect(hit).toBeTruthy()
      expect(hit!.action.points[0].pressure).toBeCloseTo(0.5, 5)
      expect(hit!.action.points[1].pressure).toBeCloseTo(0.5, 5)
      vi.useRealTimers()
    })

    it('equalizes start/end pressure when locking without further drag', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0, pressure: 0.4 })
      for (let i = 1; i <= 10; i++) {
        drawing.draw({ x: i * 10, y: 0, pressure: 0.5 })
      }
      drawing.draw({ x: 120, y: 0, pressure: 0.75 })
      vi.advanceTimersByTime(500)
      expect(drawing.isStrokeLineLocked()).toBe(true)

      drawing.endDraw()
      const hit = drawing.findActionAt({ x: 60, y: 0 })
      expect(hit).toBeTruthy()
      expect(hit!.action.points).toHaveLength(2)
      // 压感经过 EMA 滤波，不再等于原始采样值，但两端必须一致。
      expect(hit!.action.points[0].pressure).toBe(hit!.action.points[1].pressure)
      expect(hit!.action.points[0].pressure).toBeGreaterThan(0.5)
      vi.useRealTimers()
    })

    it('keeps one hold timer for a burst of 1000 moving samples', () => {
      const schedule = vi.spyOn(globalThis, 'setTimeout')
      try {
        drawing.currentTool.value = 'pen'
        drawing.startDraw({ x: 0, y: 0 })
        for (let i = 1; i <= 1000; i++) drawing.draw({ x: i, y: 0 })
        expect(schedule.mock.calls.filter(([, ms]) => ms === 500)).toHaveLength(1)
        drawing.endDraw()
      } finally {
        schedule.mockRestore()
      }
    })

    it('resets the line-lock timer when the pointer keeps moving', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 30, y: 0 })
      vi.advanceTimersByTime(300)
      drawing.draw({ x: 60, y: 0 })
      vi.advanceTimersByTime(300)
      expect(drawing.isStrokeLineLocked()).toBe(false)
      expect(drawing.getActiveStrokePointCount()).toBeGreaterThan(2)

      vi.advanceTimersByTime(500)
      expect(drawing.isStrokeLineLocked()).toBe(true)
      expect(drawing.getActiveStrokePointCount()).toBe(2)
      drawing.endDraw()
      vi.useRealTimers()
    })

    it('keeps freehand strokes when released before the still hold', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })
      for (let i = 1; i <= 20; i++) {
        drawing.draw({ x: i * 10, y: (i % 2) * 0.2 })
      }
      vi.advanceTimersByTime(400)
      drawing.endDraw()

      const hit = drawing.findActionAt({ x: 100, y: 0 })
      expect(hit).toBeTruthy()
      expect(hit!.action.points.length).toBeGreaterThan(2)
      vi.useRealTimers()
    })

    it('keeps a shallow curve freehand when the pen rests after drawing it', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      // A 100 × 30 arc: visibly a curve, yet the old arc-length test flattened it.
      const radius = (100 * 100) / (8 * 30) + 30 / 2
      const halfAngle = Math.asin(100 / (2 * radius))
      const centerY = 30 - radius
      drawing.startDraw({ x: 0, y: 0 })
      for (let i = 1; i <= 40; i++) {
        const angle = Math.PI / 2 + halfAngle - (2 * halfAngle * i) / 40
        drawing.draw({ x: 50 + radius * Math.cos(angle), y: centerY + radius * Math.sin(angle) })
      }
      vi.advanceTimersByTime(500)
      expect(drawing.isStrokeLineLocked()).toBe(false)
      drawing.endDraw()

      const hit = drawing.findActionAt({ x: 50, y: 30 })
      expect(hit).toBeTruthy()
      expect(hit!.action.points.length).toBeGreaterThan(2)
      vi.useRealTimers()
    })

    it('locks a gentle ~50° arc into a line when the pen rests', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      // A 100 × 10 arc is ~50° of bend, inside the deviation the lock allows.
      const radius = (100 * 100) / (8 * 10) + 10 / 2
      const halfAngle = Math.asin(100 / (2 * radius))
      const centerY = 10 - radius
      drawing.startDraw({ x: 0, y: 0 })
      for (let i = 1; i <= 40; i++) {
        const angle = Math.PI / 2 + halfAngle - (2 * halfAngle * i) / 40
        drawing.draw({ x: 50 + radius * Math.cos(angle), y: centerY + radius * Math.sin(angle) })
      }
      vi.advanceTimersByTime(500)
      expect(drawing.isStrokeLineLocked()).toBe(true)
      drawing.endDraw()

      const hit = drawing.findActionAt({ x: 50, y: 0 })
      expect(hit).toBeTruthy()
      expect(hit!.action.points).toHaveLength(2)
      vi.useRealTimers()
    })
  })

  describe('endpoint snapping (issue #124)', () => {
    function drawLine(ax: number, ay: number, bx: number, by: number, tool: 'line' | 'arrow' = 'line') {
      drawing.currentTool.value = tool
      drawing.startDraw({ x: ax, y: ay })
      drawing.draw({ x: bx, y: by })
      drawing.endDraw()
    }

    it('snaps both ends of a new line to existing endpoints and shows the snap anchor', () => {
      drawLine(100, 100, 300, 100)
      drawLine(500, 400, 700, 400)

      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 104, y: 96 })
      expect(drawing.snapAnchor.value).toEqual({ x: 100, y: 100 })
      drawing.draw({ x: 696, y: 404 })
      expect(drawing.snapAnchor.value).toEqual({ x: 700, y: 400 })
      drawing.endDraw()
      expect(drawing.snapAnchor.value).toBeNull()

      const line = drawing.findActionAt({ x: 400, y: 250 })!.action
      expect(line.points).toMatchObject([
        { x: 100, y: 100 },
        { x: 700, y: 400 },
      ])
    })

    it('leaves endpoints unsnapped outside the radius and clears the marker', () => {
      drawLine(100, 100, 300, 100)

      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 400, y: 200 })
      expect(drawing.snapAnchor.value).toBeNull()
      drawing.draw({ x: 314, y: 104 })
      expect(drawing.snapAnchor.value).toBeNull()
      drawing.endDraw()

      const arrow = drawing.findActionAt({ x: 357, y: 152 })!.action
      expect(arrow.points[1]).toMatchObject({ x: 314, y: 104 })
    })

    it('prefers an endpoint snap over Shift angle snapping', () => {
      drawLine(0, 0, 100, 0)

      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 0, y: 100 })
      drawing.draw({ x: 97, y: 4 }, true)
      expect(drawing.snapAnchor.value).toEqual({ x: 100, y: 0 })
      drawing.endDraw()

      const arrow = drawing.findActionAt({ x: 50, y: 50 })!.action
      expect(arrow.points[0]).toMatchObject({ x: 0, y: 100 })
      expect(arrow.points[1]).toMatchObject({ x: 100, y: 0 })
    })

    it('does not snap a dragged endpoint back onto the line own start anchor', () => {
      drawLine(100, 100, 300, 100)

      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 102, y: 101 })
      expect(drawing.snapAnchor.value).toEqual({ x: 100, y: 100 })
      drawing.draw({ x: 106, y: 102 })
      expect(drawing.snapAnchor.value).toBeNull()
      drawing.endDraw()

      const line = drawing.findActionAt({ x: 103, y: 101.5 })!.action
      expect(line.points).toMatchObject([
        { x: 100, y: 100 },
        { x: 106, y: 102 },
      ])
    })

    it('uses rect corners as snap targets', () => {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: 200, y: 200 })
      drawing.draw({ x: 260, y: 260 })
      drawing.endDraw()

      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 50, y: 50 })
      drawing.draw({ x: 203, y: 204 })
      drawing.endDraw()

      const arrow = drawing.findActionAt({ x: 100, y: 100 })!.action
      expect(arrow.points[1]).toMatchObject({ x: 200, y: 200 })
    })

    it('snaps both ends of a reversed arrow around its fixed head', () => {
      drawLine(100, 100, 300, 100)
      drawLine(400, 300, 500, 300)

      drawing.setReverseArrowDirection(true)
      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 103, y: 96 })
      expect(drawing.snapAnchor.value).toEqual({ x: 100, y: 100 })
      drawing.draw({ x: 404, y: 297 })
      expect(drawing.snapAnchor.value).toEqual({ x: 400, y: 300 })
      drawing.endDraw()

      const arrow = drawing.findActionAt({ x: 250, y: 200 })!.action
      expect(arrow.points).toMatchObject([
        { x: 400, y: 300 },
        { x: 100, y: 100 },
      ])
    })

    it('snaps a reshaped line endpoint to another stroke endpoint, even with Shift held', () => {
      drawLine(300, 300, 400, 300)
      drawLine(100, 100, 200, 100)
      const line = drawing.findActionAt({ x: 150, y: 100 })!.action

      drawing.setSelection([line])
      drawing.beginReshape(line, 'p1', { x: 200, y: 100 })
      drawing.updateReshape({ x: 396, y: 304 }, true)
      expect(drawing.snapAnchor.value).toEqual({ x: 400, y: 300 })
      drawing.endReshape()
      expect(drawing.snapAnchor.value).toBeNull()

      expect(line.points[0]).toMatchObject({ x: 100, y: 100 })
      expect(line.points[1]).toMatchObject({ x: 400, y: 300 })
    })

    it('does not snap a reshaped endpoint onto its own fixed endpoint', () => {
      drawLine(100, 100, 200, 100)
      const line = drawing.findActionAt({ x: 150, y: 100 })!.action

      drawing.setSelection([line])
      drawing.beginReshape(line, 'p1', { x: 200, y: 100 })
      drawing.updateReshape({ x: 104, y: 103 })
      expect(drawing.snapAnchor.value).toBeNull()
      drawing.endReshape()

      expect(line.points[1]).toMatchObject({ x: 104, y: 103 })
    })
  })

  describe('undo / redo', () => {
    it('undo removes the last drawn action', () => {
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()

      drawing.startDraw({ x: 20, y: 20 })
      drawing.draw({ x: 30, y: 30 })
      drawing.endDraw()

      drawing.undo()
      // After undo, redo should bring it back
      drawing.redo()
      drawing.undo()
      drawing.undo()
      // Both actions undone; redo twice to restore
      drawing.redo()
      drawing.redo()
    })

    it('undo does nothing when history is empty', () => {
      // Should not throw
      drawing.undo()
      drawing.undo()
      drawing.undo()
    })

    it('redo does nothing when redo stack is empty', () => {
      // Should not throw
      drawing.redo()
      drawing.redo()
    })

    it('canUndo and canRedo reflect stack state', () => {
      expect(drawing.canUndo.value).toBe(false)
      expect(drawing.canRedo.value).toBe(false)

      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()
      expect(drawing.canUndo.value).toBe(true)
      expect(drawing.canRedo.value).toBe(false)

      drawing.undo()
      expect(drawing.canUndo.value).toBe(false)
      expect(drawing.canRedo.value).toBe(true)
    })

    it('undo removes the drawn action from history', () => {
      drawing.startDraw({ x: 100, y: 100 })
      drawing.draw({ x: 150, y: 150 })
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 125, y: 125 })).not.toBeNull()

      drawing.undo()
      expect(drawing.findActionAt({ x: 125, y: 125 })).toBeNull()

      drawing.redo()
      expect(drawing.findActionAt({ x: 125, y: 125 })).not.toBeNull()
    })

    it('canClear reflects whether canvas has drawings', () => {
      expect(drawing.canClear.value).toBe(false)
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()
      expect(drawing.canClear.value).toBe(true)
      drawing.clearAll()
      expect(drawing.canClear.value).toBe(false)
    })

    it('new draw after undo clears redo stack', () => {
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()

      drawing.undo()

      // New action should clear redo
      drawing.startDraw({ x: 50, y: 50 })
      drawing.draw({ x: 60, y: 60 })
      drawing.endDraw()

      // Redo should do nothing now (stack cleared)
      drawing.redo()
      // Only the new action should be undoable
      drawing.undo()
    })

    it('supports multiple undo/redo cycles', () => {
      for (let i = 0; i < 5; i++) {
        drawing.startDraw({ x: i * 10, y: i * 10 })
        drawing.draw({ x: i * 10 + 5, y: i * 10 + 5 })
        drawing.endDraw()
      }

      // Undo all 5
      for (let i = 0; i < 5; i++) {
        drawing.undo()
      }

      // Redo all 5
      for (let i = 0; i < 5; i++) {
        drawing.redo()
      }

      // Undo 3, then draw new
      drawing.undo()
      drawing.undo()
      drawing.undo()

      drawing.startDraw({ x: 100, y: 100 })
      drawing.draw({ x: 110, y: 110 })
      drawing.endDraw()

      // Should only have 3 undoable actions now (2 original + 1 new)
      drawing.undo()
      drawing.undo()
      drawing.undo()
      // Should be empty now
      drawing.undo() // no-op
    })
  })

  describe('clearAll', () => {
    it('clears all drawn actions', () => {
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()

      drawing.startDraw({ x: 20, y: 20 })
      drawing.draw({ x: 30, y: 30 })
      drawing.endDraw()

      drawing.clearAll()

      // After clear, undo should restore everything
      drawing.undo()
    })

    it('clearAll when already empty is a no-op', () => {
      drawing.clearAll()
      // Should not throw
    })

    it('undo after clearAll restores all actions', () => {
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()

      drawing.startDraw({ x: 20, y: 20 })
      drawing.draw({ x: 30, y: 30 })
      drawing.endDraw()

      drawing.clearAll()
      drawing.undo()

      // Should be able to undo individual actions again
      drawing.undo()
      drawing.undo()
    })
  })

  describe('hardReset', () => {
    it('clears everything without undo history', () => {
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()

      drawing.hardReset()

      // After hard reset, undo should do nothing
      drawing.undo()
      drawing.redo()
    })
  })

  describe('stashScene / restoreScene', () => {
    function drawStroke(x: number) {
      drawing.startDraw({ x, y: 0 })
      drawing.draw({ x: x + 40, y: 40 })
      drawing.endDraw()
    }

    it('hides the scene behind an empty canvas and brings it back with its history', () => {
      drawStroke(0)
      drawStroke(100)
      drawing.undo()
      expect(drawing.canClear.value).toBe(true)
      expect(drawing.canRedo.value).toBe(true)

      const scene = drawing.stashScene()
      expect(scene.actions).toHaveLength(1)
      expect(drawing.canClear.value).toBe(false)
      expect(drawing.canUndo.value).toBe(false)
      expect(drawing.canRedo.value).toBe(false)

      drawing.restoreScene(scene)
      expect(drawing.canClear.value).toBe(true)
      expect(drawing.canUndo.value).toBe(true)
      expect(drawing.canRedo.value).toBe(true)
      // The restored redo entry still works.
      drawing.redo()
      expect(drawing.findActionAt({ x: 120, y: 20 }, 4)).not.toBeNull()
    })

    it('drops whatever was drawn on the temporary scene', () => {
      drawStroke(0)
      const scene = drawing.stashScene()
      drawStroke(500)
      expect(drawing.findActionAt({ x: 520, y: 20 }, 4)).not.toBeNull()

      drawing.restoreScene(scene)
      expect(drawing.findActionAt({ x: 520, y: 20 }, 4)).toBeNull()
      expect(drawing.findActionAt({ x: 20, y: 20 }, 4)).not.toBeNull()
      // The temporary stroke never entered the restored undo history.
      drawing.undo()
      expect(drawing.canClear.value).toBe(false)
    })

    it('restores an empty scene as an empty canvas', () => {
      const scene = drawing.stashScene()
      drawStroke(0)
      drawing.restoreScene(scene)
      expect(drawing.canClear.value).toBe(false)
      expect(drawing.canUndo.value).toBe(false)
    })
  })

  describe('drawBatch', () => {
    it('processes multiple points in one call', () => {
      drawing.startDraw({ x: 0, y: 0 })
      const points = [
        { clientX: 10, clientY: 10 },
        { clientX: 20, clientY: 20 },
        { clientX: 30, clientY: 30 },
      ]
      drawing.drawBatch(points as unknown as PointerEvent[])
      drawing.endDraw()

      drawing.undo()
      drawing.redo()
    })
  })

  describe('addTextAction', () => {
    it('adds a text action to history', () => {
      drawing.addTextAction('Hello', 100, 100, 0, 24, '#000000')

      // Should be undoable
      drawing.undo()
      drawing.redo()
    })

    it('text with zero offset', () => {
      drawing.addTextAction('Test', 50, 50, 0, 16, '#FF0000')
      drawing.undo()
    })

    it('expands text hit testing when outline is enabled', () => {
      drawing.addTextAction('Test', 50, 50, 0, 16, '#FF0000')
      expect(drawing.findActionAt({ x: 43, y: 50 })).not.toBeNull()
      expect(drawing.findActionAt({ x: 36, y: 50 })).toBeNull()
      drawing.clearAll()

      drawing.addTextAction('Test', 50, 50, 0, 16, '#FF0000', {
        enabled: true,
        colorMode: 'fixed',
        color: '#FFFFFF',
        width: 8,
      })
      expect(drawing.findActionAt({ x: 36, y: 50 })).not.toBeNull()
    })
  })

  describe('addStampAction', () => {
    it('adds a stamp and hits near its center', () => {
      drawing.addStampAction('1', 100, 100, 24, '#FF3B30')
      expect(drawing.findActionAt({ x: 100, y: 100 })).not.toBeNull()
      expect(drawing.findActionAt({ x: 200, y: 200 })).toBeNull()
      drawing.undo()
      expect(drawing.findActionAt({ x: 100, y: 100 })).toBeNull()
    })
  })

  describe('tool switching', () => {
    it('allows changing tools between draws', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()

      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: 20, y: 20 })
      drawing.draw({ x: 40, y: 40 })
      drawing.endDraw()

      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 50, y: 50 })
      drawing.draw({ x: 70, y: 70 })
      drawing.endDraw()

      // Undo all 3
      drawing.undo()
      drawing.undo()
      drawing.undo()
    })

    it('highlighter uses lower opacity', () => {
      drawing.currentTool.value = 'highlighter'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 50, y: 50 })
      drawing.endDraw()
      drawing.undo()
    })
  })

  describe('eraser', () => {
    it('updates in-progress eraser stroke width when lineWidth changes mid-gesture', () => {
      drawing.currentTool.value = 'eraser'
      drawing.lineWidth.value = 3.25
      drawing.startDraw({ x: 10, y: 10 })
      expect(drawing.getActiveStrokeLineWidth()).toBeCloseTo(26, 10)

      drawing.lineWidth.value = 9.2
      expect(drawing.getActiveStrokeLineWidth()).toBeCloseTo(73.6, 10)

      drawing.draw({ x: 20, y: 20 })
      drawing.endDraw()
      expect(drawing.getActiveStrokeLineWidth()).toBeNull()
    })

    it('updates in-progress pen stroke width when lineWidth changes mid-gesture', () => {
      drawing.currentTool.value = 'pen'
      drawing.lineWidth.value = 3.25
      drawing.startDraw({ x: 10, y: 10, pointerType: 'mouse' })
      expect(drawing.getActiveStrokeLineWidth()).toBe(3.25)

      drawing.lineWidth.value = 9.2
      expect(drawing.getActiveStrokeLineWidth()).toBe(9.2)

      drawing.draw({ x: 30, y: 30 })
      drawing.endDraw()
      expect(drawing.getActiveStrokeLineWidth()).toBeNull()
    })

    it('splits eraser stroke at tip so resize does not re-erase the old path', () => {
      drawing.currentTool.value = 'eraser'
      drawing.lineWidth.value = 3.25
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 50, y: 50 })
      drawing.setLineWidth(9.2, { x: 200, y: 200 })
      expect(drawing.getActiveStrokeLineWidth()).toBeCloseTo(73.6, 10)
      expect(drawing.getActiveStrokeFirstPoint()).toEqual({ x: 200, y: 200 })
    })

    it('eraser strokes attach to intersecting actions', () => {
      // Draw something
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 50, y: 50 })
      drawing.endDraw()

      // Erase over it
      drawing.currentTool.value = 'eraser'
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 50, y: 50 })
      drawing.endDraw()

      // Undo the erase
      drawing.undo()
      // Undo the original stroke
      drawing.undo()
    })

    describe('object eraser footprint', () => {
      /** Pen stroke down x = 50, y = 0…100 (default 3.25px mouse ink → 1.625px per side). */
      function drawPenStroke(x = 50) {
        drawing.currentTool.value = 'pen'
        drawing.startDraw({ x, y: 0, pointerType: 'mouse' })
        drawing.draw({ x, y: 100 })
        drawing.endDraw()
      }

      function tap(x: number, y: number) {
        drawing.currentTool.value = 'eraser'
        drawing.startDraw({ x, y })
        drawing.endDraw()
      }

      beforeEach(() => {
        drawing.setEraserMode('object')
      })

      it('erases only once the eraser glyph reaches the ink', () => {
        drawPenStroke()
        // 26px cursor: the leftmost arc of the glyph body sits (12 − 2) / 24 × 26 =
        // 10.83px from the pointer, its visible edge (stroke 1.08px + 0.5px AA/shadow
        // tolerance) 1.58px further, so it touches at 12.42 + 1.625 = 14.04px.
        // The old disc probe erased from 23px away, i.e. 8px outside the icon.
        tap(50 + 14.1, 50)
        expect(drawing.canClear.value).toBe(true)

        tap(50 + 14, 50)
        expect(drawing.canClear.value).toBe(false)
      })

      it('sees the live pointer, not just the thinned samples', () => {
        drawPenStroke()
        drawing.currentTool.value = 'eraser'
        // Creep in by 0.5px — far below the 2px sampling step, so no new sample is
        // stored. The live pointer is what touches the ink, and it must erase.
        drawing.startDraw({ x: 50 + 14.5, y: 50 })
        drawing.draw({ x: 50 + 14, y: 50 })
        drawing.endDraw()
        expect(drawing.canClear.value).toBe(false)
      })

      it('does not creep into the stroke over a long parallel drag', () => {
        drawPenStroke()
        drawing.currentTool.value = 'eraser'
        drawing.startDraw({ x: 50 + 18, y: 0 })
        for (let y = 10; y <= 100; y += 10) drawing.draw({ x: 50 + 18, y })
        drawing.endDraw()
        expect(drawing.canClear.value).toBe(true)
      })

      it('sweeps the footprint between two pointer samples', () => {
        drawPenStroke()
        drawing.currentTool.value = 'eraser'
        drawing.startDraw({ x: 0, y: 50 })
        // One 100px jump: the stored samples never touch x = 50, the swept footprint does.
        drawing.draw({ x: 100, y: 50 })
        drawing.endDraw()
        expect(drawing.canClear.value).toBe(false)
      })

      it('removes every element the footprint covers, not one per sample', () => {
        drawPenStroke(60)
        drawPenStroke(90)
        drawing.setLineWidths({ eraser: 9.2 })
        // 9.2 × 8 = 73.6px cursor: both strokes run through the glyph body.
        tap(75, 50)
        expect(drawing.canClear.value).toBe(false)
      })

      it('weighs thick ink like a highlighter, not the selection padding', () => {
        drawing.currentTool.value = 'highlighter'
        drawing.startDraw({ x: 50, y: 0, pointerType: 'mouse' })
        drawing.draw({ x: 50, y: 100 })
        drawing.endDraw()
        // 3.25 × 7 = 22.75px highlighter ink reaches 11.375px beside the centreline,
        // so the visible glyph touches at 12.42 + 11.375 = 23.79px — the selection
        // padding would not erase until 31.6px.
        tap(50 + 23.85, 50)
        expect(drawing.canClear.value).toBe(true)
        tap(50 + 23.75, 50)
        expect(drawing.canClear.value).toBe(false)
      })
    })

    it('object eraser removes whole elements in one stroke', () => {
      drawing.setEraserMode('object')
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 50, y: 50 })
      drawing.endDraw()
      expect(drawing.canClear.value).toBe(true)

      drawing.currentTool.value = 'eraser'
      drawing.startDraw({ x: 30, y: 30 })
      drawing.draw({ x: 34, y: 34 })
      expect(drawing.canClear.value).toBe(false)

      drawing.endDraw()
      expect(drawing.canClear.value).toBe(false)

      drawing.undo()
      expect(drawing.canClear.value).toBe(true)
      drawing.setEraserMode('stroke')
    })

    describe('object eraser on filled shapes', () => {
      function addBox(fill: number) {
        drawing.setShapeFill(fill)
        drawing.currentTool.value = 'rect'
        drawing.startDraw({ x: 0, y: 0 })
        drawing.draw({ x: 300, y: 200 })
        drawing.endDraw()
        drawing.setShapeFill(0)
        return drawing.findActionAt({ x: 0, y: 100 })!.action
      }
      function addPen(x0: number, y0: number, x1: number, y1: number) {
        drawing.currentTool.value = 'pen'
        drawing.startDraw({ x: x0, y: y0 })
        drawing.draw({ x: x1, y: y1 })
        drawing.endDraw()
      }
      function erase(...points: Point[]) {
        drawing.currentTool.value = 'eraser'
        drawing.startDraw(points[0])
        for (const p of points.slice(1)) drawing.draw(p)
        drawing.endDraw()
      }
      const live = () => drawing.findActionAt({ x: 0, y: 100 })

      beforeEach(() => drawing.setEraserMode('object'))
      afterEach(() => drawing.setEraserMode('stroke'))

      it('erases ink inside a highlight and keeps the highlight across the gaps of the same sweep', () => {
        const highlight = addBox(0.25)
        addPen(60, 60, 60, 140)
        addPen(240, 60, 240, 140)

        // Start on the first stroke, sweep through empty highlight, end on the second.
        erase({ x: 60, y: 100 }, { x: 150, y: 100 }, { x: 240, y: 100 })

        expect(live()?.action).toBe(highlight)
        expect(drawing.findActionAt({ x: 60, y: 100 }, 0, false)).toBeNull()
        expect(drawing.findActionAt({ x: 240, y: 100 }, 0, false)).toBeNull()

        // One undo brings both strokes back; the highlight never left.
        drawing.undo()
        expect(drawing.findActionAt({ x: 60, y: 100 }, 0, false)).not.toBeNull()
        expect(drawing.findActionAt({ x: 240, y: 100 }, 0, false)).not.toBeNull()
      })

      it('keeps a solid block when the sweep erases ink written on it', () => {
        const block = addBox(1)
        addPen(60, 60, 60, 140)
        erase({ x: 60, y: 100 }, { x: 150, y: 100 })
        expect(live()?.action).toBe(block)
      })

      it('removes a highlight when the sweep starts on its empty interior', () => {
        addBox(0.5)
        addPen(240, 60, 240, 140)
        erase({ x: 150, y: 100 }, { x: 152, y: 100 })
        expect(live()).toBeNull()
        expect(drawing.findActionAt({ x: 240, y: 100 }, 0, false)).not.toBeNull()
      })

      it('still removes a protected highlight when the sweep reaches its outline', () => {
        addBox(0.25)
        addPen(60, 60, 60, 140)
        erase({ x: 60, y: 100 }, { x: 0, y: 100 })
        expect(live()).toBeNull()
        expect(drawing.canClear.value).toBe(false)
      })

      it('forgets the protection when the next sweep starts', () => {
        addBox(0.25)
        addPen(60, 60, 60, 140)
        erase({ x: 60, y: 100 }, { x: 62, y: 100 })
        expect(live()).not.toBeNull()
        erase({ x: 150, y: 100 }, { x: 152, y: 100 })
        expect(live()).toBeNull()
      })
    })

    describe('object eraser undo z-order', () => {
      const ALL = { x1: -1000, y1: -1000, x2: 1000, y2: 1000 }

      function drawLine(x0: number, y0: number, x1: number, y1: number, color: string) {
        drawing.currentTool.value = 'line'
        drawing.currentColor.value = color
        drawing.startDraw({ x: x0, y: y0 })
        drawing.draw({ x: x1, y: y1 })
        drawing.endDraw()
      }

      /**
       * A red horizontal, B green vertical and C blue horizontal — every pair overlaps,
       * so `findActionsInRect` order and `findActionAt` on the crossings both expose z-order.
       */
      function drawCrossingTriple() {
        drawLine(0, 100, 200, 100, '#ff0000')
        drawLine(100, 0, 100, 400, '#00ff00')
        drawLine(0, 300, 200, 300, '#0000ff')
      }

      beforeEach(() => {
        drawing.setEraserMode('object')
      })

      it('restores z-order when the eraser sweeps bottom to top', () => {
        drawCrossingTriple()
        expect(drawing.findActionsInRect(ALL).map((a) => a.color)).toEqual(['#ff0000', '#00ff00', '#0000ff'])

        drawing.currentTool.value = 'eraser'
        drawing.startDraw({ x: 50, y: 100 })
        drawing.draw({ x: 50, y: 300 })
        drawing.endDraw()
        expect(drawing.findActionsInRect(ALL).map((a) => a.color)).toEqual(['#00ff00'])

        drawing.undo()

        // A and C return to their original slots (undo re-inserts by gesture-start index).
        expect(drawing.findActionsInRect(ALL).map((a) => a.color)).toEqual(['#ff0000', '#00ff00', '#0000ff'])
        // Hit order follows z-order again, not the order the elements were restored.
        expect(drawing.findActionAt({ x: 100, y: 100 })?.action.color).toBe('#00ff00')
        expect(drawing.findActionAt({ x: 100, y: 300 })?.action.color).toBe('#0000ff')
      })

      it('restores z-order when the eraser sweeps top to bottom', () => {
        drawCrossingTriple()

        drawing.currentTool.value = 'eraser'
        drawing.startDraw({ x: 50, y: 300 })
        drawing.draw({ x: 50, y: 100 })
        drawing.endDraw()
        expect(drawing.findActionsInRect(ALL).map((a) => a.color)).toEqual(['#00ff00'])

        drawing.undo()
        expect(drawing.findActionsInRect(ALL).map((a) => a.color)).toEqual(['#ff0000', '#00ff00', '#0000ff'])
      })

      it('restores z-order when every element is erased in one sweep', () => {
        drawLine(0, 100, 200, 100, '#ff0000')
        drawLine(0, 200, 200, 200, '#00ff00')
        drawLine(0, 300, 200, 300, '#0000ff')

        drawing.currentTool.value = 'eraser'
        drawing.startDraw({ x: 100, y: 100 })
        drawing.draw({ x: 100, y: 300 })
        drawing.endDraw()
        expect(drawing.findActionsInRect(ALL)).toEqual([])

        drawing.undo()
        expect(drawing.findActionsInRect(ALL).map((a) => a.color)).toEqual(['#ff0000', '#00ff00', '#0000ff'])
      })
    })
  })

  describe('removeAction', () => {
    it('removes an action at given index', () => {
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()

      const found = drawing.findActionAt({ x: 5, y: 5 })
      if (found) {
        drawing.removeAction(found.index)
        drawing.undo()
      }
    })

    it('removeAction with invalid index does nothing', () => {
      drawing.removeAction(-1)
      drawing.removeAction(999)
    })
  })

  describe('laser', () => {
    it('does not enter undo history or hit-testable actions', () => {
      drawing.currentTool.value = 'laser'
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 40, y: 40 })
      drawing.endDraw()

      expect(drawing.canUndo.value).toBe(false)
      expect(drawing.findActionAt({ x: 25, y: 25 })).toBeNull()
      expect(drawing.canClear.value).toBe(true)
    })

    it('clearAll removes laser strokes without creating undo', () => {
      drawing.currentTool.value = 'laser'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 20, y: 20 })
      drawing.endDraw()

      expect(drawing.canClear.value).toBe(true)
      drawing.clearAll()
      expect(drawing.canClear.value).toBe(false)
      expect(drawing.canUndo.value).toBe(false)
    })

    it('expires after lifetime and clears canClear', () => {
      vi.useFakeTimers()
      try {
        drawing.currentTool.value = 'laser'
        drawing.startDraw({ x: 0, y: 0 })
        drawing.draw({ x: 30, y: 30 })
        drawing.endDraw()
        expect(drawing.canClear.value).toBe(true)

        // Tip must age past LASER_DECAY_MS
        vi.advanceTimersByTime(1400)

        expect(drawing.canClear.value).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    it('writing mode keeps strokes through short pauses, then fades after hold', () => {
      vi.useFakeTimers()
      try {
        drawing.setLaserMode('writing')
        drawing.currentTool.value = 'laser'
        drawing.startDraw({ x: 0, y: 0 })
        drawing.draw({ x: 30, y: 30 })
        drawing.endDraw()
        expect(drawing.canClear.value).toBe(true)

        // Past the trail lifetime but within hold + fade, strokes stay.
        vi.advanceTimersByTime(1300)
        expect(drawing.canClear.value).toBe(true)

        // Cleared once hold + fade elapse.
        vi.advanceTimersByTime(400)
        expect(drawing.canClear.value).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })

    it('switching laser mode clears existing strokes', () => {
      drawing.currentTool.value = 'laser'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 20, y: 20 })
      drawing.endDraw()
      expect(drawing.canClear.value).toBe(true)

      drawing.setLaserMode('writing')
      expect(drawing.canClear.value).toBe(false)
    })
  })

  describe('drag', () => {
    it('preserves pressure when undoing a drag', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 10, y: 10, pressure: 0.2, pointerType: 'pen' })
      drawing.draw({ x: 40, y: 10, pressure: 0.9 })
      drawing.draw({ x: 70, y: 10, pressure: 0.3 })
      drawing.endDraw()

      const found = drawing.findActionAt({ x: 40, y: 10 })
      expect(found).not.toBeNull()
      const pressuresBefore = found!.action.points.map((p) => p.pressure)
      expect(pressuresBefore).toHaveLength(3)
      expect(pressuresBefore.every((p) => (p ?? 0) > 0 && (p ?? 0) <= 1)).toBe(true)

      drawing.beginDrag(found!.action)
      drawing.updateDragOffset(15, 20)
      drawing.endDrag()

      expect(found!.action.points[0]).toMatchObject({ x: 25, y: 30 })
      expect(found!.action.points.map((p) => p.pressure)).toEqual(pressuresBefore)

      drawing.undo()
      expect(found!.action.points[0]).toMatchObject({ x: 10, y: 10 })
      expect(found!.action.points.map((p) => p.pressure)).toEqual(pressuresBefore)
    })
  })

  describe('selection', () => {
    function addRect(x0: number, y0: number, x1: number, y1: number) {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: x0, y: y0 })
      drawing.draw({ x: x1, y: y1 })
      drawing.endDraw()
    }

    it('findActionsInRect selects enclosed actions without grabbing long crossing strokes', () => {
      addRect(10, 10, 50, 50)
      addRect(100, 100, 150, 150)
      // Long horizontal and vertical strokes crossing right through the first rectangle.
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: -100, y: 30 })
      drawing.draw({ x: 200, y: 30 })
      drawing.endDraw()
      drawing.startDraw({ x: 30, y: -100 })
      drawing.draw({ x: 30, y: 200 })
      drawing.endDraw()

      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 100, y: 100 })!.action

      expect(drawing.findActionsInRect({ x1: 0, y1: 0, x2: 60, y2: 60 })).toEqual([a])
      expect(drawing.findActionsInRect({ x1: 0, y1: 0, x2: 200, y2: 200 })).toEqual([a, b])
      expect(drawing.findActionsInRect({ x1: 200, y1: 200, x2: 250, y2: 250 })).toEqual([])
    })

    it('setMarqueeRect previews hits while dragging and clears them on release', () => {
      addRect(10, 10, 50, 50)
      addRect(100, 100, 150, 150)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action

      drawing.setMarqueeRect({ x1: 0, y1: 0, x2: 60, y2: 60 })
      expect(drawing.marqueeHits.value).toEqual([a])

      // A click-sized rectangle must not flash frames for whatever is under it.
      drawing.setMarqueeRect({ x1: 10, y1: 10, x2: 12, y2: 12 })
      expect(drawing.marqueeHits.value).toEqual([])

      drawing.setMarqueeRect(null)
      expect(drawing.marqueeHits.value).toEqual([])
    })

    it('findActionsInLasso selects enclosed actions without grabbing long crossing strokes', () => {
      addRect(10, 10, 50, 50)
      addRect(100, 100, 150, 150)
      // Long horizontal and vertical strokes crossing right through the first rectangle.
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: -100, y: 30 })
      drawing.draw({ x: 200, y: 30 })
      drawing.endDraw()
      drawing.startDraw({ x: 30, y: -100 })
      drawing.draw({ x: 30, y: 200 })
      drawing.endDraw()

      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 100, y: 100 })!.action

      const aroundFirst = [
        { x: 0, y: 0 },
        { x: 60, y: 0 },
        { x: 60, y: 60 },
        { x: 0, y: 60 },
      ]
      expect(drawing.findActionsInLasso(aroundFirst)).toEqual([a])
      expect(drawing.findActionsInLasso(aroundFirst).includes(b)).toBe(false)

      // A concave lasso that leaves the second rectangle outside still selects the first.
      const concave = [
        { x: 0, y: 0 },
        { x: 200, y: 0 },
        { x: 200, y: 20 },
        { x: 60, y: 20 },
        { x: 60, y: 60 },
        { x: 0, y: 60 },
      ]
      expect(drawing.findActionsInLasso(concave)).toEqual([a])
    })

    it('returns local lasso hits once in layer order across cells, overflow and restored text', () => {
      const stroke = (x: number): DrawAction => ({
        tool: 'pen',
        lineWidth: 3,
        color: '#FF0000',
        opacity: 1,
        points: [
          { x, y: 40 },
          { x: x + 20, y: 50 },
        ],
        bbox: { x1: x - 20, y1: 20, x2: x + 40, y2: 70 },
      })
      const right = stroke(230)
      const wide = stroke(70)
      wide.bbox = { x1: -5000, y1: -5000, x2: 5000, y2: 5000 }
      const crossing = stroke(185)
      const left = stroke(-70)
      const text: DrawAction = {
        ...stroke(3000),
        tool: 'text',
        text: 'A',
        textWidth: 24,
        fontSize: 16,
        points: [{ x: 20, y: 40 }],
      }
      const distant = Array.from({ length: 80 }, (_, i) => stroke(800 + i * 40))
      const actions = [right, ...distant, wide, crossing, left, text]
      drawing.restoreScene({ actions, undo: [], redo: [] })
      const loop = [
        { x: -100, y: 0 },
        { x: 300, y: 0 },
        { x: 300, y: 100 },
        { x: -100, y: 100 },
      ]
      expect(drawing.findActionsInLasso(loop)).toEqual([right, wide, crossing, left, text])

      drawing.beginDragMany([left, right])
      drawing.updateDragOffset(0, 500)
      drawing.endDrag()
      expect(drawing.findActionsInLasso(loop)).toEqual([wide, crossing, text])
      expect(drawing.findActionsInLasso(loop.map(({ x, y }) => ({ x, y: y + 500 })))).toEqual([right, left])
      drawing.undo()
      expect(drawing.findActionsInLasso(loop)).toEqual([right, wide, crossing, left, text])
      drawing.redo()
      expect(drawing.findActionsInLasso(loop)).toEqual([wide, crossing, text])
    })

    it('toggles the selection mode and resets it when select is re-entered', () => {
      expect(drawing.selectionMode.value).toBe('rect')
      expect(drawing.cycleSelectionMode()).toBe('lasso')
      expect(drawing.selectionMode.value).toBe('lasso')
      expect(drawing.cycleSelectionMode()).toBe('rect')

      drawing.setSelectionMode('lasso')
      drawing.setSelectionMode('rect')
      expect(drawing.selectionMode.value).toBe('rect')
    })

    it('toggleInSelection and setSelection manage the selection set', () => {
      addRect(10, 10, 40, 40)
      addRect(80, 80, 120, 120)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 80, y: 80 })!.action

      drawing.setSelection([a])
      expect(drawing.selectedActions.value).toEqual([a])
      drawing.toggleInSelection(b)
      expect(drawing.selectedActions.value).toEqual([a, b])
      drawing.toggleInSelection(a)
      expect(drawing.selectedActions.value).toEqual([b])
      drawing.clearSelection()
      expect(drawing.selectedActions.value).toEqual([])
    })

    it('selectAll selects every action and reports the count', () => {
      addRect(10, 10, 40, 40)
      addRect(80, 80, 120, 120)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 80, y: 80 })!.action

      expect(drawing.selectAll()).toBe(2)
      expect(drawing.selectedActions.value).toEqual([a, b])
      expect(drawing.areAllActionsSelected()).toBe(true)
    })

    it('areAllActionsSelected only returns true for a complete selection', () => {
      expect(drawing.areAllActionsSelected()).toBe(false)

      addRect(10, 10, 40, 40)
      addRect(80, 80, 120, 120)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 80, y: 80 })!.action

      drawing.setSelection([a])
      expect(drawing.areAllActionsSelected()).toBe(false)

      drawing.setSelection([a, b])
      expect(drawing.areAllActionsSelected()).toBe(true)

      drawing.clearSelection()
      expect(drawing.areAllActionsSelected()).toBe(false)
    })

    it('toggleSelectAll clears when everything is selected and re-selects next time', () => {
      addRect(10, 10, 40, 40)
      addRect(80, 80, 120, 120)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 80, y: 80 })!.action

      drawing.selectAll()
      expect(drawing.toggleSelectAll()).toEqual({ count: 0, cleared: true })
      expect(drawing.selectedActions.value).toEqual([])

      expect(drawing.toggleSelectAll()).toEqual({ count: 2, cleared: false })
      expect(drawing.selectedActions.value).toEqual([a, b])
    })

    it('selectAll on an empty canvas clears the selection and returns 0', () => {
      addRect(10, 10, 40, 40)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      drawing.setSelection([a])
      drawing.removeSelected()

      expect(drawing.selectAll()).toBe(0)
      expect(drawing.selectedActions.value).toEqual([])
    })

    it('selectAll is a no-op mid-stroke', () => {
      addRect(10, 10, 40, 40)
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })

      expect(drawing.selectAll()).toBe(0)
      expect(drawing.selectedActions.value).toEqual([])
      drawing.endDraw()
    })

    it('removeSelected deletes all selected and is undoable', () => {
      addRect(10, 10, 40, 40)
      addRect(80, 80, 120, 120)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 80, y: 80 })!.action
      drawing.setSelection([a, b])
      drawing.removeSelected()
      expect(drawing.findActionAt({ x: 10, y: 10 })).toBeNull()
      expect(drawing.findActionAt({ x: 80, y: 80 })).toBeNull()
      expect(drawing.selectedActions.value).toEqual([])
      expect(drawing.canUndo.value).toBe(true)

      drawing.undo()
      expect(drawing.findActionAt({ x: 10, y: 10 })?.action).toBe(a)
      expect(drawing.findActionAt({ x: 80, y: 80 })?.action).toBe(b)
    })

    it('beginDragMany moves the group and undo restores positions', () => {
      addRect(10, 10, 40, 40)
      addRect(80, 80, 120, 120)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 80, y: 80 })!.action
      const a0 = { ...a.points[0] }
      const b0 = { ...b.points[0] }

      drawing.setSelection([a, b])
      drawing.beginDragMany([a, b])
      drawing.updateDragOffset(20, 30)
      drawing.endDrag()

      expect(a.points[0]).toMatchObject({ x: a0.x + 20, y: a0.y + 30 })
      expect(b.points[0]).toMatchObject({ x: b0.x + 20, y: b0.y + 30 })

      drawing.undo()
      expect(a.points[0]).toMatchObject(a0)
      expect(b.points[0]).toMatchObject(b0)

      drawing.redo()
      expect(a.points[0]).toMatchObject({ x: a0.x + 20, y: a0.y + 30 })
      expect(b.points[0]).toMatchObject({ x: b0.x + 20, y: b0.y + 30 })
    })

    it.each([4, 5])(
      'keeps the top stroke hittable after editing a lower layer and dragging 2 of %i objects',
      (count) => {
        drawing.currentTool.value = 'line'
        drawing.startDraw({ x: 100, y: 100 })
        drawing.draw({ x: 340, y: 100 })
        drawing.endDraw()
        drawing.startDraw({ x: 200, y: 100 })
        drawing.draw({ x: 450, y: 100 })
        drawing.endDraw()
        addRect(100, 300, 160, 350)
        addRect(200, 300, 260, 350)
        if (count === 5) addRect(500, 400, 560, 450)

        drawing.currentTool.value = 'select'
        drawing.selectAll()
        const [lower, upper, left, right] = drawing.selectedActions.value
        const hit = () => drawing.findActionAt({ x: 266, y: 100 })?.action
        expect(hit()).toBe(upper)
        drawing.setSelection([lower])
        expect(drawing.nudgeSelected(1, 0)).toBe(true)
        expect(hit()).toBe(upper)
        drawing.undo()
        expect(hit()).toBe(upper)
        drawing.redo()
        expect(hit()).toBe(upper)
        expect(drawing.setSelectedLineWidth(5.47)).toBe(true)
        expect(hit()).toBe(upper)
        drawing.undo()
        expect(hit()).toBe(upper)
        drawing.redo()
        expect(hit()).toBe(upper)

        drawing.beginDragMany([left, right])
        drawing.updateDragOffset(37, 28)
        drawing.endDrag()
        expect(hit()).toBe(upper)
      },
    )

    it.each([
      [160, 160], // Enter a new grid cell.
      [12250, 40], // Cross the 64-cell limit into overflow.
      [14000, 160], // Stay in overflow.
    ])('preserves layer order when nudging a stroke ending at x = %i by %i', (endX, dx) => {
      drawing.currentTool.value = 'line'
      for (const [x, end] of [
        [40, endX],
        [220, endX + 200],
      ]) {
        drawing.startDraw({ x, y: 100 })
        drawing.draw({ x: end, y: 100 })
        drawing.endDraw()
      }
      const lower = drawing.findActionAt({ x: 60, y: 100 })!.action
      const upper = drawing.findActionAt({ x: 255, y: 100 })!.action
      expect(upper).not.toBe(lower)
      drawing.setSelection([lower])
      drawing.nudgeSelected(dx, 0)
      expect(drawing.findActionAt({ x: 60, y: 100 })).toBeNull()
      expect(drawing.findActionAt({ x: 205, y: 100 })?.action).toBe(lower)
      expect(drawing.findActionAt({ x: 255, y: 100 })?.action).toBe(upper)
      drawing.undo()
      expect(drawing.findActionAt({ x: 60, y: 100 })?.action).toBe(lower)
      expect(drawing.findActionAt({ x: 255, y: 100 })?.action).toBe(upper)
      drawing.redo()
      expect(drawing.findActionAt({ x: 255, y: 100 })?.action).toBe(upper)
    })

    it('raises interleaved layers in canvas order and restores selection order on undo and redo', () => {
      for (let i = 0; i < 6; i++) addRect(10 + i, 10, 100 + i, 100)
      drawing.currentTool.value = 'select'
      drawing.selectAll()
      const [a, b, c, d, e, f] = drawing.selectedActions.value
      const group = [e, a, c]
      drawing.setSelection(group)
      drawing.beginDragMany(group)
      drawing.updateDragOffset(1, 0)
      drawing.endDrag()
      const order = () => drawing.findActionsInRect({ x1: -50, y1: -50, x2: 200, y2: 200 })
      expect(order()).toEqual([b, d, f, a, c, e])
      expect(drawing.findActionAt({ x: 50, y: 10 })?.action).toBe(e)
      drawing.undo()
      expect(order()).toEqual([a, b, c, d, e, f])
      expect(drawing.findActionAt({ x: 50, y: 10 })?.action).toBe(f)
      expect(drawing.selectedActions.value).toEqual(group)
      drawing.redo()
      expect(order()).toEqual([b, d, f, a, c, e])
      expect(drawing.selectedActions.value).toEqual(group)
      expect(drawing.findActionAt({ x: 50, y: 10 })?.action).toBe(e)
    })

    it('raises a group on a zero-distance click without adding a drag undo step', () => {
      for (let i = 0; i < 3; i++) addRect(10 + i, 10, 100 + i, 100)
      drawing.selectAll()
      const [a, b, c] = drawing.selectedActions.value
      drawing.beginDragMany([b, a])
      drawing.endDrag()
      const order = () => drawing.findActionsInRect({ x1: -50, y1: -50, x2: 200, y2: 200 })
      expect(order()).toEqual([c, a, b])
      drawing.undo()
      expect(order()).toEqual([a, b])
    })

    it('drops a layer removed during a batch drag, even when its old index is occupied', () => {
      for (let i = 0; i < 4; i++) addRect(100 * i, 10, 100 * i + 40, 50)
      drawing.selectAll()
      const [a, b, c, d] = drawing.selectedActions.value
      drawing.beginDragMany([c, b, a])
      drawing.removeAction(1)
      drawing.updateDragOffset(0, 100)
      drawing.endDrag()
      const order = () => drawing.findActionsInRect({ x1: -50, y1: -50, x2: 400, y2: 200 })
      expect(order()).toEqual([d, a, c])
      expect(b.points[0].y).toBe(10)
      drawing.undo()
      expect(order()).toEqual([a, c, d])
      drawing.undo()
      expect(order()).toEqual([a, b, c, d])
    })

    it('cancelDrag then removeSelected does not resurrect actions', () => {
      addRect(10, 10, 40, 40)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      drawing.setSelection([a])
      drawing.beginDragMany([a])
      drawing.updateDragOffset(5, 5)
      drawing.cancelDrag()
      drawing.removeSelected()
      expect(drawing.findActionAt({ x: 10, y: 10 })).toBeNull()
      expect(drawing.findActionAt({ x: 15, y: 15 })).toBeNull()
    })

    it('zero-move endDrag still raises action to top', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      const first = drawing.findActionAt({ x: 50, y: 0 })!.action

      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      const second = drawing.findActionAt({ x: 50, y: 0 })!.action
      expect(second).not.toBe(first)

      drawing.beginDrag(first)
      drawing.endDrag()
      expect(drawing.findActionAt({ x: 50, y: 0 })!.action).toBe(first)
    })

    it('undo / redo of a drag puts hit order back in step with z-order', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      const first = drawing.findActionAt({ x: 50, y: 0 })!.action

      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      const second = drawing.findActionAt({ x: 50, y: 0 })!.action

      // A real (1px) move, so the drag lands on the undo stack; both strokes still cover x = 50.
      drawing.beginDrag(first)
      drawing.updateDragOffset(1, 0)
      drawing.endDrag()
      expect(drawing.findActionAt({ x: 50, y: 0 })!.action).toBe(first)
      // Undo drops `first` back below `second`; hit testing must agree.
      drawing.undo()
      expect(drawing.findActionAt({ x: 50, y: 0 })!.action).toBe(second)
      drawing.redo()
      expect(drawing.findActionAt({ x: 50, y: 0 })!.action).toBe(first)
    })

    it('undo of a delete puts the action back at its own depth for hit testing', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      const first = drawing.findActionAt({ x: 50, y: 0 })!.action
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      const second = drawing.findActionAt({ x: 50, y: 0 })!.action

      // `first` sits at index 0, below `second`.
      drawing.removeAction(0)
      expect(drawing.findActionAt({ x: 50, y: 0 })!.action).toBe(second)
      drawing.undo()
      expect(drawing.findActionAt({ x: 50, y: 0 })!.action).toBe(second)
      // Removing `second` reveals the restored `first` underneath.
      drawing.removeAction(1)
      expect(drawing.findActionAt({ x: 50, y: 0 })!.action).toBe(first)
    })

    it('undo add prunes selection', () => {
      addRect(10, 10, 40, 40)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      drawing.setSelection([a])
      drawing.undo()
      expect(drawing.selectedActions.value).toEqual([])
    })

    it('a blank deselect is undoable on its own', () => {
      addRect(10, 10, 40, 40)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      drawing.setSelection([a])
      const before = [...drawing.selectedActions.value]
      drawing.setSelection([])
      drawing.pushSelectionUndo(before)
      expect(drawing.selectedActions.value).toEqual([])

      // Selection history only applies in the Select tool.
      drawing.currentTool.value = 'select'
      // First undo restores the selection without touching the drawing.
      drawing.undo()
      expect(drawing.selectedActions.value).toEqual([a])
      expect(drawing.findActionAt({ x: 10, y: 10 })?.action).toBe(a)

      // Redo clears the selection again.
      drawing.redo()
      expect(drawing.selectedActions.value).toEqual([])

      // Redo put the selection entry back; one more undo restores it, the next
      // reaches the older drawing entry behind it.
      drawing.undo()
      expect(drawing.selectedActions.value).toEqual([a])
      drawing.undo()
      expect(drawing.findActionAt({ x: 10, y: 10 })).toBeNull()
    })

    it('undo does not resurrect selection outside the Select tool', () => {
      addRect(10, 10, 40, 40)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      drawing.currentTool.value = 'select'

      const beforeSelect = [...drawing.selectedActions.value]
      drawing.setSelection([a])
      drawing.pushSelectionUndo(beforeSelect)
      const beforeDeselect = [...drawing.selectedActions.value]
      drawing.setSelection([])
      drawing.pushSelectionUndo(beforeDeselect)

      drawing.currentTool.value = 'pen'
      drawing.undo()
      expect(drawing.selectedActions.value).toEqual([])
    })

    it('selection history steps back through select then deselect', () => {
      addRect(10, 10, 40, 40)
      addRect(80, 80, 120, 120)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 80, y: 80 })!.action

      // Marquee-select both, then click blank.
      const beforeSelect = [...drawing.selectedActions.value]
      drawing.setSelection([a, b])
      drawing.pushSelectionUndo(beforeSelect)
      const beforeDeselect = [...drawing.selectedActions.value]
      drawing.setSelection([])
      drawing.pushSelectionUndo(beforeDeselect)

      drawing.currentTool.value = 'select'
      // First undo restores the multi-selection, the next one clears it again.
      drawing.undo()
      expect(drawing.selectedActions.value).toEqual([a, b])
      drawing.undo()
      expect(drawing.selectedActions.value).toEqual([])

      // Redo walks the same history forward.
      drawing.redo()
      expect(drawing.selectedActions.value).toEqual([a, b])
      drawing.redo()
      expect(drawing.selectedActions.value).toEqual([])
    })

    it('findSelectedActionAt hits selected bbox, not only the stroke', () => {
      addRect(10, 10, 100, 100)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      drawing.setSelection([a])
      // Interior of rect bbox (stroke hit is on the border only).
      expect(drawing.findSelectedActionAt({ x: 50, y: 50 })).toBe(a)
      drawing.clearSelection()
      expect(drawing.findSelectedActionAt({ x: 50, y: 50 })).toBeNull()
    })

    it('picks the topmost selected box after a drag, undo and redo regardless of selection order', () => {
      addRect(10, 10, 100, 100)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      addRect(20, 20, 110, 110)
      const b = drawing.findActionAt({ x: 20, y: 20 })!.action
      const pick = () => {
        drawing.setSelection([b, a])
        return drawing.findSelectedActionAt({ x: 50, y: 50 })
      }
      expect(pick()).toBe(b)
      drawing.beginDrag(a)
      drawing.updateDragOffset(5, 5)
      drawing.endDrag()
      expect(pick()).toBe(a)
      drawing.undo()
      expect(pick()).toBe(b)
      drawing.redo()
      expect(pick()).toBe(a)
    })

    it('startDraw is a no-op for select tool', () => {
      drawing.currentTool.value = 'select'
      drawing.startDraw({ x: 1, y: 1 })
      expect(drawing.isDrawing.value).toBe(false)
    })

    it('draws square line endpoints but circular bend and rotate handles', () => {
      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      const line = drawing.findActionAt({ x: 50, y: 0 })!.action
      drawing.setSelection([line])

      const ctx = previewCanvas.getContext('2d') as unknown as {
        arc: { mock: { calls: number[][] }; mockClear: () => void }
        fillRect: { mock: { calls: number[][] }; mockClear: () => void }
      }
      ctx.arc.mockClear()
      ctx.fillRect.mockClear()
      drawing.redrawAll()

      // p0 / p1 stay square; only the bend and rotate handles are circles.
      expect(ctx.fillRect.mock.calls).toHaveLength(2)
      expect(ctx.arc.mock.calls).toHaveLength(2)
    })

    it('dragging the line bend handle promotes it to a curved line', () => {
      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 80, y: 40 })
      drawing.endDraw()
      const line = drawing.findActionAt({ x: 40, y: 20 })!.action
      expect(line.points).toHaveLength(2)

      drawing.setSelection([line])
      expect(drawing.findReshapeHandleAt({ x: 40, y: 20 })?.id).toBe('bend')

      drawing.beginReshape(line, 'bend', { x: 40, y: 20 })
      drawing.updateReshape({ x: 40, y: -40 })
      drawing.endReshape()

      expect(line.points).toHaveLength(3)
      // control = 2 × (40, −40) − (40, 20) = (40, −100)
      expect(line.points[1]).toMatchObject({ x: 40, y: -100 })
      expect(drawing.findActionAt({ x: 40, y: -40 })).toBeTruthy()

      drawing.undo()
      expect(line.points).toHaveLength(2)
      expect(line.points[1]).toMatchObject({ x: 80, y: 40 })
    })

    it('bends a hold-locked ink stroke and restores it on undo', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0, pressure: 0.5, pointerType: 'pen' })
      for (let i = 1; i <= 10; i++) {
        drawing.draw({ x: i * 8, y: 0, pressure: 0.5, pointerType: 'pen' })
      }
      vi.advanceTimersByTime(500)
      expect(drawing.isStrokeLineLocked()).toBe(true)
      drawing.draw({ x: 80, y: 0, pressure: 0.5, pointerType: 'pen' })
      drawing.endDraw()
      vi.useRealTimers()

      const ink = drawing.findActionAt({ x: 40, y: 0 })!.action
      expect(ink.lockedLine).toBe(true)
      expect(ink.points).toHaveLength(2)

      drawing.setSelection([ink])
      expect(drawing.findReshapeHandleAt({ x: 40, y: 0 })?.id).toBe('bend')

      drawing.beginReshape(ink, 'bend', { x: 40, y: 0 })
      drawing.updateReshape({ x: 40, y: -60 })
      drawing.endReshape()

      expect(ink.points).toHaveLength(3)
      // control = 2 × (40, −60) − (40, 0) = (40, −120)
      expect(ink.points[1]).toMatchObject({ x: 40, y: -120 })
      expect(ink.points[1].pressure).toBeCloseTo(0.5, 5)
      expect(drawing.findActionAt({ x: 40, y: -60 })).toBeTruthy()

      drawing.undo()
      expect(ink.points).toHaveLength(2)
      expect(ink.lockedLine).toBe(true)

      // A plain click on the bend handle must not promote it back to three points.
      drawing.beginReshape(ink, 'bend', { x: 40, y: 0 })
      drawing.updateReshape({ x: 40, y: 0 })
      drawing.endReshape()
      expect(ink.points).toHaveLength(2)
    })

    it('zero-move bend click keeps the line straight', () => {
      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 80, y: 40 })
      drawing.endDraw()
      const line = drawing.findActionAt({ x: 40, y: 20 })!.action

      drawing.setSelection([line])
      drawing.beginReshape(line, 'bend', { x: 40, y: 20 })
      drawing.updateReshape({ x: 40, y: 20 })
      drawing.endReshape()

      expect(line.points).toHaveLength(2)
      drawing.undo()
      expect(drawing.findActionAt({ x: 40, y: 20 })).toBeNull()
    })

    it('reshape line endpoint is undoable and clears attached erasers', () => {
      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      const line = drawing.findActionAt({ x: 50, y: 0 })!.action
      line.attachedErasers = [
        {
          tool: 'eraser',
          color: '#000',
          lineWidth: 10,
          opacity: 1,
          points: [
            { x: 10, y: 0 },
            { x: 20, y: 0 },
          ],
        },
      ]

      drawing.setSelection([line])
      expect(drawing.findReshapeHandleAt({ x: 100, y: 0 })?.id).toBe('p1')

      drawing.beginReshape(line, 'p1')
      drawing.updateReshape({ x: 140, y: 30 })
      drawing.endReshape()

      expect(line.points[0]).toMatchObject({ x: 0, y: 0 })
      expect(line.points[1]).toMatchObject({ x: 140, y: 30 })
      expect(line.attachedErasers).toBeUndefined()

      drawing.undo()
      expect(line.points[1]).toMatchObject({ x: 100, y: 0 })
      expect(line.attachedErasers).toHaveLength(1)

      drawing.redo()
      expect(line.points[1]).toMatchObject({ x: 140, y: 30 })
      expect(line.attachedErasers).toBeUndefined()
    })

    it('zero-move reshape click keeps geometric attached erasers', () => {
      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.endDraw()
      const line = drawing.findActionAt({ x: 50, y: 0 })!.action
      const eraser = {
        tool: 'eraser' as const,
        color: '#000',
        lineWidth: 10,
        opacity: 1,
        points: [
          { x: 10, y: 0 },
          { x: 20, y: 0 },
        ],
      }
      line.attachedErasers = [eraser]

      drawing.setSelection([line])
      drawing.beginReshape(line, 'p1')
      drawing.updateReshape({ x: 100, y: 0 }, false)
      drawing.endReshape()

      expect(line.points[1]).toMatchObject({ x: 100, y: 0 })
      expect(line.attachedErasers).toEqual([eraser])
      // No spurious undo entry for a no-op handle click (add stroke still undoable).
      const undoCountBefore = drawing.canUndo.value
      drawing.undo() // undoes the line add
      expect(drawing.findActionAt({ x: 50, y: 0 })).toBeNull()
      expect(undoCountBefore).toBe(true)
    })

    it('zero-move bend click keeps the arrow straight', () => {
      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 80, y: 40 })
      drawing.endDraw()
      const arrow = drawing.findActionAt({ x: 40, y: 20 })!.action

      drawing.setSelection([arrow])
      drawing.beginReshape(arrow, 'bend', { x: 40, y: 20 })
      drawing.updateReshape({ x: 40, y: 20 })
      drawing.endReshape()

      // Promoted then collapsed: no phantom curve and no extra undo entry.
      expect(arrow.points).toHaveLength(2)
      drawing.undo()
      expect(drawing.findActionAt({ x: 40, y: 20 })).toBeNull()
    })

    it('dragging the arrow bend handle promotes it to a curved arrow', () => {
      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 80, y: 40 })
      drawing.endDraw()
      const arrow = drawing.findActionAt({ x: 40, y: 20 })!.action
      expect(arrow.points).toHaveLength(2)

      drawing.setSelection([arrow])
      // The straight arrow already exposes the bend handle at the chord midpoint.
      expect(drawing.findReshapeHandleAt({ x: 40, y: 20 })?.id).toBe('bend')

      drawing.beginReshape(arrow, 'bend', { x: 40, y: 20 })
      drawing.updateReshape({ x: 40, y: -40 })
      drawing.endReshape()

      expect(arrow.points).toHaveLength(3)
      // control = 2 × (40, −40) − (40, 20) = (40, −100)
      expect(arrow.points[1]).toMatchObject({ x: 40, y: -100 })
      // B(0.5) = (40, −40) lies on the rendered curve.
      expect(drawing.findActionAt({ x: 40, y: -40 })).toBeTruthy()

      drawing.undo()
      expect(arrow.points).toHaveLength(2)
      expect(arrow.points[1]).toMatchObject({ x: 80, y: 40 })
    })

    it('reshape rect corner keeps opposite corner fixed', () => {
      addRect(10, 10, 100, 80)
      const rect = drawing.findActionAt({ x: 10, y: 10 })!.action
      drawing.setSelection([rect])

      drawing.beginReshape(rect, 'br')
      drawing.updateReshape({ x: 160, y: 120 })
      drawing.endReshape()

      expect(rect.points[0]).toMatchObject({ x: 10, y: 10 })
      expect(rect.points[1]).toMatchObject({ x: 160, y: 120 })
    })

    it('cancelReshape restores geometry', () => {
      drawing.currentTool.value = 'arrow'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 80, y: 40 })
      drawing.endDraw()
      const arrow = drawing.findActionAt({ x: 40, y: 20 })!.action
      const p1 = { ...arrow.points[1] }

      drawing.setSelection([arrow])
      drawing.beginReshape(arrow, 'p0')
      drawing.updateReshape({ x: -20, y: -20 })
      drawing.cancelReshape()

      expect(arrow.points[0]).toMatchObject({ x: 0, y: 0 })
      expect(arrow.points[1]).toMatchObject(p1)
      expect(drawing.canUndo.value).toBe(true) // add only
    })

    it('findReshapeHandleAt requires single reshapeable selection', () => {
      addRect(10, 10, 40, 40)
      addRect(80, 80, 120, 120)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 80, y: 80 })!.action

      drawing.setSelection([a, b])
      expect(drawing.findReshapeHandleAt({ x: 10, y: 10 })).toBeNull()

      drawing.setSelection([a])
      expect(drawing.findReshapeHandleAt({ x: 10, y: 10 })?.id).toBe('tl')
    })

    it('rotate handle turns a rect and supports undo', () => {
      // Non-square so 90° rotation clearly changes which edges are hittable.
      addRect(0, 0, 100, 40)
      const rect = drawing.findActionAt({ x: 0, y: 0 })!.action
      drawing.setSelection([rect])

      const rotate = drawing.findReshapeHandleAt({ x: 50, y: -28 })
      expect(rotate?.id).toBe('rotate')

      drawing.beginReshape(rect, 'rotate', { x: 50, y: -28 })
      drawing.updateReshape({ x: 100, y: 20 }, false)
      drawing.endReshape()

      expect(rect.rotation).toBeCloseTo(Math.PI / 2, 5)
      expect(rect.points[0]).toMatchObject({ x: 0, y: 0 })
      expect(rect.points[1]).toMatchObject({ x: 100, y: 40 })
      // Left mid of the unrotated rect misses; the rotated left edge sits near (50, -30).
      expect(drawing.findActionAt({ x: 0, y: 20 })).toBeNull()
      expect(drawing.findActionAt({ x: 50, y: -30 })).toBeTruthy()

      drawing.undo()
      expect(rect.rotation ?? 0).toBe(0)
    })

    it('group rotate turns every selected shape around the group centre and undoes', () => {
      addRect(0, 0, 40, 40)
      addRect(100, 0, 140, 40)
      const a = drawing.findActionAt({ x: 0, y: 0 })!.action
      const b = drawing.findActionAt({ x: 100, y: 0 })!.action

      drawing.setSelection([a])
      expect(drawing.findGroupReshapeHandleAt({ x: 20, y: -8 })).toBeNull()

      drawing.setSelection([a, b])
      // Tight union box: x 0…140, y 0…40 → centre (70, 20).
      const rotate = drawing.findGroupReshapeHandleAt({ x: 70, y: -28 })
      expect(rotate?.id).toBe('rotate')
      expect(drawing.findGroupReshapeHandleAt({ x: 0, y: 0 })?.id).toBe('tl')

      drawing.beginGroupReshape('rotate', { x: 70, y: -28 })
      // Start angle points up; moving right of the centre is a +90° turn.
      drawing.updateReshape({ x: 140, y: 20 }, false)
      drawing.endReshape()

      expect(a.rotation).toBeCloseTo(Math.PI / 2, 5)
      expect(b.rotation).toBeCloseTo(Math.PI / 2, 5)
      expect(a.points[0]).toMatchObject({ x: 50, y: -50 })
      expect(a.points[1]).toMatchObject({ x: 90, y: -10 })
      expect(b.points[0]).toMatchObject({ x: 50, y: 50 })
      expect(b.points[1]).toMatchObject({ x: 90, y: 90 })

      drawing.undo()
      expect(a.rotation ?? 0).toBeCloseTo(0, 5)
      expect(b.rotation ?? 0).toBeCloseTo(0, 5)
      expect(a.points[0]).toMatchObject({ x: 0, y: 0 })
      expect(b.points[1]).toMatchObject({ x: 140, y: 40 })

      drawing.redo()
      expect(a.rotation).toBeCloseTo(Math.PI / 2, 5)
      expect(a.points[0]).toMatchObject({ x: 50, y: -50 })
      expect(b.points[1]).toMatchObject({ x: 90, y: 90 })
    })

    it('undo after a blank deselect re-selects the transformed group', () => {
      addRect(0, 0, 40, 40)
      addRect(100, 0, 140, 40)
      const a = drawing.findActionAt({ x: 0, y: 0 })!.action
      const b = drawing.findActionAt({ x: 100, y: 0 })!.action
      drawing.setSelection([a, b])
      drawing.beginGroupReshape('rotate', { x: 70, y: -28 })
      drawing.updateReshape({ x: 140, y: 20 }, false)
      drawing.endReshape()

      // Clicking empty space clears the selection without creating an undo entry.
      drawing.setSelection([])
      expect(drawing.selectedActions.value).toEqual([])

      drawing.currentTool.value = 'select'
      drawing.undo()
      expect(drawing.selectedActions.value).toEqual([a, b])
      expect(a.rotation ?? 0).toBeCloseTo(0, 5)

      drawing.redo()
      expect(drawing.selectedActions.value).toEqual([a, b])
      expect(a.rotation).toBeCloseTo(Math.PI / 2, 5)
    })

    it('group scale resizes every selected shape from the opposite corner and undoes', () => {
      addRect(0, 0, 40, 40)
      addRect(100, 0, 140, 40)
      const a = drawing.findActionAt({ x: 0, y: 0 })!.action
      const b = drawing.findActionAt({ x: 100, y: 0 })!.action
      drawing.setSelection([a, b])

      expect(drawing.findGroupReshapeHandleAt({ x: 0, y: 0 })?.id).toBe('tl')
      drawing.beginGroupReshape('tl', { x: 0, y: 0 })
      // Anchor stays at the opposite corner (140, 40); this pointer halves both axes.
      drawing.updateReshape({ x: 70, y: 20 }, false)
      drawing.endReshape()

      expect(a.points[0]).toMatchObject({ x: 70, y: 20 })
      expect(a.points[1]).toMatchObject({ x: 90, y: 40 })
      expect(b.points[0]).toMatchObject({ x: 120, y: 20 })
      expect(b.points[1]).toMatchObject({ x: 140, y: 40 })

      drawing.undo()
      expect(a.points[0]).toMatchObject({ x: 0, y: 0 })
      expect(a.points[1]).toMatchObject({ x: 40, y: 40 })
      expect(b.points[0]).toMatchObject({ x: 100, y: 0 })
      expect(b.points[1]).toMatchObject({ x: 140, y: 40 })
    })

    it('multi-selection frame is draggable across the gaps between members', () => {
      addRect(0, 0, 40, 40)
      addRect(100, 0, 140, 40)
      const a = drawing.findActionAt({ x: 0, y: 0 })!.action
      const b = drawing.findActionAt({ x: 100, y: 0 })!.action
      drawing.setSelection([a, b])

      // The gap between both rects belongs to the group frame.
      expect(drawing.isPointInsideSelectionGroup({ x: 70, y: 20 })).toBe(true)
      expect(drawing.isPointInsideSelectionGroup({ x: 20, y: 20 })).toBe(true)
      expect(drawing.isPointInsideSelectionGroup({ x: 160, y: 20 })).toBe(false)

      drawing.setSelection([a])
      expect(drawing.isPointInsideSelectionGroup({ x: 20, y: 20 })).toBe(false)
    })

    it('multi-selection draws one group frame and reveals only the hovered member', () => {
      addRect(0, 0, 40, 40)
      addRect(100, 0, 140, 40)
      addRect(200, 0, 240, 40)
      const a = drawing.findActionAt({ x: 0, y: 0 })!.action
      const b = drawing.findActionAt({ x: 100, y: 0 })!.action
      const c = drawing.findActionAt({ x: 200, y: 0 })!.action
      drawing.setSelection([a, b])

      const ctx = previewCanvas.getContext('2d') as unknown as {
        strokeRect: { mock: { calls: unknown[][] }; mockClear: () => void }
        fillRect: { mock: { calls: unknown[][] }; mockClear: () => void }
        arc: { mock: { calls: unknown[][] }; mockClear: () => void }
      }
      const countFrames = () => {
        ctx.strokeRect.mockClear()
        ctx.fillRect.mockClear()
        ctx.arc.mockClear()
        drawing.redrawAll()
        return { strokes: ctx.strokeRect.mock.calls.length, corners: ctx.fillRect.mock.calls.length }
      }

      // One dashed group frame + four corner handle outlines; no per-item frames.
      expect(countFrames()).toEqual({ strokes: 5, corners: 4 })

      // Hovering a selected member adds its own frame; nothing else changes.
      drawing.setSelectionHover(a)
      expect(countFrames()).toEqual({ strokes: 6, corners: 4 })

      // Hovering an unselected action adds nothing.
      drawing.setSelectionHover(c)
      expect(countFrames()).toEqual({ strokes: 5, corners: 4 })

      drawing.setSelectionHover(null)
      expect(countFrames()).toEqual({ strokes: 5, corners: 4 })
    })

    it('reshape pen bbox scales points and keeps attached erasers undoably', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 100, y: 0 })
      drawing.draw({ x: 100, y: 100 })
      drawing.endDraw()
      const pen = drawing.findActionAt({ x: 50, y: 0 })!.action
      const beforePts = pen.points.map((p) => ({ x: p.x, y: p.y }))
      const xs = beforePts.map((p) => p.x)
      const ys = beforePts.map((p) => p.y)
      const x0 = Math.min(...xs)
      const y0 = Math.min(...ys)
      const x1 = Math.max(...xs)
      const y1 = Math.max(...ys)
      pen.attachedErasers = [
        {
          tool: 'eraser',
          color: '#000',
          lineWidth: 10,
          opacity: 1,
          points: [
            { x: (x0 + x1) / 2, y: y0 },
            { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
          ],
        },
      ]
      const eraserBefore = pen.attachedErasers[0].points.map((p) => ({ x: p.x, y: p.y }))

      drawing.setSelection([pen])
      expect(drawing.findReshapeHandleAt({ x: x1, y: y1 })?.id).toBe('br')

      const nx1 = x1 + (x1 - x0)
      const ny1 = y1 + (y1 - y0)
      drawing.beginReshape(pen, 'br')
      drawing.updateReshape({ x: nx1, y: ny1 }, false)
      drawing.endReshape()

      expect(Math.max(...pen.points.map((p) => p.x))).toBeCloseTo(nx1, 5)
      expect(Math.max(...pen.points.map((p) => p.y))).toBeCloseTo(ny1, 5)
      expect(pen.attachedErasers).toHaveLength(1)
      expect(pen.attachedErasers![0].points[1].x).toBeCloseTo(eraserBefore[1].x * 2 - x0, 5)
      expect(pen.attachedErasers![0].points[1].y).toBeCloseTo(eraserBefore[1].y * 2 - y0, 5)

      drawing.undo()
      expect(pen.points.map((p) => ({ x: p.x, y: p.y }))).toEqual(beforePts)
      expect(pen.attachedErasers![0].points.map((p) => ({ x: p.x, y: p.y }))).toEqual(eraserBefore)
    })
  })

  describe('shape fill', () => {
    function addShape(tool: 'rect' | 'ellipse' | 'line', x0: number, y0: number, x1: number, y1: number) {
      drawing.currentTool.value = tool
      drawing.startDraw({ x: x0, y: y0 })
      drawing.draw({ x: x1, y: y1 })
      drawing.endDraw()
      // An ellipse does not pass through its drag corner; probe its rightmost point.
      const probe = tool === 'ellipse' ? { x: x1, y: (y0 + y1) / 2 } : { x: x0, y: y0 }
      return drawing.findActionAt(probe)!.action
    }

    it('records the session fill on rect / ellipse only, and selects filled shapes from inside', () => {
      drawing.setShapeFill(0.25)

      const rect = addShape('rect', 10, 10, 110, 110)
      expect(rect.fill).toBe(0.25)
      // Translucent shapes are picked from inside just like solid ones.
      expect(drawing.findActionAt({ x: 60, y: 60 })?.action).toBe(rect)
      // Outline-only lookup (drag hover with a drawing tool) leaves the interior drawable.
      expect(drawing.findActionAt({ x: 60, y: 60 }, 0, false)).toBeNull()
      expect(drawing.findActionAt({ x: 10, y: 60 }, 0, false)?.action).toBe(rect)

      drawing.setShapeFill(1)
      const ellipse = addShape('ellipse', 200, 10, 300, 110)
      expect(ellipse.fill).toBe(1)

      const line = addShape('line', 0, 200, 100, 200)
      expect(line.fill).toBeUndefined()

      drawing.setShapeFill(0)
      const outline = addShape('rect', 400, 10, 500, 110)
      expect(outline.fill).toBeUndefined()
      expect(drawing.findActionAt({ x: 450, y: 60 })).toBeNull()
    })

    it('snaps an off-grid session fill to the nearest level', () => {
      drawing.setShapeFill(0.6)
      expect(drawing.shapeFill.value).toBe(0.5)
    })

    it('can switch fill mid-gesture on a shape', () => {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 40, y: 30 })
      drawing.setShapeFill(0.75)
      drawing.endDraw()
      const rect = drawing.findActionAt({ x: 0, y: 0 })!.action
      expect(rect.fill).toBe(0.75)
      // Adding a fill mid-gesture preserves the enabled outline.
      expect(rect.borderless).toBeUndefined()
    })

    it('clears fill mid-gesture when the session goes back to outline', () => {
      drawing.setShapeFill(0.5)
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 40, y: 30 })
      drawing.setShapeFill(0)
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 0, y: 0 })!.action.fill).toBeUndefined()
    })

    it('returns false without a fillable selection', () => {
      expect(drawing.cycleSelectedFill(1)).toBe(false)

      const line = addShape('line', 0, 200, 100, 200)
      drawing.setSelection([line])
      expect(drawing.cycleSelectedFill(1)).toBe(false)
      expect(line.fill).toBeUndefined()
      expect(drawing.shapeFill.value).toBe(0)
    })

    it('steps the selected shapes through every level, skips other tools, and is undoable', () => {
      const rect = addShape('rect', 10, 10, 80, 60)
      const ellipse = addShape('ellipse', 200, 10, 300, 110)
      const line = addShape('line', 0, 200, 100, 200)
      drawing.setSelection([rect, ellipse, line])

      expect(drawing.cycleSelectedFill(1)).toBe(true)
      expect(rect.fill).toBe(0.25)
      expect(ellipse.fill).toBe(0.25)
      expect(line.fill).toBeUndefined()
      expect(drawing.shapeFill.value).toBe(0.25)

      drawing.cycleSelectedFill(1)
      drawing.cycleSelectedFill(1)
      drawing.cycleSelectedFill(1)
      expect(rect.fill).toBe(1)

      drawing.undo()
      expect(rect.fill).toBe(0.75)
      expect(ellipse.fill).toBe(0.75)
      drawing.redo()
      expect(rect.fill).toBe(1)

      // Solid wraps back to outline.
      drawing.cycleSelectedFill(1)
      expect(rect.fill).toBeUndefined()
      expect(drawing.shapeFill.value).toBe(0)
    })

    it('steps backward and wraps from outline to solid', () => {
      const rect = addShape('rect', 10, 10, 80, 60)
      drawing.setSelection([rect])

      drawing.cycleSelectedFill(-1)
      expect(rect.fill).toBe(1)
      drawing.cycleSelectedFill(-1)
      expect(rect.fill).toBe(0.75)

      drawing.undo()
      expect(rect.fill).toBe(1)
      drawing.undo()
      expect(rect.fill).toBeUndefined()
    })

    it('refuses a session border change without a fill, and records it on the next filled shape', () => {
      expect(drawing.setShapeBorderless(true)).toBe(false)
      expect(drawing.shapeBorderless.value).toBe(false)

      drawing.setShapeFill(0.25)
      expect(drawing.setShapeBorderless(true)).toBe(true)
      const rect = addShape('rect', 10, 10, 110, 110)
      expect(rect.borderless).toBe(true)
      // Still selectable from inside and from its (invisible) edge.
      expect(drawing.findActionAt({ x: 60, y: 60 })?.action).toBe(rect)
      expect(drawing.findActionAt({ x: 10, y: 60 })?.action).toBe(rect)

      const line = addShape('line', 0, 200, 100, 200)
      expect(line.borderless).toBeUndefined()
    })

    it('restores the border when the session fill goes back to outline', () => {
      drawing.setShapeFill(0.5)
      drawing.setShapeBorderless(true)
      drawing.setShapeFill(0)
      expect(drawing.shapeBorderless.value).toBe(false)
      expect(addShape('rect', 10, 10, 110, 110).borderless).toBeUndefined()
    })

    it('preserves outline visibility when changing fill opacity across all levels', () => {
      // Transitioning from 0% to 25% (F) keeps the outline enabled.
      drawing.setShapeFill(0.25)
      expect(drawing.shapeBorderless.value).toBe(false)
      expect(addShape('rect', 10, 10, 110, 110).borderless).toBeUndefined()

      // Transitioning from 0% to 100% (Shift+F) also keeps the outline enabled.
      drawing.setShapeFill(0)
      drawing.setShapeFill(1)
      expect(drawing.shapeBorderless.value).toBe(false)
      expect(addShape('rect', 200, 10, 300, 110).borderless).toBeUndefined()

      // Explicitly disabling the outline via B is preserved across non-zero fill levels.
      expect(drawing.setShapeBorderless(true)).toBe(true)
      drawing.setShapeFill(0.5)
      expect(drawing.shapeBorderless.value).toBe(true)
      expect(addShape('rect', 400, 10, 500, 110).borderless).toBe(true)

      // Returning to 0% restores the outline so the shape stays visible; increasing fill keeps it on.
      drawing.setShapeFill(0)
      expect(drawing.shapeBorderless.value).toBe(false)
      drawing.setShapeFill(0.75)
      expect(drawing.shapeBorderless.value).toBe(false)
    })

    it('preserves session outline visibility when cycling a selected outline shape to filled', () => {
      const rect = addShape('rect', 10, 10, 80, 60)
      drawing.setSelection([rect])

      // 0% → 25% (F)
      expect(drawing.cycleSelectedFill(1)).toBe(true)
      expect(rect.fill).toBe(0.25)
      expect(rect.borderless).toBeUndefined()
      expect(drawing.shapeBorderless.value).toBe(false)

      // Back to 0%, then 0% → 100% (Shift+F)
      expect(drawing.cycleSelectedFill(-1)).toBe(true)
      expect(rect.fill).toBeUndefined()
      expect(drawing.shapeBorderless.value).toBe(false)

      expect(drawing.cycleSelectedFill(-1)).toBe(true)
      expect(rect.fill).toBe(1)
      expect(rect.borderless).toBeUndefined()
      expect(drawing.shapeBorderless.value).toBe(false)
    })

    it('toggles the border on selected filled shapes, and is undoable', () => {
      const rect = addShape('rect', 10, 10, 80, 60)
      const ellipse = addShape('ellipse', 200, 10, 300, 110)
      rect.fill = 0.25
      ellipse.fill = 1
      drawing.setSelection([rect, ellipse])

      expect(drawing.toggleSelectedBorder()).toBe('borderless')
      expect(rect.borderless).toBe(true)
      expect(ellipse.borderless).toBe(true)
      drawing.undo()
      expect(rect.borderless).toBeUndefined()
      expect(ellipse.borderless).toBeUndefined()
      drawing.redo()
      expect(rect.borderless).toBe(true)
      expect(drawing.toggleSelectedBorder()).toBe('bordered')
      expect(rect.borderless).toBeUndefined()
    })

    it('skips unfilled shapes in the selection and reports when nothing is filled', () => {
      const outline = addShape('rect', 10, 10, 80, 60)
      const filled = addShape('ellipse', 200, 10, 300, 110)
      drawing.setSelection([outline])
      expect(drawing.toggleSelectedBorder()).toBe('needsFill')
      expect(outline.borderless).toBeUndefined()

      filled.fill = 0.5
      drawing.setSelection([outline, filled])
      expect(drawing.toggleSelectedBorder()).toBe('borderless')
      expect(outline.borderless).toBeUndefined()
      expect(filled.borderless).toBe(true)

      const line = addShape('line', 0, 200, 100, 200)
      drawing.setSelection([line])
      expect(drawing.toggleSelectedBorder()).toBe('none')
    })

    it('restores the border when F takes a selected borderless shape back to outline, in one undo step', () => {
      const rect = addShape('rect', 10, 10, 80, 60)
      rect.fill = 1
      rect.borderless = true
      drawing.setSelection([rect])

      drawing.cycleSelectedFill(1)
      expect(rect.fill).toBeUndefined()
      expect(rect.borderless).toBeUndefined()
      drawing.undo()
      expect(rect.fill).toBe(1)
      expect(rect.borderless).toBe(true)

      // Stepping between fill levels keeps the shape borderless.
      drawing.cycleSelectedFill(-1)
      expect(rect.fill).toBe(0.75)
      expect(rect.borderless).toBe(true)
    })

    it('picks ink showing through a translucent fill, but not ink hidden under a solid block', () => {
      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 20, y: 60 })
      drawing.draw({ x: 100, y: 60 })
      drawing.endDraw()
      const line = drawing.findActionAt({ x: 60, y: 60 })!.action

      drawing.setShapeFill(0.25)
      const highlight = addShape('rect', 0, 0, 120, 120)
      expect(drawing.findActionAt({ x: 60, y: 60 })?.action).toBe(line)
      // Empty interior still grabs the highlight.
      expect(drawing.findActionAt({ x: 60, y: 100 })?.action).toBe(highlight)

      highlight.fill = 1
      expect(drawing.findActionAt({ x: 60, y: 60 })?.action).toBe(highlight)
    })

    it('makes a mixed selection follow the first shape', () => {
      const rect = addShape('rect', 10, 10, 80, 60)
      const ellipse = addShape('ellipse', 200, 10, 300, 110)
      ellipse.fill = 0.25
      drawing.setSelection([rect, ellipse])

      drawing.cycleSelectedFill(1)
      expect(rect.fill).toBe(0.25)
      expect(ellipse.fill).toBe(0.25)

      // Only the rect changed, so undo restores the mixed state.
      drawing.undo()
      expect(rect.fill).toBeUndefined()
      expect(ellipse.fill).toBe(0.25)
    })
  })

  describe('selected dash style', () => {
    function addRect(x0: number, y0: number, x1: number, y1: number) {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: x0, y: y0 })
      drawing.draw({ x: x1, y: y1 })
      drawing.endDraw()
      return drawing.findActionAt({ x: x0, y: y0 })!.action
    }

    it('returns false without a dashable selection', () => {
      expect(drawing.cycleSelectedDashStyle(1)).toBe(false)

      drawing.addTextAction('T', 100, 100, 0, 24, '#000000')
      const text = drawing.findActionAt({ x: 150, y: 100 })!.action
      drawing.setSelection([text])
      expect(drawing.cycleSelectedDashStyle(1)).toBe(false)
      expect(text.dashStyle).toBeUndefined()
    })

    it('cycles a selected shape and is undoable', () => {
      const rect = addRect(10, 10, 80, 60)
      drawing.setSelection([rect])

      expect(drawing.cycleSelectedDashStyle(1)).toBe(true)
      expect(rect.dashStyle).toBe('dashed')
      expect(drawing.shapeDashStyle.value).toBe('dashed')

      drawing.cycleSelectedDashStyle(1)
      expect(rect.dashStyle).toBe('dotted')

      drawing.cycleSelectedDashStyle(1)
      expect(rect.dashStyle).toBeUndefined()
      expect(drawing.shapeDashStyle.value).toBe('solid')

      // Shift+D reverses the direction.
      drawing.cycleSelectedDashStyle(-1)
      expect(rect.dashStyle).toBe('dotted')

      drawing.undo()
      expect(rect.dashStyle).toBeUndefined()
      drawing.redo()
      expect(rect.dashStyle).toBe('dotted')
    })

    it('applies to every selected dashable action and skips text', () => {
      const rect = addRect(10, 10, 80, 60)
      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 0, y: 120 })
      drawing.draw({ x: 100, y: 120 })
      drawing.endDraw()
      const line = drawing.findActionAt({ x: 50, y: 120 })!.action
      drawing.addTextAction('T', 150, 120, 0, 24, '#000000')
      const text = drawing.findActionAt({ x: 180, y: 120 })!.action

      drawing.setSelection([rect, line, text])
      drawing.cycleSelectedDashStyle(1)

      expect(rect.dashStyle).toBe('dashed')
      expect(line.dashStyle).toBe('dashed')
      expect(text.dashStyle).toBeUndefined()
    })

    it('cycles dash style on bent hold-locked ink without losing the bend handle', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0, pressure: 0.5, pointerType: 'pen' })
      for (let i = 1; i <= 10; i++) {
        drawing.draw({ x: i * 8, y: 0, pressure: 0.5, pointerType: 'pen' })
      }
      vi.advanceTimersByTime(500)
      drawing.draw({ x: 80, y: 0, pressure: 0.5, pointerType: 'pen' })
      drawing.endDraw()
      vi.useRealTimers()

      const ink = drawing.findActionAt({ x: 40, y: 0 })!.action
      drawing.setSelection([ink])
      drawing.beginReshape(ink, 'bend', { x: 40, y: 0 })
      drawing.updateReshape({ x: 40, y: -60 })
      drawing.endReshape()
      expect(ink.points).toHaveLength(3)

      expect(drawing.cycleSelectedDashStyle(1)).toBe(true)
      expect(ink.dashStyle).toBe('dashed')
      expect(drawing.findReshapeHandleAt({ x: 40, y: -60 })?.id).toBe('bend')

      drawing.undo()
      expect(ink.dashStyle).toBeUndefined()
      expect(ink.points).toHaveLength(3)
    })
  })

  describe('selected color', () => {
    function addRect(x0: number, y0: number, x1: number, y1: number) {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: x0, y: y0 })
      drawing.draw({ x: x1, y: y1 })
      drawing.endDraw()
      return drawing.findActionAt({ x: x0, y: y0 })!.action
    }

    it('returns false without a selection', () => {
      expect(drawing.cycleSelectedColor(1)).toBe(false)
      expect(drawing.cycleSelectedColor(-1)).toBe(false)
    })

    it('applies an explicit swatch color to the selection', () => {
      const rect = addRect(10, 10, 80, 60)
      drawing.setSelection([rect])

      expect(drawing.setSelectedColor('#5856D6')).toBe(true)
      expect(rect.color).toBe('#5856D6')
      expect(drawing.currentColor.value).toBe('#5856D6')

      drawing.undo()
      expect(rect.color).toBe('#FF0000')
    })

    it('returns false for an explicit color without a selection', () => {
      expect(drawing.setSelectedColor('#5856D6')).toBe(false)
      expect(drawing.currentColor.value).toBe('#FF0000')
    })

    it('cycles the selected color and is undoable', () => {
      const rect = addRect(10, 10, 80, 60)
      // Start from a palette entry so the cycle direction is unambiguous.
      rect.color = '#FF3B30'
      drawing.setSelection([rect])

      expect(drawing.cycleSelectedColor(1)).toBe(true)
      expect(rect.color).toBe('#FF6B35')
      expect(drawing.currentColor.value).toBe('#FF6B35')

      drawing.cycleSelectedColor(-1)
      expect(rect.color).toBe('#FF3B30')

      // Q wraps from the first palette entry to the last.
      drawing.cycleSelectedColor(-1)
      expect(rect.color).toBe('#000000')

      drawing.undo()
      expect(rect.color).toBe('#FF3B30')
      drawing.redo()
      expect(rect.color).toBe('#000000')
    })

    it('recolors every selected action including text', () => {
      const rect = addRect(10, 10, 80, 60)
      rect.color = '#FF3B30'
      drawing.addTextAction('T', 150, 120, 0, 24, '#FF3B30')
      const text = drawing.findActionAt({ x: 180, y: 120 })!.action

      drawing.setSelection([rect, text])
      drawing.cycleSelectedColor(1)

      expect(rect.color).toBe('#FF6B35')
      expect(text.color).toBe('#FF6B35')
    })

    it('recolors bent hold-locked ink without losing the curve', () => {
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0, pressure: 0.5, pointerType: 'pen' })
      for (let i = 1; i <= 10; i++) {
        drawing.draw({ x: i * 8, y: 0, pressure: 0.5, pointerType: 'pen' })
      }
      vi.advanceTimersByTime(500)
      drawing.draw({ x: 80, y: 0, pressure: 0.5, pointerType: 'pen' })
      drawing.endDraw()
      vi.useRealTimers()

      const ink = drawing.findActionAt({ x: 40, y: 0 })!.action
      drawing.setSelection([ink])
      drawing.beginReshape(ink, 'bend', { x: 40, y: 0 })
      drawing.updateReshape({ x: 40, y: -60 })
      drawing.endReshape()
      ink.color = '#FF3B30'
      const before = ink.color

      expect(drawing.cycleSelectedColor(1)).toBe(true)
      expect(ink.color).not.toBe(before)
      expect(ink.points).toHaveLength(3)
      expect(drawing.findReshapeHandleAt({ x: 40, y: -60 })?.id).toBe('bend')

      drawing.undo()
      expect(ink.color).toBe(before)
      expect(ink.points).toHaveLength(3)
    })

    it('follows a custom palette order', () => {
      const rect = addRect(10, 10, 80, 60)
      rect.color = '#FF3B30'
      drawing.setSelection([rect])
      const palette = ['#FF3B30', '#34C759', '#007AFF']

      drawing.cycleSelectedColor(1, palette)
      expect(rect.color).toBe('#34C759')
      drawing.cycleSelectedColor(-1, palette)
      drawing.cycleSelectedColor(-1, palette)
      expect(rect.color).toBe('#007AFF')
    })

    it('falls back to the first palette color for custom colors', () => {
      const rect = addRect(10, 10, 80, 60)
      rect.color = '#123456'
      drawing.setSelection([rect])

      drawing.cycleSelectedColor(-1)
      expect(rect.color).toBe('#FF3B30')
    })
  })

  describe('live color change while drawing', () => {
    it('updates session color without touching committed annotations when idle', () => {
      drawing.currentTool.value = 'rect'
      drawing.currentColor.value = '#FF3B30'
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 80, y: 60 })
      drawing.endDraw()
      const committed = drawing.findActionAt({ x: 10, y: 10 })!.action

      drawing.setColor('#007AFF')
      expect(drawing.currentColor.value).toBe('#007AFF')
      expect(drawing.getActiveStrokeColor()).toBeNull()
      expect(committed.color).toBe('#FF3B30')
    })

    it('recolors in-progress shapes without interrupting geometry or touching earlier annotations', () => {
      drawing.currentTool.value = 'rect'
      drawing.currentColor.value = '#FF3B30'
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 60, y: 60 })
      drawing.endDraw()
      const prior = drawing.findActionAt({ x: 10, y: 10 })!.action

      for (const tool of ['rect', 'ellipse', 'line', 'arrow'] as const) {
        drawing.currentTool.value = tool
        drawing.currentColor.value = '#FF3B30'
        drawing.startDraw({ x: 120, y: 120 })
        drawing.draw({ x: 220, y: 200 })

        drawing.setColor('#34C759')
        expect(drawing.isDrawing.value).toBe(true)
        expect(drawing.currentColor.value).toBe('#34C759')
        expect(drawing.getActiveStrokeColor()).toBe('#34C759')

        drawing.draw({ x: 260, y: 240 })
        drawing.endDraw()

        const hitPt = tool === 'ellipse' ? { x: 190, y: 120 } : { x: 120, y: 120 }
        const committed = drawing.findActionAt(hitPt)!.action
        expect(committed.tool).toBe(tool)
        expect(committed.color).toBe('#34C759')
        expect(committed.points[0]).toMatchObject({ x: 120, y: 120 })
        expect(committed.points[committed.points.length - 1]).toMatchObject({ x: 260, y: 240 })
        expect(prior.color).toBe('#FF3B30')

        // Single undo entry removes the newly committed shape cleanly.
        drawing.undo()
        expect(drawing.findActionAt(hitPt)).toBeNull()
        expect(prior.color).toBe('#FF3B30')
      }
    })

    it('recolors in-progress pen, highlighter, dashed pen, and hold-locked strokes', () => {
      for (const tool of ['pen', 'highlighter'] as const) {
        drawing.currentTool.value = tool
        drawing.currentColor.value = '#FF3B30'
        drawing.startDraw({ x: 20, y: 20 })
        drawing.draw({ x: 60, y: 20 })
        drawing.draw({ x: 100, y: 20 })

        const countBefore = drawing.getActiveStrokePointCount()
        drawing.setColor('#007AFF')
        expect(drawing.isDrawing.value).toBe(true)
        expect(drawing.getActiveStrokeColor()).toBe('#007AFF')
        expect(drawing.getActiveStrokePointCount()).toBe(countBefore)

        drawing.draw({ x: 140, y: 20 })
        drawing.endDraw()

        const committed = drawing.findActionAt({ x: 60, y: 20 }, 15)!.action
        expect(committed.tool).toBe(tool)
        expect(committed.color).toBe('#007AFF')
        expect(committed.points.length).toBeGreaterThan(countBefore)
        drawing.undo()
      }

      // Dashed pen mid-stroke
      drawing.currentTool.value = 'pen'
      drawing.currentColor.value = '#FF3B30'
      drawing.setShapeDashStyle('dashed')
      drawing.startDraw({ x: 20, y: 80 })
      drawing.draw({ x: 100, y: 80 })
      drawing.setColor('#FFCC00')
      expect(drawing.getActiveStrokeColor()).toBe('#FFCC00')
      drawing.draw({ x: 180, y: 80 })
      drawing.endDraw()
      drawing.setShapeDashStyle('solid')
      const dashed = drawing.findActionAt({ x: 100, y: 80 }, 15)!.action
      expect(dashed.color).toBe('#FFCC00')
      expect(dashed.dashStyle).toBe('dashed')
      drawing.undo()

      // Hold-locked straight ink stroke mid-stroke
      vi.useFakeTimers()
      drawing.currentTool.value = 'pen'
      drawing.currentColor.value = '#FF3B30'
      drawing.startDraw({ x: 20, y: 140, pressure: 0.5, pointerType: 'pen' })
      for (let i = 1; i <= 10; i++) {
        drawing.draw({ x: 20 + i * 8, y: 140, pressure: 0.5, pointerType: 'pen' })
      }
      vi.advanceTimersByTime(500)
      expect(drawing.isStrokeLineLocked()).toBe(true)
      drawing.setColor('#AF52DE')
      expect(drawing.getActiveStrokeColor()).toBe('#AF52DE')
      drawing.draw({ x: 160, y: 140, pressure: 0.5, pointerType: 'pen' })
      drawing.endDraw()
      vi.useRealTimers()
      const locked = drawing.findActionAt({ x: 90, y: 140 }, 15)!.action
      expect(locked.color).toBe('#AF52DE')
      expect(locked.lockedLine).toBe(true)
    })

    it('recolors an active laser stroke and leaves eraser color untouched', () => {
      drawing.currentTool.value = 'laser'
      drawing.currentColor.value = '#FF3B30'
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 50, y: 50 })
      drawing.setColor('#34C759')
      expect(drawing.isDrawing.value).toBe(true)
      expect(drawing.getActiveStrokeColor()).toBe('#34C759')
      drawing.endDraw()

      drawing.currentTool.value = 'eraser'
      drawing.currentColor.value = '#FF3B30'
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 50, y: 50 })
      drawing.setColor('#007AFF')
      expect(drawing.currentColor.value).toBe('#007AFF')
      expect(drawing.getActiveStrokeColor()).toBe('rgba(0,0,0,1)')
      drawing.endDraw()
    })
  })

  describe('independent shape fill color', () => {
    it('enables fill with border when setting a fill color on an outline-only shape mid-draw', () => {
      drawing.currentTool.value = 'rect'
      drawing.currentColor.value = '#FF3B30'
      drawing.startDraw({ x: 20, y: 20 })
      drawing.draw({ x: 140, y: 100 })

      drawing.setShapeFillColor('#007AFF')
      expect(drawing.isDrawing.value).toBe(true)
      expect(drawing.shapeFillColor.value).toBe('#007AFF')
      expect(drawing.shapeFill.value).toBe(0.25)
      expect(drawing.shapeBorderless.value).toBe(false)
      expect(drawing.getActiveStrokeColor()).toBe('#FF3B30')
      expect(drawing.getActiveStrokeFillColor()).toBe('#007AFF')

      drawing.endDraw()
      const rect = drawing.findActionAt({ x: 80, y: 60 })!.action
      expect(rect.color).toBe('#FF3B30')
      expect(rect.fillColor).toBe('#007AFF')
      expect(rect.fill).toBe(0.25)
      expect(rect.borderless).toBeUndefined()

      // Subsequent ellipse shares the independent fill color.
      drawing.currentTool.value = 'ellipse'
      drawing.startDraw({ x: 200, y: 20 })
      drawing.draw({ x: 320, y: 100 })
      drawing.endDraw()
      const ellipse = drawing.findActionAt({ x: 260, y: 60 })!.action
      expect(ellipse.color).toBe('#FF3B30')
      expect(ellipse.fillColor).toBe('#007AFF')
    })

    it('paints outline and fill with separate colors when fillColor is set', () => {
      const frames: (() => void)[] = []
      let frameId = 1
      vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
        frames.push(cb)
        return frameId++
      })
      const flush = () => {
        const pending = frames.splice(0)
        for (const cb of pending) cb()
      }

      try {
        const ctx = previewCanvas.getContext('2d') as unknown as {
          strokeStyle: string
          fillStyle: string
          fill: ReturnType<typeof vi.fn>
          stroke: ReturnType<typeof vi.fn>
        }
        const seenFillStyles: string[] = []
        const seenStrokeStyles: string[] = []
        ctx.fill.mockImplementation(() => {
          seenFillStyles.push(ctx.fillStyle)
        })
        ctx.stroke.mockImplementation(() => {
          seenStrokeStyles.push(ctx.strokeStyle)
        })

        drawing.currentTool.value = 'rect'
        drawing.currentColor.value = '#FF3B30'
        drawing.startDraw({ x: 20, y: 20 })
        drawing.draw({ x: 140, y: 100 })
        flush()

        seenFillStyles.length = 0
        seenStrokeStyles.length = 0
        drawing.setShapeFillColor('#34C759')
        flush()

        expect(seenFillStyles).toEqual(['#34C759'])
        expect(seenStrokeStyles).toEqual(['#FF3B30'])
        drawing.endDraw()
      } finally {
        vi.stubGlobal('requestAnimationFrame', syncRequestAnimationFrame)
      }
    })

    it('resets fill color to follow stroke color when set to null', () => {
      drawing.currentTool.value = 'rect'
      drawing.currentColor.value = '#FF3B30'
      drawing.setShapeFillColor('#007AFF')
      drawing.startDraw({ x: 20, y: 20 })
      drawing.draw({ x: 140, y: 100 })
      drawing.setShapeFillColor(null)
      expect(drawing.getActiveStrokeFillColor()).toBeNull()
      drawing.endDraw()

      const rect = drawing.findActionAt({ x: 80, y: 60 })!.action
      expect(rect.color).toBe('#FF3B30')
      expect(rect.fillColor).toBeUndefined()
    })

    it('cycles and sets fill color on selected fillable shapes with undo/redo', () => {
      drawing.currentTool.value = 'rect'
      drawing.currentColor.value = '#FF3B30'
      drawing.startDraw({ x: 20, y: 20 })
      drawing.draw({ x: 120, y: 100 })
      drawing.endDraw()
      const rect = drawing.findActionAt({ x: 20, y: 20 })!.action

      drawing.currentTool.value = 'line'
      drawing.startDraw({ x: 200, y: 20 })
      drawing.draw({ x: 280, y: 20 })
      drawing.endDraw()
      const line = drawing.findActionAt({ x: 240, y: 20 })!.action

      drawing.setSelection([line])
      expect(drawing.cycleSelectedFillColor(1)).toBe(false)
      expect(drawing.setSelectedFillColor('#007AFF')).toBe(false)

      drawing.setSelection([rect, line])
      expect(drawing.cycleSelectedFillColor(1)).toBe(true)
      expect(rect.color).toBe('#FF3B30')
      expect(rect.fillColor).toBe('#FF6B35')
      expect(rect.fill).toBe(0.25)
      expect(line.fillColor).toBeUndefined()

      drawing.undo()
      expect(rect.fillColor).toBeUndefined()
      expect(rect.fill).toBeUndefined()

      drawing.redo()
      expect(rect.fillColor).toBe('#FF6B35')
      expect(rect.fill).toBe(0.25)
    })

    it('keeps borderless shapes visually responsive when changing stroke color', () => {
      drawing.currentTool.value = 'rect'
      drawing.currentColor.value = '#FF3B30'
      drawing.setShapeFill(1)
      drawing.setShapeBorderless(true)
      drawing.setShapeFillColor('#007AFF')

      drawing.startDraw({ x: 20, y: 20 })
      drawing.draw({ x: 120, y: 100 })
      drawing.setColor('#34C759')
      expect(drawing.getActiveStrokeColor()).toBe('#34C759')
      expect(drawing.getActiveStrokeFillColor()).toBe('#34C759')
      drawing.endDraw()

      const rect = drawing.findActionAt({ x: 70, y: 60 })!.action
      drawing.setSelection([rect])
      drawing.setSelectedColor('#FFCC02')
      expect(rect.color).toBe('#FFCC02')
      expect(rect.fillColor).toBe('#FFCC02')

      drawing.undo()
      expect(rect.color).toBe('#34C759')
      expect(rect.fillColor).toBe('#34C759')
    })

    it('applies session shapeFillColor when F enables or restores color fill mid-gesture', () => {
      drawing.currentTool.value = 'rect'
      drawing.currentColor.value = '#FF3B30'
      drawing.setShapeFillColor('#007AFF')
      // Return to outline-only while keeping the session fill color armed.
      drawing.setShapeFill(0)

      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 100, y: 80 })
      expect(drawing.getActiveStrokeFillColor()).toBeNull()

      // Pressing F mid-drag turns on fill and picks up the armed session fill color.
      drawing.setShapeFill(0.25)
      expect(drawing.getActiveStrokeFillColor()).toBe('#007AFF')

      // Switching to mosaic and back via F mid-drag also keeps the session fill color.
      drawing.setShapeFillMode('mosaic')
      drawing.setShapeFill(1)
      expect(drawing.getActiveStrokeFillColor()).toBe('#007AFF')

      drawing.endDraw()
      const rect = drawing.findActionAt({ x: 50, y: 40 })!.action
      expect(rect.fillColor).toBe('#007AFF')
    })

    it('cycles selected borderless shape color from its visible fillColor', () => {
      drawing.currentTool.value = 'rect'
      drawing.currentColor.value = '#34C759'
      drawing.setShapeFill(1)
      drawing.setShapeBorderless(true)
      drawing.setShapeFillColor('#007AFF')

      drawing.startDraw({ x: 20, y: 20 })
      drawing.draw({ x: 120, y: 100 })
      drawing.endDraw()

      const rect = drawing.findActionAt({ x: 70, y: 60 })!.action
      expect(rect.color).toBe('#34C759')
      expect(rect.fillColor).toBe('#007AFF')

      // Stepping forward from #007AFF lands on #5856D6, not #007AFF (which follows #34C759).
      drawing.setSelection([rect])
      expect(drawing.cycleSelectedColor(1)).toBe(true)
      expect(rect.color).toBe('#5856D6')
      expect(rect.fillColor).toBe('#5856D6')
    })
  })

  describe('selected line width', () => {
    function addRect(x0: number, y0: number, x1: number, y1: number) {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: x0, y: y0 })
      drawing.draw({ x: x1, y: y1 })
      drawing.endDraw()
      return drawing.findActionAt({ x: x0, y: y0 })!.action
    }

    it('returns false without a selection', () => {
      expect(drawing.setSelectedLineWidth(5.47)).toBe(false)
    })

    it('applies a preset to the selected shapes and is undoable', () => {
      const rect = addRect(10, 10, 80, 60)
      expect(rect.lineWidth).toBe(3.25)

      drawing.setSelection([rect])
      expect(drawing.setSelectedLineWidth(5.47)).toBe(true)
      expect(rect.lineWidth).toBe(5.47)
      expect(drawing.lineWidths.value.stroke).toBe(5.47)

      drawing.undo()
      expect(rect.lineWidth).toBe(3.25)
      drawing.redo()
      expect(rect.lineWidth).toBe(5.47)
    })

    it('maps the preset for highlighter strokes', () => {
      drawing.currentTool.value = 'highlighter'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 80, y: 0 })
      drawing.endDraw()
      const ink = drawing.findActionAt({ x: 40, y: 0 })!.action
      expect(ink.lineWidth).toBeCloseTo(22.75, 10)

      drawing.setSelection([ink])
      drawing.setSelectedLineWidth(5.47)
      expect(ink.lineWidth).toBeCloseTo(38.29, 10)
      expect(drawing.lineWidths.value.highlighter).toBe(5.47)
    })

    it('resizes selected text and restores its measured width on undo', () => {
      drawing.addTextAction('T', 100, 100, 0, 24, '#000000')
      const text = drawing.findActionAt({ x: 120, y: 100 })!.action
      const widthBefore = text.textWidth!
      const heightBefore = text.bbox!.y2 - text.bbox!.y1

      drawing.setSelection([text])
      drawing.setSelectedLineWidth(9.2)
      expect(text.fontSize).toBeCloseTo(29.7, 10)
      expect(text.textWidth).toBeCloseTo(widthBefore * (29.7 / 24), 5)
      expect(text.bbox!.y2 - text.bbox!.y1).toBeGreaterThan(heightBefore)

      drawing.undo()
      expect(text.fontSize).toBe(24)
      expect(text.textWidth).toBeCloseTo(widthBefore, 5)
      expect(text.bbox!.y2 - text.bbox!.y1).toBeCloseTo(heightBefore, 5)
    })

    it('applies to every selected sizeable action', () => {
      const rect = addRect(10, 10, 80, 60)
      drawing.addTextAction('T', 150, 120, 0, 24, '#000000')
      const text = drawing.findActionAt({ x: 180, y: 120 })!.action

      drawing.setSelection([rect, text])
      drawing.setSelectedLineWidth(5.47)
      expect(rect.lineWidth).toBe(5.47)
      expect(text.fontSize).toBeCloseTo(21.8, 10)
    })

    it('resizes selected stamps and updates their bbox', () => {
      drawing.addStampAction('1', 100, 100, 18, '#FF0000')
      const stamp = drawing.findActionAt({ x: 100, y: 100 })!.action
      const sizeBefore = stamp.bbox!.x2 - stamp.bbox!.x1

      drawing.setSelection([stamp])
      drawing.setSelectedLineWidth(9.2)
      expect(stamp.fontSize).toBeCloseTo(29.7, 10)
      expect(stamp.bbox!.x2 - stamp.bbox!.x1).toBeGreaterThan(sizeBefore)

      drawing.undo()
      expect(stamp.fontSize).toBe(18)
      expect(stamp.bbox!.x2 - stamp.bbox!.x1).toBeCloseTo(sizeBefore, 5)
    })

    it('scales selected text from a corner handle and restores it on undo', () => {
      drawing.addTextAction('T', 100, 100, 0, 20, '#000000')
      const text = drawing.findActionAt({ x: 110, y: 100 })!.action
      expect(text.tool).toBe('text')
      drawing.setSelection([text])

      // 20px font → 26px line height, 50px measured width → ink box (102, 87)–(152, 113).
      expect(drawing.findReshapeHandleAt({ x: 152, y: 113 })?.id).toBe('br')
      drawing.beginReshape(text, 'br', { x: 152, y: 113 })
      // Drag the BR corner to twice the box size, anchored at the TL corner.
      drawing.updateReshape({ x: 202, y: 139 })
      drawing.endReshape()

      expect(text.fontSize).toBeCloseTo(40, 5)
      expect(text.textWidth).toBeCloseTo(100, 5)
      expect(text.points[0].x).toBeCloseTo(100, 5)
      expect(text.points[0].y).toBeCloseTo(113, 5)

      drawing.undo()
      expect(text.fontSize).toBeCloseTo(20, 5)
      expect(text.textWidth).toBeCloseTo(50, 5)
      expect(text.points[0]).toMatchObject({ x: 100, y: 100 })
    })

    it('keeps free-form text stretch and restores it on undo', () => {
      drawing.addTextAction('T', 100, 100, 0, 20, '#000000')
      const text = drawing.findActionAt({ x: 110, y: 100 })!.action
      drawing.setSelection([text])

      // 50 x 26 ink box → drag BR to 2x wide, 0.5x tall.
      drawing.beginReshape(text, 'br', { x: 152, y: 113 })
      drawing.updateReshape({ x: 202, y: 100 })
      drawing.endReshape()

      expect(text.textWidth).toBeCloseTo(100, 5)
      expect(text.fontSize).toBeCloseTo(10, 5)
      expect(text.stretchX).toBeCloseTo(4, 5)
      expect(text.points[0].x).toBeCloseTo(100, 5)
      expect(text.points[0].y).toBeCloseTo(93.5, 5)

      drawing.undo()
      expect(text.textWidth).toBeCloseTo(50, 5)
      expect(text.fontSize).toBeCloseTo(20, 5)
      expect(text.stretchX ?? 1).toBe(1)
    })

    it('keeps text proportions when Shift locks the corner drag', () => {
      drawing.addTextAction('T', 100, 100, 0, 20, '#000000')
      const text = drawing.findActionAt({ x: 110, y: 100 })!.action
      drawing.setSelection([text])

      // Shift: the larger axis demand (2x wide) wins, so the height follows it.
      drawing.beginReshape(text, 'br', { x: 152, y: 113 })
      drawing.updateReshape({ x: 202, y: 100 }, true)
      drawing.endReshape()

      expect(text.textWidth).toBeCloseTo(100, 5)
      expect(text.fontSize).toBeCloseTo(40, 5)
      expect(text.stretchX).toBeUndefined()
      expect(text.points[0].x).toBeCloseTo(100, 5)
      expect(text.points[0].y).toBeCloseTo(113, 5)

      drawing.undo()
      expect(text.textWidth).toBeCloseTo(50, 5)
      expect(text.fontSize).toBeCloseTo(20, 5)
      expect(text.stretchX ?? 1).toBe(1)
    })

    it('rotates selected text and undoes the angle', () => {
      drawing.addTextAction('T', 100, 100, 0, 20, '#000000')
      const text = drawing.findActionAt({ x: 110, y: 100 })!.action
      drawing.setSelection([text])

      // Rotate handle sits 28px above the top edge midpoint (127, 59).
      expect(drawing.findReshapeHandleAt({ x: 127, y: 59 })?.id).toBe('rotate')
      drawing.beginReshape(text, 'rotate', { x: 127, y: 59 })
      // Pointer to the right of the frame centre → quarter turn.
      drawing.updateReshape({ x: 152, y: 100 }, false)
      drawing.endReshape()

      expect(text.rotation).toBeCloseTo(Math.PI / 2, 5)

      drawing.undo()
      expect(text.rotation ?? 0).toBe(0)
    })

    it('scales selected stamps uniformly from a corner handle', () => {
      drawing.addStampAction('1', 100, 100, 20, '#FF0000')
      const stamp = drawing.findActionAt({ x: 100, y: 100 })!.action
      drawing.setSelection([stamp])

      // Single-char radius = 20 × 0.82 = 16.4 → frame (83.6, 83.6)–(116.4, 116.4).
      expect(drawing.findReshapeHandleAt({ x: 116.4, y: 116.4 })?.id).toBe('br')
      drawing.beginReshape(stamp, 'br', { x: 116.4, y: 116.4 })
      drawing.updateReshape({ x: 149.2, y: 149.2 })
      drawing.endReshape()

      expect(stamp.fontSize).toBeCloseTo(40, 5)
      expect(stamp.points[0].x).toBeCloseTo(116.4, 5)
      expect(stamp.points[0].y).toBeCloseTo(116.4, 5)
    })
  })

  describe('selection nudge', () => {
    function addRect(x0: number, y0: number, x1: number, y1: number) {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: x0, y: y0 })
      drawing.draw({ x: x1, y: y1 })
      drawing.endDraw()
      return drawing.findActionAt({ x: x0, y: y0 })!.action
    }

    it('returns false without a selection', () => {
      expect(drawing.nudgeSelected(1, 0)).toBe(false)
    })

    it('moves the selection and is undoable', () => {
      const rect = addRect(10, 10, 80, 60)
      const before = rect.points.map((p) => ({ x: p.x, y: p.y }))
      drawing.setSelection([rect])

      expect(drawing.nudgeSelected(1, -1)).toBe(true)
      expect(rect.points.map((p) => ({ x: p.x, y: p.y }))).toEqual([
        { x: 11, y: 9 },
        { x: 81, y: 59 },
      ])
      expect(rect.bbox).toBeTruthy()

      drawing.undo()
      expect(rect.points.map((p) => ({ x: p.x, y: p.y }))).toEqual(before)
      drawing.redo()
      expect({ x: rect.points[0].x, y: rect.points[0].y }).toEqual({ x: 11, y: 9 })
    })

    it('merges consecutive nudges into one undo entry', () => {
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
      try {
        const rect = addRect(10, 10, 80, 60)
        drawing.setSelection([rect])

        drawing.nudgeSelected(1, 0)
        drawing.nudgeSelected(1, 0)
        drawing.nudgeSelected(0, 1)
        expect({ x: rect.points[0].x, y: rect.points[0].y }).toEqual({ x: 12, y: 11 })

        drawing.undo()
        expect({ x: rect.points[0].x, y: rect.points[0].y }).toEqual({ x: 10, y: 10 })
      } finally {
        nowSpy.mockRestore()
      }
    })

    it('does not merge nudges from a different selection', () => {
      const first = addRect(10, 10, 80, 60)
      const second = addRect(100, 100, 180, 160)

      drawing.setSelection([first])
      drawing.nudgeSelected(1, 0)
      drawing.setSelection([second])
      drawing.nudgeSelected(1, 0)

      drawing.undo()
      expect({ x: second.points[0].x, y: second.points[0].y }).toEqual({ x: 100, y: 100 })
      expect({ x: first.points[0].x, y: first.points[0].y }).toEqual({ x: 11, y: 10 })
    })
  })

  describe('copy / paste', () => {
    function addRect(x0: number, y0: number, x1: number, y1: number) {
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: x0, y: y0 })
      drawing.draw({ x: x1, y: y1 })
      drawing.endDraw()
    }

    it('copying without a selection reports nothing copied', () => {
      addRect(10, 10, 50, 50)
      expect(drawing.copySelection()).toBe(0)
      expect(drawing.hasCopiedActions()).toBe(false)
    })

    it('pasting an empty clipboard is a no-op', () => {
      addRect(10, 10, 50, 50)
      expect(drawing.pasteClipboard()).toBe(0)
      expect(drawing.findActionAt({ x: 10, y: 10 })?.action.points[1]).toMatchObject({ x: 50, y: 50 })
    })

    it('pastes a 1:1 copy cascaded below-right and selects it', () => {
      addRect(10, 10, 50, 50)
      const original = drawing.findActionAt({ x: 10, y: 10 })!.action

      drawing.setSelection([original])
      expect(drawing.copySelection()).toBe(1)
      expect(drawing.pasteClipboard()).toBe(1)

      expect(drawing.selectedActions.value).toHaveLength(1)
      const pasted = drawing.selectedActions.value[0]
      expect(pasted).not.toBe(original)
      expect(pasted.points[0]).toMatchObject({ x: 22, y: 22 })
      expect(pasted.points[1]).toMatchObject({ x: 62, y: 62 })
      // Same size — only translated.
      expect(pasted.points[1].x - pasted.points[0].x).toBe(original.points[1].x - original.points[0].x)
      expect(pasted.color).toBe(original.color)
      expect(pasted.lineWidth).toBe(original.lineWidth)
    })

    it('consecutive pastes cascade further instead of stacking', () => {
      addRect(0, 0, 40, 40)
      const original = drawing.findActionAt({ x: 0, y: 0 })!.action
      drawing.setSelection([original])
      drawing.copySelection()

      drawing.pasteClipboard()
      const first = drawing.selectedActions.value[0]
      drawing.pasteClipboard()
      const second = drawing.selectedActions.value[0]

      expect(first.points[0]).toMatchObject({ x: 12, y: 12 })
      expect(second.points[0]).toMatchObject({ x: 24, y: 24 })
    })

    it('a whole paste is one undo step and redo restores it', () => {
      addRect(10, 10, 50, 50)
      addRect(80, 80, 120, 120)
      const a = drawing.findActionAt({ x: 10, y: 10 })!.action
      const b = drawing.findActionAt({ x: 80, y: 80 })!.action
      drawing.setSelection([a, b])
      drawing.copySelection()
      drawing.pasteClipboard()

      const pasted = [...drawing.selectedActions.value]
      expect(pasted).toHaveLength(2)
      expect(drawing.findActionAt({ x: 22, y: 22 })).toBeTruthy()

      drawing.undo()
      expect(drawing.findActionAt({ x: 22, y: 22 })).toBeNull()
      expect(drawing.findActionAt({ x: 92, y: 92 })).toBeNull()
      expect(drawing.selectedActions.value).toEqual([])

      drawing.redo()
      expect(drawing.findActionAt({ x: 22, y: 22 })?.action).toBe(pasted[0])
      expect(drawing.selectedActions.value).toEqual(pasted)
    })

    it('pasted text owns its outline style instead of sharing it', () => {
      drawing.addTextAction('A', 10, 10, 0, 24, '#FFFFFF', {
        enabled: true,
        colorMode: 'fixed',
        color: '#000000',
        width: 2,
      })
      const original = drawing.findActionAt({ x: 12, y: 8 })!.action
      expect(original.textOutline).toBeDefined()

      drawing.setSelection([original])
      drawing.copySelection()
      drawing.pasteClipboard()
      const pasted = drawing.selectedActions.value[0]

      expect(pasted.textOutline).not.toBe(original.textOutline)
      pasted.textOutline!.width = 99
      expect(original.textOutline!.width).toBe(2)
    })

    it('copying with an empty selection keeps the previous clipboard', () => {
      addRect(0, 0, 40, 40)
      const action = drawing.findActionAt({ x: 0, y: 0 })!.action
      drawing.setSelection([action])
      drawing.copySelection()

      drawing.clearSelection()
      expect(drawing.copySelection()).toBe(0)

      // The buffer from the first copy is still usable.
      expect(drawing.pasteClipboard()).toBe(1)
      expect(drawing.selectedActions.value[0].points[0]).toMatchObject({ x: 12, y: 12 })
    })

    it('only the copies are selected, the originals stay untouched', () => {
      addRect(0, 0, 40, 40)
      const original = drawing.findActionAt({ x: 0, y: 0 })!.action
      drawing.setSelection([original])
      drawing.copySelection()
      drawing.pasteClipboard()

      expect(drawing.selectedActions.value).toHaveLength(1)
      expect(drawing.selectedActions.value[0]).not.toBe(original)
      expect(drawing.isActionSelected(original)).toBe(false)
      expect(original.points[0]).toMatchObject({ x: 0, y: 0 })
    })

    it('paste then delete then undo twice keeps the history consistent', () => {
      addRect(0, 0, 40, 40)
      const original = drawing.findActionAt({ x: 0, y: 0 })!.action
      drawing.setSelection([original])
      drawing.copySelection()
      drawing.pasteClipboard()
      const pasted = drawing.selectedActions.value[0]

      drawing.removeSelected()
      expect(drawing.findActionAt({ x: 12, y: 12 })).toBeNull()

      drawing.undo()
      expect(drawing.findActionAt({ x: 12, y: 12 })?.action).toBe(pasted)

      drawing.undo()
      expect(drawing.findActionAt({ x: 12, y: 12 })).toBeNull()
      expect(drawing.findActionAt({ x: 0, y: 0 })?.action).toBe(original)

      drawing.redo()
      drawing.redo()
      expect(drawing.findActionAt({ x: 12, y: 12 })).toBeNull()
      expect(drawing.findActionAt({ x: 0, y: 0 })?.action).toBe(original)
    })

    it('pasted ink keeps copy semantics for both stroke and attached erasers', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 60, y: 0 })
      drawing.draw({ x: 60, y: 60 })
      drawing.endDraw()
      const pen = drawing.findActionAt({ x: 30, y: 0 })!.action

      const eraser: typeof pen = {
        tool: 'eraser',
        color: '#000',
        lineWidth: 4,
        opacity: 1,
        points: [
          { x: 20, y: 20 },
          { x: 30, y: 30 },
        ],
      }
      pen.attachedErasers = [eraser]

      drawing.setSelection([pen])
      drawing.copySelection()
      drawing.pasteClipboard()

      const pasted = drawing.selectedActions.value[0]
      expect(pasted.attachedErasers).toHaveLength(1)
      expect(pasted.attachedErasers![0].points[0]).toMatchObject({ x: 32, y: 32 })
      // The source eraser must not move with the copy.
      expect(eraser.points[0]).toMatchObject({ x: 20, y: 20 })
    })

    it('copying keeps z-order so pasted groups stack like the original', () => {
      addRect(0, 0, 40, 40)
      addRect(10, 10, 50, 50)
      const lower = drawing.findActionAt({ x: 0, y: 0 })!.action
      const upper = drawing.findActionAt({ x: 40, y: 40 })!.action

      drawing.setSelection([upper, lower])
      drawing.copySelection()
      drawing.pasteClipboard()

      const pasted = drawing.selectedActions.value
      expect(pasted).toHaveLength(2)
      expect(pasted[0].points[0]).toMatchObject({ x: lower.points[0].x + 12, y: lower.points[0].y + 12 })
      expect(pasted[1].points[0]).toMatchObject({ x: upper.points[0].x + 12, y: upper.points[0].y + 12 })
    })
  })

  describe('destroy', () => {
    it('cleans up without throwing', () => {
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()
      drawing.destroy()
    })
  })

  describe('redrawAll', () => {
    it('does not throw when canvas is available', () => {
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()
      drawing.redrawAll()
    })

    it('does not throw when no actions exist', () => {
      drawing.redrawAll()
    })

    it('keeps live ink aligned after canvas bitmap resize mid-stroke', () => {
      drawing.startDraw({ x: 10, y: 10 })
      drawing.draw({ x: 40, y: 40 })
      expect(drawing.isDrawing.value).toBe(true)

      previewCanvas.width = Math.round(previewCanvas.width * 1.25)
      previewCanvas.height = Math.round(previewCanvas.height * 1.25)
      previewCanvas.style.width = '800px'
      previewCanvas.style.height = '600px'

      drawing.redrawAll()
      expect(drawing.isDrawing.value).toBe(true)
      expect(drawing.getActiveStrokePointCount()).toBeGreaterThanOrEqual(2)

      drawing.draw({ x: 70, y: 55 })
      drawing.endDraw()

      expect(drawing.isDrawing.value).toBe(false)
      expect(drawing.canClear.value).toBe(true)
      expect(drawing.canUndo.value).toBe(true)
    })

    it('rebuilds cache transform when CSS size changes but bitmap does not', () => {
      drawing.startDraw({ x: 100, y: 100 })
      drawing.draw({ x: 400, y: 300 })
      drawing.endDraw()

      const ctx = previewCanvas.getContext('2d') as unknown as { setTransform: ReturnType<typeof vi.fn> }
      ctx.setTransform.mockClear()

      previewCanvas.style.width = '1280px'
      previewCanvas.style.height = '720px'

      drawing.redrawAll()

      expect(ctx.setTransform).toHaveBeenCalledWith(1.5, 0, 0, 1.5, 0, 0)
    })
  })

  describe('ink taper switch', () => {
    afterEach(() => setInkTaperEnabled(true))

    it('repaints committed ink when the setting is toggled', () => {
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 10 })
      drawing.endDraw()

      const ctx = previewCanvas.getContext('2d') as unknown as { clearRect: ReturnType<typeof vi.fn> }
      ctx.clearRect.mockClear()
      drawing.setInkTaper(false)
      // 已有笔迹的 Path2D 被丢弃后整屏重绘，而不是只影响之后画的笔迹。
      expect(ctx.clearRect).toHaveBeenCalled()
    })

    it('does nothing when the value does not change', () => {
      const ctx = previewCanvas.getContext('2d') as unknown as { clearRect: ReturnType<typeof vi.fn> }
      ctx.clearRect.mockClear()
      drawing.setInkTaper(true)
      expect(ctx.clearRect).not.toHaveBeenCalled()
    })
  })

  describe('live ink preview', () => {
    let frames: (() => void)[] = []
    let nextFrameId = 1

    function wave(i: number) {
      return { x: 20 + i * 3, y: 300 + Math.sin(i / 9) * 120, pressure: 0.5 }
    }

    function flushFrames() {
      const pending = frames
      frames = []
      for (const cb of pending) cb()
    }

    /** One pointer sample per animation frame, like a real stroke. */
    function drawFrame(p: { x: number; y: number; pressure: number }) {
      drawing.draw(p)
      flushFrames()
    }

    beforeEach(() => {
      frames = []
      vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
        frames.push(cb)
        return nextFrameId++
      })
    })

    afterEach(() => {
      vi.stubGlobal('requestAnimationFrame', syncRequestAnimationFrame)
      vi.restoreAllMocks()
    })

    it('keeps per-sample outline work bounded on long strokes', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ ...wave(0), pointerType: 'pen' })
      for (let i = 1; i < 1600; i++) drawFrame(wave(i))
      expect(drawing.getActiveStrokePointCount()).toBe(1600)

      const curves = vi.spyOn(Path2D.prototype, 'lineTo')
      drawFrame(wave(1600))
      // A full re-outline of 1600 points emits thousands of hull segments.
      expect(curves.mock.calls.length).toBeGreaterThan(0)
      expect(curves.mock.calls.length).toBeLessThan(800)

      const ctx = previewCanvas.getContext('2d') as unknown as { drawImage: ReturnType<typeof vi.fn> }
      expect(ctx.drawImage).toHaveBeenCalled()

      drawing.endDraw()
      expect(drawing.canUndo.value).toBe(true)
    })

    it('composites long highlighter strokes at the stroke opacity', () => {
      drawing.currentTool.value = 'highlighter'
      drawing.startDraw({ ...wave(0), pointerType: 'mouse' })
      const ctx = previewCanvas.getContext('2d') as unknown as {
        drawImage: ReturnType<typeof vi.fn>
        globalAlpha: number
      }
      const alphas: number[] = []
      ctx.drawImage.mockImplementation(() => {
        alphas.push(ctx.globalAlpha)
      })
      for (let i = 1; i < 800; i++) drawFrame(wave(i))

      expect(alphas.length).toBeGreaterThan(0)
      expect(alphas.every((a) => a === 0.35)).toBe(true)
      drawing.endDraw()
      expect(drawing.canUndo.value).toBe(true)
    })

    it('rebuilds the live preview when width changes mid-stroke', () => {
      drawing.currentTool.value = 'pen'
      drawing.lineWidth.value = 3
      drawing.startDraw({ ...wave(0), pointerType: 'mouse' })
      for (let i = 1; i < 600; i++) drawFrame(wave(i))
      const curves = vi.spyOn(Path2D.prototype, 'lineTo')
      drawFrame(wave(600))
      const tailOnly = curves.mock.calls.length
      expect(tailOnly).toBeGreaterThan(0)

      curves.mockClear()
      drawing.lineWidth.value = 8
      drawFrame(wave(601))
      // Restart re-freezes the whole prefix once at the new width.
      expect(curves.mock.calls.length).toBeGreaterThan(tailOnly * 2)
      drawing.endDraw()
      expect(drawing.canUndo.value).toBe(true)
    })

    it('rebuilds the live ink preview when color changes mid-stroke', () => {
      for (const tool of ['pen', 'highlighter'] as const) {
        drawing.currentTool.value = tool
        drawing.currentColor.value = '#FF3B30'
        drawing.startDraw({ ...wave(0), pointerType: 'mouse' })
        for (let i = 1; i < 600; i++) drawFrame(wave(i))
        const curves = vi.spyOn(Path2D.prototype, 'lineTo')
        drawFrame(wave(600))
        const tailOnly = curves.mock.calls.length
        expect(tailOnly).toBeGreaterThan(0)

        curves.mockClear()
        drawing.setColor('#007AFF')
        // Flush the scheduled re-render without needing another pointer move.
        flushFrames()
        // Restart re-freezes the whole prefix once at the new color.
        expect(curves.mock.calls.length).toBeGreaterThan(tailOnly * 2)

        // Subsequent pointer movement returns to bounded tail-only updates.
        curves.mockClear()
        drawFrame(wave(601))
        expect(curves.mock.calls.length).toBeGreaterThan(0)
        expect(curves.mock.calls.length).toBeLessThan(tailOnly * 2)

        drawing.endDraw()
        const committed = drawing.findActionAt(wave(300), 25)!.action
        expect(committed.color).toBe('#007AFF')
        drawing.undo()
        curves.mockRestore()
      }
    })

    it('updates only a local dirty rect on previewCanvas during long pen and highlighter strokes', () => {
      const ctx = previewCanvas.getContext('2d') as unknown as {
        clearRect: ReturnType<typeof vi.fn>
        drawImage: ReturnType<typeof vi.fn>
      }
      for (const tool of ['pen', 'highlighter'] as const) {
        drawing.currentTool.value = tool
        drawing.startDraw({ ...wave(0), pointerType: 'mouse' })
        for (let i = 1; i < 300; i++) drawFrame(wave(i))

        ctx.clearRect.mockClear()
        ctx.drawImage.mockClear()
        drawFrame(wave(300))

        expect(ctx.clearRect).toHaveBeenCalledTimes(1)
        const [, , cw, ch] = ctx.clearRect.mock.calls[0] as [number, number, number, number]
        // Steady-state frame must clear a small region around the moving tip, not 1920×1080.
        expect(cw * ch).toBeLessThan(1920 * 1080 * 0.25)

        expect(ctx.drawImage).toHaveBeenCalledTimes(1)
        // 9-arg sub-rect drawImage rather than 3-arg full-canvas blit.
        expect(ctx.drawImage.mock.calls[0]).toHaveLength(9)
        const [, , , sw, sh] = ctx.drawImage.mock.calls[0] as number[]
        expect(sw * sh).toBeLessThan(1920 * 1080 * 0.25)

        drawing.endDraw()
      }
    })

    it('clears only the previous shape bounds on previewCanvas when dragging a shape', () => {
      const ctx = previewCanvas.getContext('2d') as unknown as {
        clearRect: ReturnType<typeof vi.fn>
      }
      drawing.currentTool.value = 'rect'
      drawing.startDraw({ x: 100, y: 100 })
      drawFrame({ x: 150, y: 150, pressure: 0.5 })
      ctx.clearRect.mockClear()

      drawFrame({ x: 180, y: 170, pressure: 0.5 })
      expect(ctx.clearRect).toHaveBeenCalledTimes(1)
      const [, , cw, ch] = ctx.clearRect.mock.calls[0] as [number, number, number, number]
      expect(cw * ch).toBeLessThan(1920 * 1080 * 0.1)
      drawing.endDraw()
    })
  })

  describe('ink sample timestamps', () => {
    it('writes the pointer timestamp on every ink sample', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0, timeStamp: 1000 })
      drawing.draw({ x: 10, y: 0, timeStamp: 1016 })
      drawing.draw({ x: 20, y: 0, timeStamp: 1032 })
      drawing.endDraw()

      const action = drawing.findActionAt({ x: 10, y: 0 })?.action
      expect(action?.points.map((p) => p.t)).toEqual([1000, 1016, 1032])
    })

    it('omits the timestamp for synthetic input so the width stays uniform', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0 })
      drawing.draw({ x: 10, y: 0 })
      drawing.draw({ x: 20, y: 0 })
      drawing.endDraw()

      const action = drawing.findActionAt({ x: 10, y: 0 })?.action
      expect(action?.points.every((p) => p.t === undefined)).toBe(true)
    })

    it('writes the timestamp on the first ink sample', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 0, y: 0, timeStamp: 1000 })

      expect(drawing.getActiveStrokeFirstPoint()).toEqual({ x: 0, y: 0, t: 1000 })
      drawing.cancelDraw()
    })

    it('omits the timestamp for non-ink tools', () => {
      drawing.currentTool.value = 'eraser'
      drawing.startDraw({ x: 0, y: 0, timeStamp: 1000 })

      expect(drawing.getActiveStrokeFirstPoint()).toEqual({ x: 0, y: 0 })
      drawing.cancelDraw()
    })
  })

  describe('mosaic fill (M)', () => {
    function drawRect(target: ReturnType<typeof setup>['drawing']) {
      target.currentTool.value = 'rect'
      target.startDraw({ x: 100, y: 100 })
      target.draw({ x: 300, y: 200 })
      target.endDraw()
      return target.findActionAt({ x: 200, y: 100 })!.action
    }

    it('arms a mosaic fill for the next shape and lifts outline-only to solid', async () => {
      const { drawing: local } = setup({ sampleDesktop: vi.fn(async () => null) })
      expect(local.shapeFill.value).toBe(0)

      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      expect(local.shapeFillMode.value).toBe('mosaic')
      // A mosaic at 0% would be invisible, so M has to raise the opacity itself.
      expect(local.shapeFill.value).toBe(1)

      // M is one-way: pressing it again keeps the mask armed (F is the way back).
      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      expect(local.shapeFillMode.value).toBe('mosaic')
      expect(local.shapeFill.value).toBe(1)
      local.destroy()
    })

    it('re-arms the mosaic after F stepped the session down to outline only', async () => {
      const { drawing: local } = setup({ sampleDesktop: vi.fn(async () => null) })
      await local.toggleShapeMosaic()
      expect(local.shapeFillMode.value).toBe('mosaic')

      local.setShapeFill(0)
      // F is the color-fill control, so it also leaves mosaic mode.
      expect(local.shapeFillMode.value).toBe('color')

      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      expect(local.shapeFill.value).toBe(1)
      local.destroy()
    })

    it('re-reads the crop when a mosaic block moves and again when undo moves it back', async () => {
      const sample = vi.fn(async (_rect: MosaicRect) => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      const action = drawRect(local)
      local.currentTool.value = 'select'
      local.setSelection([action])
      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      await new Promise((resolve) => setTimeout(resolve, 0))

      local.beginDrag(action)
      local.updateDragOffset(50, 0)
      local.endDrag()
      await new Promise((resolve) => setTimeout(resolve, 0))
      // A moved block would otherwise keep painting the pixels it used to cover.
      expect(sample.mock.calls.at(-1)?.[0]).toMatchObject({ x: 150, y: 100, width: 200, height: 100 })

      local.undo()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sample.mock.calls.at(-1)?.[0]).toMatchObject({ x: 100, y: 100, width: 200, height: 100 })
      local.destroy()
    })

    it('re-arms a mosaic that F dimmed to outline only instead of turning it off', async () => {
      const sample = vi.fn(async (_rect: MosaicRect) => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      const action = drawRect(local)
      local.setSelection([action])
      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')

      // F stepped the selected block down to outline only: nothing is painted, so M has to
      // make it visible again rather than switch it to a color fill nobody can see.
      action.fill = 0
      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      expect(action.fillMode).toBe('mosaic')
      expect(action.fill).toBe(1)
      // The patch from the first press is reused rather than captured again.
      expect(sample).toHaveBeenCalledTimes(1)
      local.destroy()
    })

    it('raises a translucent session fill to solid when M arms the mosaic', async () => {
      const sample = vi.fn(async () => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      local.setShapeFill(0.25)
      expect(local.shapeFill.value).toBe(0.25)

      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      // A mask must not let the content show through.
      expect(local.shapeFill.value).toBe(1)
      expect(drawRect(local).fill).toBe(1)
      await new Promise((resolve) => setTimeout(resolve, 0))
      local.destroy()
    })

    it('re-arms a session mask left translucent instead of switching it off', async () => {
      const { drawing: local } = setup({ sampleDesktop: vi.fn(async () => createMockCanvas()) })
      await local.toggleShapeMosaic()
      // Simulate a mask left translucent by older state; F itself can no longer do this.
      local.shapeFill.value = 0.25
      expect(local.shapeFillMode.value).toBe('mosaic')

      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      expect(local.shapeFill.value).toBe(1)
      local.destroy()
    })

    it('re-arms a selected mask left translucent instead of switching it off', async () => {
      const { drawing: local } = setup({ sampleDesktop: vi.fn(async () => createMockCanvas()) })
      const action = drawRect(local)
      local.setSelection([action])
      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      action.fill = 0.25

      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      expect(action.fillMode).toBe('mosaic')
      expect(action.fill).toBe(1)
      local.destroy()
    })

    it('leaves the armed mosaic for a solid color fill when F is pressed', async () => {
      const { drawing: local } = setup({ sampleDesktop: vi.fn(async () => null) })
      await local.toggleShapeMosaic()
      // This is what F does on an armed session mask: a solid color fill.
      local.setShapeFill(1)
      expect(local.shapeFillMode.value).toBe('color')
      expect(local.shapeFill.value).toBe(1)

      const action = drawRect(local)
      expect(action.fill).toBe(1)
      expect(action.fillMode).toBeUndefined()
      expect(action.mosaic).toBeUndefined()
      local.destroy()
    })

    it('turns a selected mosaic into a solid color fill when F is pressed', async () => {
      const { drawing: local } = setup({ sampleDesktop: vi.fn(async () => createMockCanvas()) })
      const action = drawRect(local)
      local.setSelection([action])
      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      expect(action.fillMode).toBe('mosaic')
      const patch = action.mosaic

      local.cycleSelectedFill(1)
      expect(action.fill).toBe(1)
      expect(action.fillMode).toBeUndefined()
      expect(action.mosaic).toBeUndefined()

      // The next F press continues the normal color cycle.
      local.cycleSelectedFill(1)
      expect(action.fill).toBeUndefined()

      local.undo()
      expect(action.fill).toBe(1)
      expect(action.fillMode).toBeUndefined()
      local.undo()
      expect(action.fillMode).toBe('mosaic')
      expect(action.mosaic).toBe(patch)
      local.destroy()
    })

    it('raises a selected translucent shape to solid when M converts it to a mosaic', async () => {
      const sample = vi.fn(async () => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      const action = drawRect(local)
      action.fill = 0.25
      local.setSelection([action])

      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      expect(action.fillMode).toBe('mosaic')
      expect(action.fill).toBe(1)
      local.destroy()
    })

    it('records the armed mosaic on the next committed shape and samples it there', async () => {
      const sample = vi.fn(async (_rect: MosaicRect) => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      await local.toggleShapeMosaic()
      expect(local.shapeFillMode.value).toBe('mosaic')

      local.currentTool.value = 'rect'
      local.startDraw({ x: 100, y: 100 })
      local.draw({ x: 300, y: 200 })
      local.endDraw()
      const action = local.findActionAt({ x: 200, y: 100 })!.action
      expect(action.fillMode).toBe('mosaic')
      expect(action.fill).toBe(1)

      await new Promise((resolve) => setTimeout(resolve, 0))
      // A mid-drag preview may land first; the drop must end on the exact box.
      expect(sample.mock.calls.at(-1)).toEqual([{ x: 100, y: 100, width: 200, height: 100 }, 'commit'])
      expect(action.mosaic?.source).toBeTruthy()
      local.destroy()
    })

    it('defaults an armed mosaic block to no border', async () => {
      const sample = vi.fn(async () => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      expect(local.shapeFill.value).toBe(0)

      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      // M still needs an opaque fill, and that fill now starts without a border.
      expect(local.shapeFill.value).toBe(1)
      expect(local.shapeBorderless.value).toBe(true)

      const action = drawRect(local)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(action.borderless).toBe(true)
      local.destroy()
    })

    it('previews the mosaic while dragging, then re-reads the exact box on drop', async () => {
      const sample = vi.fn(async (_rect: MosaicRect, _mode: string) => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      await local.toggleShapeMosaic()

      local.currentTool.value = 'rect'
      local.startDraw({ x: 100, y: 100 })
      local.draw({ x: 300, y: 200 })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sample.mock.calls[0]).toEqual([{ x: 100, y: 100, width: 200, height: 100 }, 'preview'])

      local.endDraw()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sample.mock.calls.at(-1)?.[1]).toBe('commit')
      local.destroy()
    })

    it('samples a selected shape once, over its own box, and undo restores the color fill', async () => {
      const sample = vi.fn(async (_rect: MosaicRect) => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      const action = drawRect(local)
      local.setSelection([action])

      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      expect(sample).toHaveBeenCalledTimes(1)
      expect(sample.mock.calls[0][0]).toMatchObject({ x: 100, y: 100, width: 200, height: 100 })
      expect(action.fillMode).toBe('mosaic')
      expect(action.mosaic?.source).toBeTruthy()

      local.undo()
      expect(action.fillMode).toBeUndefined()
      expect(action.mosaic).toBeUndefined()
      local.destroy()
    })

    it('falls back to a flat block when the commit sample is refused', async () => {
      const { drawing: local } = setup({ sampleDesktop: vi.fn(async () => null) })
      await local.toggleShapeMosaic()
      local.currentTool.value = 'rect'
      local.startDraw({ x: 100, y: 100 })
      local.draw({ x: 300, y: 200 })
      local.endDraw()
      const action = local.findActionAt({ x: 200, y: 100 })!.action
      expect(action.fillMode).toBe('mosaic')

      await new Promise((resolve) => setTimeout(resolve, 0))
      // Nothing to mask with, so the block must still cover its area.
      expect(action.fillMode).toBeUndefined()
      expect(action.fill).toBe(1)
      local.destroy()
    })

    it('reports unsupported and leaves the shape alone when the desktop is unreadable', async () => {
      const { drawing: local } = setup({ sampleDesktop: vi.fn(async () => null) })
      const action = drawRect(local)
      local.setSelection([action])

      await expect(local.toggleShapeMosaic()).resolves.toBe('unsupported')
      expect(action.fillMode).toBeUndefined()
      expect(action.mosaic).toBeUndefined()
      local.destroy()
    })

    it('ignores M for a selection without a fillable shape', async () => {
      const sample = vi.fn(async (_rect: MosaicRect) => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      local.currentTool.value = 'pen'
      local.startDraw({ x: 10, y: 10 })
      local.draw({ x: 60, y: 20 })
      local.endDraw()
      const pen = local.findActionAt({ x: 30, y: 15 })!.action
      local.setSelection([pen])

      await expect(local.toggleShapeMosaic()).resolves.toBe('none')
      expect(sample).not.toHaveBeenCalled()
      expect(local.shapeFillMode.value).toBe('color')
      local.destroy()
    })

    it('never runs a commit read while a preview read is still in flight', async () => {
      let active = 0
      let maxActive = 0
      const resolvers: (() => void)[] = []
      const sample = vi.fn((_rect: MosaicRect, _mode: string) => {
        active++
        maxActive = Math.max(maxActive, active)
        return new Promise<HTMLCanvasElement | null>((resolve) => {
          resolvers.push(() => {
            active--
            resolve(createMockCanvas())
          })
        })
      })
      const { drawing: local } = setup({ sampleDesktop: sample })
      await local.toggleShapeMosaic()
      local.currentTool.value = 'rect'
      local.startDraw({ x: 100, y: 100 })
      local.draw({ x: 300, y: 200 })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sample).toHaveBeenCalledTimes(1)

      local.endDraw()
      // The drop queues its read behind the preview instead of starting a second one.
      expect(sample).toHaveBeenCalledTimes(1)
      resolvers.shift()!()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(sample).toHaveBeenCalledTimes(2)
      expect(sample.mock.calls[1][1]).toBe('commit')
      resolvers.shift()!()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(maxActive).toBe(1)
      local.destroy()
    })

    it('re-samples pasted clones at their cascaded position', async () => {
      const sample = vi.fn(async (_rect: MosaicRect) => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      await local.toggleShapeMosaic()
      const action = drawRect(local)
      await new Promise((resolve) => setTimeout(resolve, 0))
      sample.mockClear()

      local.setSelection([action])
      local.copySelection()
      local.pasteClipboard()
      const first = local.selectedActions.value[0]
      await new Promise((resolve) => setTimeout(resolve, 0))
      local.pasteClipboard()
      const second = local.selectedActions.value[0]
      await new Promise((resolve) => setTimeout(resolve, 0))

      // A pasted mask now covers a different region than the one it sampled.
      expect(sample.mock.calls).toEqual([
        [{ x: 112, y: 112, width: 200, height: 100 }, 'commit'],
        [{ x: 124, y: 124, width: 200, height: 100 }, 'commit'],
      ])
      expect(first.mosaic?.rect).toEqual({ x: 112, y: 112, width: 200, height: 100 })
      expect(second.mosaic?.rect).toEqual({ x: 124, y: 124, width: 200, height: 100 })
      expect(first.mosaic?.source).not.toBe(second.mosaic?.source)
      local.destroy()
    })

    it('re-samples a corner-resized mosaic block over the new box', async () => {
      const sample = vi.fn(async (_rect: MosaicRect) => createMockCanvas())
      const { drawing: local } = setup({ sampleDesktop: sample })
      const action = drawRect(local)
      local.setSelection([action])
      await expect(local.toggleShapeMosaic()).resolves.toBe('mosaic')
      await new Promise((resolve) => setTimeout(resolve, 0))
      sample.mockClear()

      local.beginReshape(action, 'br', { x: 300, y: 200 })
      local.updateReshape({ x: 360, y: 260 })
      local.endReshape()
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(sample).toHaveBeenCalledTimes(1)
      expect(sample.mock.calls[0][0]).toMatchObject({ x: 100, y: 100, width: 260, height: 160 })
      expect(action.mosaic?.rect).toMatchObject({ x: 100, y: 100, width: 260, height: 160 })
      local.destroy()
    })
  })

  describe('exportCaptureInkLayer optimizations', () => {
    it('returns null without allocating canvases or calling getImageData when empty and transparent', () => {
      const createSpy = vi.spyOn(document, 'createElement')
      createSpy.mockClear()

      const result = drawing.exportCaptureInkLayer()
      expect(result).toBeNull()
      expect(createSpy).not.toHaveBeenCalled()
    })

    it('still exports full whiteboard PNG when canvas is empty but backgroundColor is set', () => {
      const created: HTMLCanvasElement[] = []
      const createSpy = vi.spyOn(document, 'createElement').mockImplementation((() => {
        const canvas = createMockCanvas()
        const ctx = canvas.getContext('2d')! as unknown as Record<string, unknown>
        ctx.getImageData = vi.fn((_x: number, _y: number, w: number, h: number) => {
          const data = new Uint8ClampedArray(w * h * 4)
          data.fill(255)
          return { width: w, height: h, data }
        })
        ;(canvas as unknown as Record<string, unknown>).toDataURL = vi.fn(
          () => 'data:image/png;base64,V0hJVEVCT0FSRA==',
        )
        created.push(canvas)
        return canvas
      }) as unknown as typeof document.createElement)

      try {
        const result = drawing.exportCaptureInkLayer('#FFFFFF')
        expect(result).toEqual({
          pngBase64: 'V0hJVEVCT0FSRA==',
          width: 1920,
          height: 1080,
          offsetX: 0,
          offsetY: 0,
        })
        // Reuses exportCanvas directly without creating a second croppedCanvas, and releases it.
        expect(created).toHaveLength(1)
        expect(created[0].width).toBe(0)
        expect(created[0].height).toBe(0)
      } finally {
        createSpy.mockRestore()
      }
    })

    /** Canvases created during an export, with spies on each one's 2D context. */
    function trackExportCanvases(dataUrl: string) {
      const created: { canvas: HTMLCanvasElement; ctx: Record<string, ReturnType<typeof vi.fn>> }[] = []
      const createSpy = vi.spyOn(document, 'createElement').mockImplementation((() => {
        const canvas = createMockCanvas()
        const ctx = canvas.getContext('2d')! as unknown as Record<string, unknown>
        ctx.getImageData = vi.fn((_x: number, _y: number, w: number, h: number) => {
          const data = new Uint8ClampedArray(w * h * 4)
          data.fill(255)
          return { width: w, height: h, data }
        })
        ;(canvas as unknown as Record<string, unknown>).toDataURL = vi.fn(() => dataUrl)
        canvas.toBlob = (callback) =>
          callback(
            dataUrl ? ({ size: 1, type: 'image/png', arrayBuffer: async () => new ArrayBuffer(1) } as Blob) : null,
          )
        created.push({ canvas, ctx: ctx as Record<string, ReturnType<typeof vi.fn>> })
        return canvas
      }) as unknown as typeof document.createElement)
      return { created, restore: () => createSpy.mockRestore() }
    }

    const dottedBoard = { color: '#FFFFFF', dotColor: '#C4C9D2' }

    it('bakes the whiteboard dot grid into the capture layer of an empty board', () => {
      const { created, restore } = trackExportCanvases('data:image/png;base64,RE9UUw==')
      try {
        const result = drawing.exportCaptureInkLayer(dottedBoard)
        // The board is opaque, so the layer covers the whole screen even with no ink.
        expect(result).toEqual({ pngBase64: 'RE9UUw==', width: 1920, height: 1080, offsetX: 0, offsetY: 0 })
        const [exported, board] = created
        // 1920x1080 at 1x with 24px spacing: an 80 x 45 lattice, rasterised on the board bake.
        expect(board.ctx.fillRect).toHaveBeenCalledWith(0, 0, 1920, 1080)
        expect(board.ctx.arc).toHaveBeenCalledTimes(80 * 45)
        // The export itself only blits the baked board, then the ink on top of it.
        expect(exported.ctx.arc).not.toHaveBeenCalled()
        expect(exported.ctx.drawImage.mock.calls[0]).toEqual([board.canvas, 0, 0])
      } finally {
        restore()
      }
    })

    it('keeps the bake when the grid is pinned where it already is, and bakes anew when it moves', () => {
      const { created, restore } = trackExportCanvases('data:image/png;base64,RE9UUw==')
      try {
        drawing.prepareExportBackground(dottedBoard)
        // 1920x1080 centres at the corner, so pinning it there is the same board.
        drawing.prepareExportBackground({ ...dottedBoard, dotOrigin: { x: 0, y: 0 } })
        expect(created).toHaveLength(1)

        // Ink drawn on another screen pinned the grid 8px in: the export has to follow it.
        drawing.prepareExportBackground({ ...dottedBoard, dotOrigin: { x: 8, y: 0 } })
        expect(created).toHaveLength(2)
        expect(created[0].canvas.width).toBe(0)
        expect(created[1].ctx.arc.mock.calls[0]).toEqual([20, 12, 1.25, 0, Math.PI * 2])
        expect(created[1].ctx.arc).toHaveBeenCalledTimes(79 * 45)
      } finally {
        restore()
      }
    })

    it('releases the clipboard canvas when the encoder returns no PNG', async () => {
      const { created, restore } = trackExportCanvases('')
      try {
        const result = drawing.exportClipboardPng()
        await expect(result).rejects.toThrow('PNG encoding failed')
        expect(created[0].canvas.width).toBe(0)
        expect(created[0].canvas.height).toBe(0)
      } finally {
        restore()
      }
    })

    it('reuses the baked dot grid on later exports instead of rasterising it again', async () => {
      const { created, restore } = trackExportCanvases('data:image/png;base64,RE9UUw==')
      try {
        drawing.exportCaptureInkLayer(dottedBoard)
        const board = created[1]
        drawing.exportCaptureInkLayer(dottedBoard)
        await drawing.exportClipboardPng(dottedBoard)
        expect(created[3].canvas.width).toBe(0)

        // One export canvas per call, but still a single board.
        expect(created).toHaveLength(4)
        expect(board.ctx.arc).toHaveBeenCalledTimes(80 * 45)
        for (const index of [2, 3]) {
          expect(created[index].ctx.arc).not.toHaveBeenCalled()
          expect(created[index].ctx.drawImage.mock.calls[0]).toEqual([board.canvas, 0, 0])
        }
        // Still alive: the cached board must not be released with the per-export canvas.
        expect(board.canvas.width).toBe(1920)
      } finally {
        restore()
      }
    })

    it('pre-bakes the dotted board so the first capture does not rasterise it', () => {
      const { created, restore } = trackExportCanvases('data:image/png;base64,RE9UUw==')
      try {
        drawing.prepareExportBackground(dottedBoard)
        expect(created).toHaveLength(1)
        const board = created[0]
        expect(board.ctx.arc).toHaveBeenCalledTimes(80 * 45)

        drawing.exportCaptureInkLayer(dottedBoard)
        expect(created).toHaveLength(2)
        expect(created[1].ctx.arc).not.toHaveBeenCalled()
        expect(created[1].ctx.drawImage.mock.calls[0]).toEqual([board.canvas, 0, 0])
      } finally {
        restore()
      }
    })

    it('bakes a new board when the dots change and frees the old one', () => {
      const { created, restore } = trackExportCanvases('data:image/png;base64,RE9UUw==')
      try {
        drawing.prepareExportBackground(dottedBoard)
        drawing.prepareExportBackground({ color: '#000000', dotColor: '#4B5059' })
        expect(created).toHaveLength(2)
        expect(created[0].canvas.width).toBe(0)
        expect(created[1].ctx.arc).toHaveBeenCalledTimes(80 * 45)

        // Leaving the board, or switching to a plain one, drops the bake.
        drawing.prepareExportBackground(null)
        expect(created[1].canvas.width).toBe(0)
        drawing.prepareExportBackground({ color: '#000000', dotColor: null })
        expect(created).toHaveLength(2)
      } finally {
        restore()
      }
    })

    it('bakes a board of the new size after the canvas is resized', () => {
      const { created, restore } = trackExportCanvases('data:image/png;base64,RE9UUw==')
      const local = setup()
      try {
        local.drawing.prepareExportBackground(dottedBoard)
        expect(created[0].ctx.arc).toHaveBeenCalledTimes(80 * 45)

        // Same CSS size at twice the pixel density: the lattice keeps its 80 x 45 dots.
        for (const canvas of [local.historyCanvas, local.previewCanvas]) {
          canvas.width = 3840
          canvas.height = 2160
        }
        local.drawing.prepareExportBackground(dottedBoard)
        expect(created).toHaveLength(2)
        expect(created[0].canvas.width).toBe(0)
        expect(created[1].canvas.width).toBe(3840)
        expect(created[1].ctx.fillRect).toHaveBeenCalledWith(0, 0, 3840, 2160)
        expect(created[1].ctx.arc).toHaveBeenCalledTimes(80 * 45)
        expect(created[1].ctx.arc.mock.calls[0]).toEqual([24, 24, 2.5, 0, Math.PI * 2])
      } finally {
        local.drawing.destroy()
        restore()
      }
    })

    it('frees the baked board when the drawing surface is destroyed', () => {
      const { created, restore } = trackExportCanvases('data:image/png;base64,RE9UUw==')
      const local = setup().drawing
      try {
        local.prepareExportBackground(dottedBoard)
        expect(created[0].canvas.width).toBe(1920)
        local.destroy()
        expect(created[0].canvas.width).toBe(0)
      } finally {
        restore()
      }
    })

    it('exports a plain whiteboard fill without drawing a dot grid or baking a board', () => {
      const { created, restore } = trackExportCanvases('data:image/png;base64,UExBSU4=')
      try {
        const result = drawing.exportCaptureInkLayer({ color: '#000000', dotColor: null })
        expect(result?.pngBase64).toBe('UExBSU4=')
        expect(created).toHaveLength(1)
        expect(created[0].ctx.fillRect).toHaveBeenCalledWith(0, 0, 1920, 1080)
        expect(created[0].ctx.arc).not.toHaveBeenCalled()
      } finally {
        restore()
      }
    })

    it('scopes GPU readback to history bbox, calls getImageData once, and preserves exact canvas-relative offsets', () => {
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 300, y: 200 })
      drawing.draw({ x: 360, y: 240 })
      drawing.endDraw()

      const getImageDataSizes: [number, number][] = []
      const drawImageCalls: unknown[][] = []
      const createdCanvases: HTMLCanvasElement[] = []

      const createSpy = vi.spyOn(document, 'createElement').mockImplementation((() => {
        const canvas = createMockCanvas()
        const ctx = canvas.getContext('2d')! as unknown as Record<string, unknown>
        ctx.drawImage = vi.fn((...args: unknown[]) => {
          drawImageCalls.push(args)
        })
        ctx.getImageData = vi.fn((_x: number, _y: number, w: number, h: number) => {
          getImageDataSizes.push([w, h])
          const data = new Uint8ClampedArray(w * h * 4)
          // Paint a 10x10 opaque block inside the scoped readback canvas starting at (20, 25).
          for (let py = 25; py < 35; py++) {
            for (let px = 20; px < 30; px++) {
              const idx = (py * w + px) * 4
              data[idx] = 255
              data[idx + 1] = 10
              data[idx + 2] = 20
              data[idx + 3] = 255
            }
          }
          return { width: w, height: h, data }
        })
        createdCanvases.push(canvas)
        return canvas
      }) as unknown as typeof document.createElement)

      try {
        const result = drawing.exportCaptureInkLayer()
        expect(result).not.toBeNull()
        // Only ONE getImageData call (no second readback for cropping).
        expect(getImageDataSizes).toHaveLength(1)
        const [readW, readH] = getImageDataSizes[0]
        // Scoped well below the 1920x1080 full canvas.
        expect(readW).toBeLessThan(300)
        expect(readH).toBeLessThan(300)

        // drawImage used the 9-arg sub-rect form to copy from historyCanvas at (readX, readY).
        expect(drawImageCalls).toHaveLength(1)
        expect(drawImageCalls[0]).toHaveLength(9)
        const readX = drawImageCalls[0][1] as number
        const readY = drawImageCalls[0][2] as number

        // Pixel block [20..29, 25..34] padded ±2 -> [18..31, 23..36] => 14x14 at (readX + 18, readY + 23).
        expect(result).toMatchObject({
          width: 14,
          height: 14,
          offsetX: readX + 18,
          offsetY: readY + 23,
        })
        expect(result?.rgbaBase64).toBeTruthy()
        expect(result?.pngBase64).toBeUndefined()
        // Temporary export canvas backing store is released before returning.
        expect(createdCanvases).toHaveLength(1)
        expect(createdCanvases[0].width).toBe(0)
        expect(createdCanvases[0].height).toBe(0)
      } finally {
        createSpy.mockRestore()
      }
    })

    it('falls back to full canvas when active laser strokes exist', () => {
      drawing.currentTool.value = 'laser'
      drawing.startDraw({ x: 100, y: 100 })
      drawing.draw({ x: 140, y: 120 })
      drawing.endDraw()

      const getImageDataSizes: [number, number][] = []
      const createSpy = vi.spyOn(document, 'createElement').mockImplementation((() => {
        const canvas = createMockCanvas()
        const ctx = canvas.getContext('2d')! as unknown as Record<string, unknown>
        ctx.getImageData = vi.fn((_x: number, _y: number, w: number, h: number) => {
          getImageDataSizes.push([w, h])
          const data = new Uint8ClampedArray(w * h * 4)
          const idx = (100 * w + 100) * 4
          data[idx] = 255
          data[idx + 3] = 255
          return { width: w, height: h, data }
        })
        return canvas
      }) as unknown as typeof document.createElement)

      try {
        const result = drawing.exportCaptureInkLayer()
        expect(result).not.toBeNull()
        expect(getImageDataSizes).toEqual([[1920, 1080]])
        expect(result?.offsetX).toBe(98)
        expect(result?.offsetY).toBe(98)
      } finally {
        createSpy.mockRestore()
      }
    })
  })

  describe('redo incremental cache append', () => {
    it('appends redone strokes incrementally via dirty rect without redrawing earlier history', () => {
      const historyCanvas = createMockCanvas()
      const previewC = createMockCanvas()
      const local = useDrawing(ref(historyCanvas), ref(previewC))
      const historyCtx = historyCanvas.getContext('2d')!

      // Draw 3 distinct strokes.
      for (const offset of [50, 250, 450]) {
        local.startDraw({ x: offset, y: 100 })
        local.draw({ x: offset + 60, y: 140 })
        local.endDraw()
      }

      // Undo the 3rd stroke (rebuilds cache with strokes 1 and 2, leaving cacheValid = true).
      local.undo()
      expect(local.findActionAt({ x: 480, y: 120 }, 6)).toBeNull()
      expect(local.findActionAt({ x: 80, y: 120 }, 6)).not.toBeNull()
      ;(historyCtx.clearRect as ReturnType<typeof vi.fn>).mockClear()
      ;(historyCtx.drawImage as ReturnType<typeof vi.fn>).mockClear()

      // Redo the 3rd stroke: must blit only the dirty rect, not clear the entire 1920x1080 canvas.
      local.redo()
      expect(local.findActionAt({ x: 480, y: 120 }, 6)).not.toBeNull()
      expect(historyCtx.clearRect).toHaveBeenCalledTimes(1)
      const [, , cw, ch] = (historyCtx.clearRect as ReturnType<typeof vi.fn>).mock.calls[0]
      expect(cw).toBeLessThan(1920)
      expect(ch).toBeLessThan(1080)
      // 9-arg sub-rect drawImage blit from cacheCanvas to historyCanvas.
      expect((historyCtx.drawImage as ReturnType<typeof vi.fn>).mock.calls[0]).toHaveLength(9)
      local.destroy()
    })

    it('handles redo cleanly after canvas resize without double-drawing', () => {
      const historyCanvas = createMockCanvas()
      const previewC = createMockCanvas()
      const local = useDrawing(ref(historyCanvas), ref(previewC))
      const historyCtx = historyCanvas.getContext('2d')!

      local.startDraw({ x: 100, y: 100 })
      local.draw({ x: 180, y: 140 })
      local.endDraw()
      local.undo()

      // Resize canvas before redo so ensureCache() must rebuild.
      historyCanvas.width = 1280
      historyCanvas.height = 720
      historyCanvas.style.width = '1280px'
      historyCanvas.style.height = '720px'
      ;(historyCtx.clearRect as ReturnType<typeof vi.fn>).mockClear()

      local.redo()
      expect(local.findActionAt({ x: 140, y: 120 }, 6)).not.toBeNull()
      // Cache rebuilt -> full-canvas clearRect of the new size.
      expect(historyCtx.clearRect).toHaveBeenCalledWith(0, 0, 1280, 720)
      local.destroy()
    })
  })

  describe('endDraw SweptSampleCache reuse & offscreen canvas release', () => {
    it('commits long pen/highlighter strokes, hold-locked lines, and dashed toggles cleanly after cache reuse', () => {
      // Long pen stroke (triggers chunk freezing + live tail + SweptSampleCache reuse on endDraw).
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 20, y: 50, pressure: 0.4, pointerType: 'pen' })
      for (let i = 1; i <= 140; i++) {
        drawing.draw({
          x: 20 + i * 5,
          y: 50 + Math.sin(i / 8) * 30,
          pressure: 0.3 + 0.5 * (i / 140),
          pointerType: 'pen',
        })
      }
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 200, y: 50 }, 25)).not.toBeNull()

      // Long highlighter stroke (exercises inkComposeCanvas path + cache reuse).
      drawing.currentTool.value = 'highlighter'
      drawing.startDraw({ x: 40, y: 300 })
      for (let i = 1; i <= 140; i++) {
        drawing.draw({ x: 40 + i * 5, y: 300 + (i % 4) })
      }
      drawing.endDraw()
      expect(drawing.findActionAt({ x: 300, y: 300 }, 25)).not.toBeNull()

      // Dashed pen toggled mid-stroke still commits cleanly.
      drawing.currentTool.value = 'pen'
      drawing.startDraw({ x: 50, y: 500 })
      drawing.draw({ x: 100, y: 500 })
      drawing.setShapeDashStyle('dashed')
      drawing.draw({ x: 160, y: 500 })
      drawing.endDraw()
      drawing.setShapeDashStyle('solid')
      expect(drawing.findActionAt({ x: 120, y: 500 }, 15)).not.toBeNull()
    })

    it('releases offscreen canvases on hardReset and laser fade-out, then seamlessly reallocates on next draw', () => {
      vi.useFakeTimers()
      const allocated: HTMLCanvasElement[] = []
      const createSpy = vi.spyOn(document, 'createElement').mockImplementation((() => {
        const c = createMockCanvas()
        allocated.push(c)
        return c
      }) as unknown as typeof document.createElement)

      try {
        const historyCanvas = createMockCanvas()
        const previewC = createMockCanvas()
        const local = useDrawing(ref(historyCanvas), ref(previewC))

        // 1. Long highlighter allocates strokeCanvas + inkComposeCanvas + cacheCanvas.
        local.currentTool.value = 'highlighter'
        local.startDraw({ x: 20, y: 100 })
        for (let i = 1; i <= 140; i++) {
          local.draw({ x: 20 + i * 5, y: 100 + Math.sin(i / 5) * 10 })
        }
        local.endDraw()

        // 2. Writing-mode laser allocates laserWritingCanvas.
        local.setLaserMode('writing')
        local.currentTool.value = 'laser'
        local.startDraw({ x: 200, y: 200 })
        local.draw({ x: 280, y: 240 })
        local.endDraw()

        // 3. Stroke eraser allocates tempCanvas.
        local.currentTool.value = 'eraser'
        local.setEraserMode('stroke')
        local.startDraw({ x: 50, y: 100 })
        local.draw({ x: 90, y: 100 })
        local.endDraw()

        const beforeResetCount = allocated.length
        expect(beforeResetCount).toBeGreaterThanOrEqual(4)
        expect(allocated.some((c) => c.width > 0 && c.height > 0)).toBe(true)

        // hardReset() must zero every offscreen canvas AND must not immediately re-allocate cacheCanvas.
        local.hardReset()
        expect(allocated.length).toBe(beforeResetCount)
        for (const c of allocated) {
          expect(c.width).toBe(0)
          expect(c.height).toBe(0)
        }

        // Drawing again after hardReset seamlessly reallocates and commits every tool type.
        local.currentTool.value = 'pen'
        local.startDraw({ x: 100, y: 100 })
        local.draw({ x: 180, y: 150 })
        local.endDraw()
        expect(local.findActionAt({ x: 140, y: 125 }, 10)).not.toBeNull()

        local.addStampAction('1', 400, 300)
        expect(local.findActionAt({ x: 400, y: 300 }, 10)).not.toBeNull()

        // Writing-mode laser allocates laserWritingCanvas, then releases it once cleared.
        const beforeLaserCount = allocated.length
        local.currentTool.value = 'laser'
        local.startDraw({ x: 300, y: 300 })
        local.draw({ x: 360, y: 320 })
        local.endDraw()
        const laserCanvas = allocated[beforeLaserCount]
        expect(laserCanvas).toBeDefined()
        expect(laserCanvas.width).toBe(1920)
        local.clearAll()
        expect(laserCanvas.width).toBe(0)
        expect(laserCanvas.height).toBe(0)

        local.destroy()
      } finally {
        createSpy.mockRestore()
      }
    })
  })

  describe('canvas compositor consistency during select move and resize (issue #121)', () => {
    it('requests standard alpha-composited 2d contexts without desynchronized on history and preview canvases', () => {
      const historyCanvas = createMockCanvas()
      const previewC = createMockCanvas()
      const historyGetContext = vi.spyOn(historyCanvas, 'getContext')
      const previewGetContext = vi.spyOn(previewC, 'getContext')

      const local = useDrawing(ref(historyCanvas), ref(previewC))
      local.currentTool.value = 'rect'
      local.startDraw({ x: 40, y: 40 })
      local.draw({ x: 160, y: 120 })
      local.endDraw()

      expect(historyGetContext).toHaveBeenCalledWith('2d', { alpha: true })
      expect(previewGetContext).toHaveBeenCalledWith('2d', { alpha: true })
      for (const call of [...historyGetContext.mock.calls, ...previewGetContext.mock.calls]) {
        const opts = call[1] as CanvasRenderingContext2DSettings | undefined
        expect(opts?.desynchronized).not.toBe(true)
      }

      local.destroy()
    })

    it('preserves geometric shape appearance and painted styles throughout move and resize', () => {
      const historyCanvas = createMockCanvas()
      const previewC = createMockCanvas()
      const previewCtx = previewC.getContext('2d') as unknown as {
        strokeStyle: string
        fillStyle: string
        globalAlpha: number
        stroke: ReturnType<typeof vi.fn>
        fill: ReturnType<typeof vi.fn>
      }
      const local = useDrawing(ref(historyCanvas), ref(previewC))

      local.currentTool.value = 'rect'
      local.currentColor.value = '#FF3B30'
      local.setShapeFill(0.5)
      local.setShapeBorderless(false)
      local.setShapeFillColor('#007AFF')

      local.startDraw({ x: 50, y: 50 })
      local.draw({ x: 200, y: 150 })
      local.endDraw()

      const hit = local.findActionAt({ x: 120, y: 100 })
      expect(hit).not.toBeNull()
      const shape = hit!.action
      const expectedStyle = {
        color: '#FF3B30',
        fillColor: '#007AFF',
        fill: 0.5,
        borderless: undefined,
        opacity: 1,
      }

      local.currentTool.value = 'select'
      local.setSelection([shape])

      // Move
      local.beginDragMany([shape])
      local.updateDragOffset(40, 30)
      expect({
        color: shape.color,
        fillColor: shape.fillColor,
        fill: shape.fill,
        borderless: shape.borderless,
        opacity: shape.opacity,
      }).toEqual(expectedStyle)
      local.endDrag()

      // Resize via corner handle: verify painted fill/stroke styles on previewCanvas
      const painted: { stroke?: string; fill?: string; fillAlpha?: number } = {}
      const origFill = previewCtx.fill
      const origStroke = previewCtx.stroke
      previewCtx.fill = vi.fn(() => {
        if (previewCtx.fillStyle === '#007AFF') {
          painted.fill = previewCtx.fillStyle
          painted.fillAlpha = previewCtx.globalAlpha
        }
      })
      previewCtx.stroke = vi.fn(() => {
        if (previewCtx.strokeStyle === '#FF3B30') {
          painted.stroke = previewCtx.strokeStyle
        }
      })

      local.beginReshape(shape, 'br')
      local.updateReshape({ x: 280, y: 220 })

      expect(painted).toEqual({
        stroke: '#FF3B30',
        fill: '#007AFF',
        fillAlpha: 0.5,
      })
      expect({
        color: shape.color,
        fillColor: shape.fillColor,
        fill: shape.fill,
        borderless: shape.borderless,
        opacity: shape.opacity,
      }).toEqual(expectedStyle)

      local.endReshape()
      previewCtx.fill = origFill
      previewCtx.stroke = origStroke
      local.destroy()
    })
  })
})
