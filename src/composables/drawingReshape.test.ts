import { describe, expect, it } from 'vitest'
import type { DrawAction } from './drawingTypes'
import {
  applyReshapeHandle,
  aspectLockedFreePoint,
  boundsAfterCenterScale,
  boundsAfterCornerDrag,
  getActionReshapeBounds,
  getGroupReshapeHandles,
  getPointsBounds,
  getReshapeHandles,
  hitTestGroupReshapeHandle,
  hitTestReshapeHandle,
  isReshapeableTool,
  rotateActionAround,
  scaleActionAround,
  scalePointsToBounds,
  selectionFrameBounds,
  uniformScaleFromDrag,
  unionReshapeBounds,
} from './drawingReshape'

function shape(tool: DrawAction['tool'], x0: number, y0: number, x1: number, y1: number): DrawAction {
  return {
    tool,
    color: '#f00',
    lineWidth: 3,
    opacity: 1,
    points: [
      { x: x0, y: y0 },
      { x: x1, y: y1 },
    ],
  }
}

describe('drawingReshape', () => {
  it('isReshapeableTool covers geometric and ink tools', () => {
    expect(isReshapeableTool('line')).toBe(true)
    expect(isReshapeableTool('arrow')).toBe(true)
    expect(isReshapeableTool('rect')).toBe(true)
    expect(isReshapeableTool('ellipse')).toBe(true)
    expect(isReshapeableTool('pen')).toBe(true)
    expect(isReshapeableTool('highlighter')).toBe(true)
    expect(isReshapeableTool('text')).toBe(true)
    expect(isReshapeableTool('stamp')).toBe(true)
    expect(isReshapeableTool('select')).toBe(false)
  })

  it('getReshapeHandles returns endpoints, bend, and rotate for a line/arrow', () => {
    for (const tool of ['line', 'arrow'] as const) {
      const linear = shape(tool, 10, 20, 100, 80)
      const handles = getReshapeHandles(linear)
      expect(handles.map((h) => h.id)).toEqual(['p0', 'bend', 'p1', 'rotate'])
      expect(handles[0]).toMatchObject({ id: 'p0', x: 10, y: 20, cursor: 'grab' })
      expect(handles[1]).toMatchObject({ id: 'bend', x: 55, y: 50, cursor: 'move' })
      expect(handles[2]).toMatchObject({ id: 'p1', x: 100, y: 80, cursor: 'grab' })
      expect(handles[3].id).toBe('rotate')
    }
  })

  it('getReshapeHandles puts a bent arrow bend handle on the curve', () => {
    const arrow: DrawAction = {
      tool: 'arrow',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 0, y: 0 },
        { x: 50, y: 80 },
        { x: 100, y: 0 },
      ],
    }
    expect(getReshapeHandles(arrow).find((h) => h.id === 'bend')).toMatchObject({ x: 50, y: 40 })
  })

  it('gives hold-locked ink the same bend handles as a line', () => {
    const locked: DrawAction = {
      tool: 'pen',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      lockedLine: true,
      points: [
        { x: 10, y: 20, pressure: 0.6 },
        { x: 100, y: 80, pressure: 0.6 },
      ],
    }
    const handles = getReshapeHandles(locked)
    expect(handles.map((h) => h.id)).toEqual(['p0', 'bend', 'p1', 'rotate'])
    expect(handles[1]).toMatchObject({ id: 'bend', x: 55, y: 50, cursor: 'move' })
  })

  it('keeps corner handles for freehand ink', () => {
    const freehand: DrawAction = {
      tool: 'pen',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 0, y: 0 },
        { x: 50, y: 80 },
        { x: 100, y: 0 },
      ],
    }
    expect(getReshapeHandles(freehand).map((h) => h.id)).toEqual(['tl', 'tr', 'br', 'bl', 'rotate'])
  })

  it('applyReshapeHandle bends hold-locked ink through the dragged handle', () => {
    const locked: DrawAction = {
      tool: 'pen',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      lockedLine: true,
      points: [
        { x: 0, y: 0, pressure: 0.6 },
        { x: 50, y: 50, pressure: 0.6 },
        { x: 100, y: 0, pressure: 0.6 },
      ],
    }
    applyReshapeHandle(locked, 'bend', { x: 50, y: 60 })
    expect(locked.points[1]).toMatchObject({ x: 50, y: 120, pressure: 0.6 })
  })

  it('applyReshapeHandle bends a line through the dragged handle', () => {
    const line = shape('line', 0, 0, 100, 0)
    // beginReshape promotes a straight line to `[start, control, end]` first.
    line.points.splice(1, 0, { x: 50, y: 0 })
    applyReshapeHandle(line, 'bend', { x: 50, y: 40 })
    expect(line.points[0]).toMatchObject({ x: 0, y: 0 })
    expect(line.points[1]).toMatchObject({ x: 50, y: 80 })
    expect(line.points[2]).toMatchObject({ x: 100, y: 0 })
  })

  it('applyReshapeHandle bends an arrow through the dragged handle', () => {
    const arrow: DrawAction = {
      tool: 'arrow',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 0, y: 0 },
        { x: 50, y: 50 },
        { x: 100, y: 0 },
      ],
    }
    applyReshapeHandle(arrow, 'bend', { x: 50, y: 60 })
    // control = 2 × (50, 60) − (50, 0) = (50, 120)
    expect(arrow.points[1]).toMatchObject({ x: 50, y: 120 })
    expect(getReshapeHandles(arrow).find((h) => h.id === 'bend')).toMatchObject({ x: 50, y: 60 })
  })

  it('applyReshapeHandle moves the far endpoint of a bent arrow', () => {
    const arrow: DrawAction = {
      tool: 'arrow',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 0, y: 0 },
        { x: 50, y: 80 },
        { x: 100, y: 0 },
      ],
    }
    applyReshapeHandle(arrow, 'p1', { x: 120, y: 20 })
    expect(arrow.points[0]).toMatchObject({ x: 0, y: 0 })
    expect(arrow.points[1]).toMatchObject({ x: 50, y: 80 })
    expect(arrow.points[2]).toMatchObject({ x: 120, y: 20 })
  })

  it('selectionFrameBounds matches corner handles, not the padded hit box', () => {
    const ellipse = shape('ellipse', 10, 20, 100, 80)
    expect(selectionFrameBounds(ellipse)).toEqual({ x0: 10, y0: 20, x1: 100, y1: 80 })
    const pen: DrawAction = {
      tool: 'pen',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 10, y: 50 },
        { x: 80, y: 90 },
      ],
    }
    expect(selectionFrameBounds(pen)).toEqual({ x0: 10, y0: 50, x1: 80, y1: 90 })
    expect(selectionFrameBounds(shape('line', 10, 20, 100, 80))).toBeNull()
    // Text / stamps frame their glyph / disc extents so the handles sit on the frame.
    const text: DrawAction = {
      tool: 'text',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 50 }],
      text: 'A',
      fontSize: 20,
      textWidth: 10,
    }
    expect(selectionFrameBounds(text)).toEqual({ x0: 12, y0: 37, x1: 22, y1: 63 })
    const stamp: DrawAction = {
      tool: 'stamp',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 100, y: 100 }],
      text: '1',
      fontSize: 20,
    }
    const stampFrame = selectionFrameBounds(stamp)!
    expect(stampFrame.x0).toBeCloseTo(83.6, 5)
    expect(stampFrame.x1).toBeCloseTo(116.4, 5)
  })

  it('getReshapeHandles returns corners and rotate for rect/ellipse', () => {
    const rect = shape('rect', 10, 80, 100, 20)
    const handles = getReshapeHandles(rect)
    expect(handles.map((h) => h.id)).toEqual(['tl', 'tr', 'br', 'bl', 'rotate'])
    expect(handles.find((h) => h.id === 'tl')).toMatchObject({ x: 10, y: 20 })
    expect(handles.find((h) => h.id === 'br')).toMatchObject({ x: 100, y: 80 })
    expect(handles.find((h) => h.id === 'rotate')).toMatchObject({
      x: 55,
      y: 20 - 28,
      cursor: 'grab',
    })
  })

  it('getReshapeHandles returns point-bounds corners and rotate for pen', () => {
    const pen: DrawAction = {
      tool: 'pen',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 10, y: 50 },
        { x: 40, y: 10 },
        { x: 80, y: 90 },
      ],
    }
    const handles = getReshapeHandles(pen)
    expect(handles.map((h) => h.id)).toEqual(['tl', 'tr', 'br', 'bl', 'rotate'])
    expect(handles.find((h) => h.id === 'tl')).toMatchObject({ x: 10, y: 10 })
    expect(handles.find((h) => h.id === 'br')).toMatchObject({ x: 80, y: 90 })
  })

  it('applyReshapeHandle rotate updates rect rotation without moving corners', () => {
    const rect = shape('rect', 0, 0, 100, 100)
    applyReshapeHandle(
      rect,
      'rotate',
      { x: 100, y: 50 },
      {
        originBounds: { x0: 0, y0: 0, x1: 100, y1: 100 },
        originRotation: 0,
        rotateStartAngle: -Math.PI / 2,
      },
    )
    // Drag from top (-π/2) to the right (0) → +90°
    expect(rect.rotation).toBeCloseTo(Math.PI / 2, 5)
    expect(rect.points[0]).toMatchObject({ x: 0, y: 0 })
    expect(rect.points[1]).toMatchObject({ x: 100, y: 100 })
  })

  it('applyReshapeHandle rotate snaps when constrained', () => {
    const rect = shape('rect', 0, 0, 100, 100)
    applyReshapeHandle(
      rect,
      'rotate',
      { x: 80, y: -10 },
      {
        constrain: true,
        angleSnapStep: 45,
        originBounds: { x0: 0, y0: 0, x1: 100, y1: 100 },
        originRotation: 0,
        rotateStartAngle: -Math.PI / 2,
      },
    )
    const deg = ((rect.rotation ?? 0) * 180) / Math.PI
    expect(deg % 45).toBeCloseTo(0, 5)
  })

  it('applyReshapeHandle rotate spins line endpoints around center', () => {
    const line = shape('line', 0, 50, 100, 50)
    applyReshapeHandle(
      line,
      'rotate',
      { x: 100, y: 50 },
      {
        originBounds: { x0: 0, y0: 50, x1: 100, y1: 50 },
        originRotation: 0,
        rotateStartAngle: -Math.PI / 2,
      },
    )
    // From top (-π/2) to the right (0) → +90°; horizontal line becomes vertical.
    expect(line.points[0].x + line.points[1].x).toBeCloseTo(100, 5)
    expect(line.points[0].y + line.points[1].y).toBeCloseTo(100, 5)
    expect(Math.hypot(line.points[1].x - line.points[0].x, line.points[1].y - line.points[0].y)).toBeCloseTo(100, 5)
    expect(Math.abs(line.points[0].x - line.points[1].x)).toBeCloseTo(0, 5)
  })

  it('hitTestReshapeHandle prefers the nearest handle in range', () => {
    const line = shape('line', 0, 0, 100, 0)
    expect(hitTestReshapeHandle(line, { x: 2, y: 3 })?.id).toBe('p0')
    expect(hitTestReshapeHandle(line, { x: 98, y: -2 })?.id).toBe('p1')
    expect(hitTestReshapeHandle(line, { x: 50, y: 0 })?.id).toBe('bend')
    expect(hitTestReshapeHandle(line, { x: 50, y: 30 })).toBeNull()
  })

  it('applyReshapeHandle moves a line endpoint', () => {
    const line = shape('line', 0, 0, 100, 0)
    applyReshapeHandle(line, 'p1', { x: 120, y: 40 })
    expect(line.points[0]).toMatchObject({ x: 0, y: 0 })
    expect(line.points[1]).toMatchObject({ x: 120, y: 40 })
  })

  it('applyReshapeHandle keeps the opposite rect corner fixed', () => {
    const rect = shape('rect', 10, 10, 100, 80)
    applyReshapeHandle(rect, 'tl', { x: 0, y: 0 })
    expect(getReshapeHandles(rect).find((h) => h.id === 'tl')).toMatchObject({ x: 0, y: 0 })
    expect(getReshapeHandles(rect).find((h) => h.id === 'br')).toMatchObject({ x: 100, y: 80 })

    applyReshapeHandle(rect, 'tr', { x: 150, y: -10 })
    expect(getReshapeHandles(rect).find((h) => h.id === 'tr')).toMatchObject({ x: 150, y: -10 })
    expect(getReshapeHandles(rect).find((h) => h.id === 'bl')).toMatchObject({ x: 0, y: 80 })
  })

  it('scalePointsToBounds maps points into the new box', () => {
    const pts = [
      { x: 0, y: 0 },
      { x: 50, y: 50 },
      { x: 100, y: 100 },
    ]
    scalePointsToBounds(pts, { x0: 0, y0: 0, x1: 100, y1: 100 }, { x0: 0, y0: 0, x1: 200, y1: 50 })
    expect(pts[0]).toMatchObject({ x: 0, y: 0 })
    expect(pts[1]).toMatchObject({ x: 100, y: 25 })
    expect(pts[2]).toMatchObject({ x: 200, y: 50 })
  })

  it('applyReshapeHandle scales pen stroke and attached erasers together', () => {
    const pen: DrawAction = {
      tool: 'pen',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ],
      attachedErasers: [
        {
          tool: 'eraser',
          color: '#000',
          lineWidth: 10,
          opacity: 1,
          points: [
            { x: 50, y: 0 },
            { x: 50, y: 50 },
          ],
        },
      ],
    }

    applyReshapeHandle(pen, 'br', { x: 200, y: 200 })
    expect(getPointsBounds(pen.points)).toEqual({ x0: 0, y0: 0, x1: 200, y1: 200 })
    expect(pen.points[1]).toMatchObject({ x: 200, y: 0 })
    expect(pen.attachedErasers![0].points[0]).toMatchObject({ x: 100, y: 0 })
    expect(pen.attachedErasers![0].points[1]).toMatchObject({ x: 100, y: 100 })
  })

  it('aspectLockedFreePoint keeps width/height ratio from the fixed corner', () => {
    const free = aspectLockedFreePoint({ x: 0, y: 0 }, { x: 200, y: 50 }, 2)
    // aspect 2 → height driven by max(200/2, 50) = 100 → size 200×100
    expect(free).toMatchObject({ x: 200, y: 100 })
  })

  it('applyReshapeHandle constrains rect corners to origin aspect', () => {
    const rect = shape('rect', 0, 0, 100, 50) // aspect 2
    applyReshapeHandle(
      rect,
      'br',
      { x: 200, y: 200 },
      {
        constrain: true,
        originAspect: 2,
        originBounds: { x0: 0, y0: 0, x1: 100, y1: 50 },
      },
    )
    const b = getPointsBounds(rect.points)!
    expect((b.x1 - b.x0) / (b.y1 - b.y0)).toBeCloseTo(2, 5)
    expect(b.x0).toBe(0)
    expect(b.y0).toBe(0)
  })

  it('boundsAfterCenterScale keeps the box centered while growing', () => {
    const from = { x0: 0, y0: 0, x1: 100, y1: 80 }
    // Center (50, 40); pointer at (120, 100) → halfW=70, halfH=60.
    const to = boundsAfterCenterScale(from, { x: 120, y: 100 })
    expect(to).toEqual({ x0: -20, y0: -20, x1: 120, y1: 100 })
  })

  it('applyReshapeHandle scales ellipse from center when fromCenter is set', () => {
    const ellipse = shape('ellipse', 0, 0, 100, 100)
    applyReshapeHandle(
      ellipse,
      'br',
      { x: 120, y: 120 },
      {
        fromCenter: true,
        originBounds: { x0: 0, y0: 0, x1: 100, y1: 100 },
      },
    )
    expect(ellipse.points[0]).toMatchObject({ x: -20, y: -20 })
    expect(ellipse.points[1]).toMatchObject({ x: 120, y: 120 })
  })

  it('applyReshapeHandle fromCenter + constrain keeps aspect around the center', () => {
    const rect = shape('rect', 0, 0, 100, 50)
    applyReshapeHandle(
      rect,
      'br',
      { x: 150, y: 200 },
      {
        fromCenter: true,
        constrain: true,
        originAspect: 2,
        originBounds: { x0: 0, y0: 0, x1: 100, y1: 50 },
      },
    )
    const b = getPointsBounds(rect.points)!
    expect((b.x1 - b.x0) / (b.y1 - b.y0)).toBeCloseTo(2, 5)
    expect((b.x0 + b.x1) / 2).toBeCloseTo(50, 5)
    expect((b.y0 + b.y1) / 2).toBeCloseTo(25, 5)
  })

  it('applyReshapeHandle snaps line endpoints to angle when constrained', () => {
    const line = shape('line', 0, 0, 100, 0)
    applyReshapeHandle(line, 'p1', { x: 100, y: 20 }, { constrain: true, angleSnapStep: 45 })
    // 45° snap from nearly-horizontal → 0°
    expect(line.points[1].y).toBeCloseTo(0, 5)
    expect(line.points[1].x).toBeCloseTo(Math.hypot(100, 20), 5)
  })

  it('boundsAfterCornerDrag keeps the opposite corner fixed when crossing it', () => {
    const from = { x0: 10, y0: 10, x1: 100, y1: 80 }
    // Drag BR past TL to (-20, -30); fixed corner must stay at (10, 10).
    const to = boundsAfterCornerDrag(from, 'br', { x: -20, y: -30 })
    expect(to.x1).toBe(10)
    expect(to.y1).toBe(10)
    expect(to.x0).toBe(-20)
    expect(to.y0).toBe(-30)
  })

  it('text and stamps expose four corners plus a rotate handle', () => {
    const text: DrawAction = {
      tool: 'text',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 50 }],
      text: 'A',
      fontSize: 20,
      textWidth: 10,
    }
    const handles = getReshapeHandles(text)
    expect(handles.map((h) => h.id)).toEqual(['tl', 'tr', 'br', 'bl', 'rotate'])
    expect(handles[0]).toMatchObject({ x: 12, y: 37 })
    expect(handles[2]).toMatchObject({ x: 22, y: 63 })

    const stamp: DrawAction = {
      tool: 'stamp',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 100, y: 100 }],
      text: '1',
      fontSize: 20,
    }
    const stampHandles = getReshapeHandles(stamp)
    expect(stampHandles.map((h) => h.id)).toEqual(['tl', 'tr', 'br', 'bl', 'rotate'])
    expect(stampHandles[0].x).toBeCloseTo(83.6, 5)
    expect(stampHandles[2].y).toBeCloseTo(116.4, 5)
  })

  it('scales text uniformly from the anchored corner', () => {
    const text: DrawAction = {
      tool: 'text',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 50 }],
      text: 'A',
      fontSize: 20,
      textWidth: 10,
    }
    const origin = getActionReshapeBounds(text)!
    // 10x26 box, drag BR to 3x → 30x78 anchored at TL (12, 37).
    applyReshapeHandle(text, 'br', { x: 42, y: 115 }, { originBounds: origin, originFontSize: 20, originTextWidth: 10 })
    expect(text.fontSize).toBeCloseTo(60, 5)
    expect(text.textWidth).toBeCloseTo(30, 5)
    expect(text.points[0].x).toBeCloseTo(10, 5)
    expect(text.points[0].y).toBeCloseTo(76, 5)
  })

  it('scales stamps uniformly from the anchored corner', () => {
    const stamp: DrawAction = {
      tool: 'stamp',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 100, y: 100 }],
      text: '1',
      fontSize: 20,
    }
    const origin = getActionReshapeBounds(stamp)!
    applyReshapeHandle(stamp, 'br', { x: 149.2, y: 149.2 }, { originBounds: origin, originFontSize: 20 })
    expect(stamp.fontSize).toBeCloseTo(40, 5)
    expect(stamp.points[0].x).toBeCloseTo(116.4, 5)
    expect(stamp.points[0].y).toBeCloseTo(116.4, 5)
  })

  it('stretches text freely so the dragged corner tracks the pointer', () => {
    const text: DrawAction = {
      tool: 'text',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 50 }],
      text: 'A',
      fontSize: 20,
      textWidth: 10,
    }
    const origin = getActionReshapeBounds(text)!
    // 10x26 box → drag BR to 40x13 (sx=4, sy=0.5), anchored at TL (12, 37).
    applyReshapeHandle(
      text,
      'br',
      { x: 52, y: 50 },
      { originBounds: origin, originFontSize: 20, originTextWidth: 10, originStretchX: 1 },
    )
    expect(text.textWidth).toBeCloseTo(40, 5)
    expect(text.fontSize).toBeCloseTo(10, 5)
    expect(text.stretchX).toBeCloseTo(8, 5)
    expect(text.points[0].x).toBeCloseTo(10, 5)
    expect(text.points[0].y).toBeCloseTo(43.5, 5)
  })

  it('turns a stamp into an ellipse when dragged non-uniformly', () => {
    const stamp: DrawAction = {
      tool: 'stamp',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 100, y: 100 }],
      text: '1',
      fontSize: 20,
    }
    const origin = getActionReshapeBounds(stamp)!
    // 32.8 square → 65.6 x 16.4 (sx=2, sy=0.5), anchored at TL (83.6, 83.6).
    applyReshapeHandle(
      stamp,
      'br',
      { x: 149.2, y: 100 },
      { originBounds: origin, originFontSize: 20, originStretchX: 1 },
    )
    expect(stamp.fontSize).toBeCloseTo(10, 5)
    expect(stamp.stretchX).toBeCloseTo(4, 5)
    const box = getActionReshapeBounds(stamp)!
    expect(box.x1 - box.x0).toBeCloseTo(65.6, 5)
    expect(box.y1 - box.y0).toBeCloseTo(16.4, 5)
  })

  it('keeps the glyph aspect when Shift locks text scaling', () => {
    const text: DrawAction = {
      tool: 'text',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 50 }],
      text: 'A',
      fontSize: 20,
      textWidth: 10,
    }
    const origin = getActionReshapeBounds(text)!
    // 10x26 box → Shift takes the larger axis demand (sx=4), so sy follows it too.
    applyReshapeHandle(
      text,
      'br',
      { x: 52, y: 50 },
      { originBounds: origin, originFontSize: 20, originTextWidth: 10, originStretchX: 1, constrain: true },
    )
    expect(text.textWidth).toBeCloseTo(40, 5)
    expect(text.fontSize).toBeCloseTo(80, 5)
    expect(text.stretchX).toBeUndefined()
    expect(text.points[0].x).toBeCloseTo(10, 5)
    expect(text.points[0].y).toBeCloseTo(89, 5)
  })

  it('keeps an existing text stretch when Shift locks scaling', () => {
    const text: DrawAction = {
      tool: 'text',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 50 }],
      text: 'A',
      fontSize: 20,
      textWidth: 10,
      stretchX: 2,
    }
    const origin = getActionReshapeBounds(text)!
    applyReshapeHandle(
      text,
      'br',
      { x: 52, y: 50 },
      { originBounds: origin, originFontSize: 20, originTextWidth: 10, originStretchX: 2, constrain: true },
    )
    expect(text.stretchX).toBeCloseTo(2, 5)
    const box = getActionReshapeBounds(text)!
    expect(box.x1 - box.x0).toBeCloseTo(40, 5)
    expect(box.y1 - box.y0).toBeCloseTo(104, 5)
  })

  it('keeps a stamp circular when Shift and Alt scale it from the centre', () => {
    const stamp: DrawAction = {
      tool: 'stamp',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 100, y: 100 }],
      text: '1',
      fontSize: 20,
    }
    const origin = getActionReshapeBounds(stamp)!
    // 32.8 square, centre (100, 100) → drag BR to 149.2 → 3x on both axes.
    applyReshapeHandle(
      stamp,
      'br',
      { x: 149.2, y: 100 },
      { originBounds: origin, originFontSize: 20, originStretchX: 1, constrain: true, fromCenter: true },
    )
    expect(stamp.fontSize).toBeCloseTo(60, 5)
    expect(stamp.stretchX).toBeUndefined()
    expect(stamp.points[0]).toMatchObject({ x: 100, y: 100 })
    const box = getActionReshapeBounds(stamp)!
    expect(box.x1 - box.x0).toBeCloseTo(98.4, 5)
    expect(box.y1 - box.y0).toBeCloseTo(98.4, 5)
  })

  it('rotate handle sets rotation on text and stamps', () => {
    const text: DrawAction = {
      tool: 'text',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 50 }],
      text: 'A',
      fontSize: 20,
      textWidth: 10,
    }
    const origin = { x0: 0, y0: 0, x1: 100, y1: 100 }
    // Pointer straight below the centre, start angle 0 (pointing right) → quarter turn.
    applyReshapeHandle(
      text,
      'rotate',
      { x: 50, y: 100 },
      { originBounds: origin, originRotation: 0, rotateStartAngle: 0 },
    )
    expect(text.rotation).toBeCloseTo(Math.PI / 2, 5)
  })

  it('applyReshapeHandle no-ops when corner bounds are unchanged', () => {
    const rect = shape('rect', 100, 80, 10, 10) // reversed diagonal order
    const p0 = { ...rect.points[0] }
    const p1 = { ...rect.points[1] }
    applyReshapeHandle(
      rect,
      'br',
      { x: 100, y: 80 },
      {
        originBounds: { x0: 10, y0: 10, x1: 100, y1: 80 },
      },
    )
    expect(rect.points[0]).toEqual(p0)
    expect(rect.points[1]).toEqual(p1)
  })

  it('multi-selection frame unions the selected bounds and exposes group handles', () => {
    const union = unionReshapeBounds([{ x0: 10, y0: 20, x1: 50, y1: 40 }, null, { x0: 0, y0: 5, x1: 70, y1: 60 }])
    expect(union).toEqual({ x0: 0, y0: 5, x1: 70, y1: 60 })

    const handles = getGroupReshapeHandles(union!)
    expect(handles.map((h) => h.id)).toEqual(['tl', 'tr', 'br', 'bl', 'rotate'])
    expect(handles[4]).toMatchObject({ x: 35, y: 5 - 28 })
    expect(hitTestGroupReshapeHandle(union!, { x: 35, y: 5 - 28 })?.id).toBe('rotate')
    expect(hitTestGroupReshapeHandle(union!, { x: 35, y: 30 })).toBeNull()
  })

  it('rotateActionAround turns a rect around the group pivot', () => {
    const rect = shape('rect', 0, 0, 20, 10)
    rotateActionAround(rect, 0, 0, Math.PI / 2)

    expect(rect.rotation).toBeCloseTo(Math.PI / 2, 10)
    // Local box centre (10, 5) lands on (-5, 10), so the whole box shifts by (-15, 5).
    expect(rect.points[0]).toMatchObject({ x: -15, y: 5 })
    expect(rect.points[1]).toMatchObject({ x: 5, y: 15 })
  })

  it('rotateActionAround moves rotated text by its frame pivot, not its anchor', () => {
    const text: DrawAction = {
      tool: 'text',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 50 }],
      text: 'A',
      fontSize: 20,
      textWidth: 10,
    }
    rotateActionAround(text, 0, 0, Math.PI / 2)

    expect(text.rotation).toBeCloseTo(Math.PI / 2, 10)
    expect(text.textWidth).toBe(10)
    // Ink frame pivot (17, 50) → (-50, 17); the anchor keeps its offset from it.
    expect(text.points[0]).toMatchObject({ x: -57, y: 17 })
  })

  it('rotateActionAround rotates point-based strokes and their erasers', () => {
    const pen: DrawAction = {
      tool: 'pen',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 10, y: 0 },
        { x: 20, y: 0 },
      ],
      attachedErasers: [
        {
          tool: 'eraser',
          color: '#000',
          lineWidth: 8,
          opacity: 1,
          points: [{ x: 15, y: 0 }],
        },
      ],
    }
    rotateActionAround(pen, 0, 0, Math.PI / 2)

    expect(pen.rotation).toBeUndefined()
    expect(pen.points[0].x).toBeCloseTo(0, 10)
    expect(pen.points[0].y).toBeCloseTo(10, 10)
    expect(pen.points[1].x).toBeCloseTo(0, 10)
    expect(pen.points[1].y).toBeCloseTo(20, 10)
    expect(pen.attachedErasers![0].points[0].x).toBeCloseTo(0, 10)
    expect(pen.attachedErasers![0].points[0].y).toBeCloseTo(15, 10)
  })

  it('scaleActionAround scales geometry, text metrics, and erasers uniformly', () => {
    const rect = shape('rect', 10, 10, 30, 20)
    scaleActionAround(rect, 0, 0, 2)
    expect(rect.points[0]).toMatchObject({ x: 20, y: 20 })
    expect(rect.points[1]).toMatchObject({ x: 60, y: 40 })

    const text: DrawAction = {
      tool: 'text',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 50 }],
      text: 'A',
      fontSize: 20,
      textWidth: 100,
    }
    scaleActionAround(text, 0, 0, 2)
    expect(text.fontSize).toBe(40)
    expect(text.textWidth).toBe(200)
    expect(text.points[0]).toMatchObject({ x: 20, y: 100 })

    const pen: DrawAction = {
      tool: 'pen',
      color: '#f00',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 10, y: 10 }],
      attachedErasers: [{ tool: 'eraser', color: '#000', lineWidth: 8, opacity: 1, points: [{ x: 5, y: 5 }] }],
    }
    scaleActionAround(pen, 0, 0, 3)
    expect(pen.points[0]).toMatchObject({ x: 30, y: 30 })
    expect(pen.attachedErasers![0].points[0]).toMatchObject({ x: 15, y: 15 })
  })

  it('uniformScaleFromDrag follows the dominant axis while keeping the ratio', () => {
    const anchor = { x: 0, y: 0 }
    const corner = { x: 100, y: 50 }

    expect(uniformScaleFromDrag(anchor, corner, { x: 200, y: 50 })).toBeCloseTo(2, 10)
    // Vertical drag is 3× while horizontal stays 1× — the larger demand wins.
    expect(uniformScaleFromDrag(anchor, corner, { x: 100, y: 150 })).toBeCloseTo(3, 10)
    // Never collapses to zero.
    expect(uniformScaleFromDrag(anchor, corner, { x: 0, y: 0 }, 0.05)).toBe(0.05)
  })
})
