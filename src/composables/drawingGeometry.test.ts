import { describe, it, expect } from 'vitest'
import type { DrawAction, Point } from './drawingTypes'
import {
  computeBbox,
  computeTextBbox,
  quadraticBounds,
  quadraticControlFromHandle,
  curveBendPoint,
  sampleQuadratic,
  isCurvedLinearAction,
  bboxesIntersect,
  cloneActionWithOffset,
  offsetAttachedErasers,
  updateShapeHitCache,
  distToSeg,
  distancePointToSegment,
  snapPointToAngle,
  perfectCircleCornersFromCenter,
  hitTestAction,
  actionInkNodes,
  hitTestActionWithFootprint,
  classifyFootprintHit,
  resolveObjectEraserSample,
  type FootprintHitKind,
  inkHalfWidth,
  pointInConvexPolygon,
  pointInPolygon,
  prepareLassoPolygon,
  actionSelectedByLasso,
  actionSelectedByRect,
  distancePointToConvexPolygon,
  distanceSegmentToConvexPolygon,
  convexPolygonsOverlap,
  rotatePointAround,
} from './drawingGeometry'
import {
  buildEraserFootprint,
  ERASER_FOOTPRINT_TOLERANCE_PX,
  ERASER_GLYPH_HALF_STROKE,
  type EraserFootprint,
} from '../utils/eraserFootprint'
import { PEN_TAPER } from '../constants/sweptStylus'

function makeAction(overrides: Partial<DrawAction> = {}): DrawAction {
  return {
    tool: 'pen',
    color: '#FF0000',
    lineWidth: 3,
    opacity: 1,
    points: [],
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// computeBbox
// ---------------------------------------------------------------------------
describe('computeBbox', () => {
  it('returns undefined for empty points', () => {
    const action = makeAction({ points: [] })
    expect(computeBbox(action, 10)).toBeUndefined()
  })

  it('computes bbox for a single point with padding', () => {
    const action = makeAction({ points: [{ x: 50, y: 80 }] })
    const bbox = computeBbox(action, 5)
    expect(bbox).toEqual({ x1: 45, y1: 75, x2: 55, y2: 85 })
  })

  it('computes bbox for multiple points', () => {
    const action = makeAction({
      points: [
        { x: 10, y: 20 },
        { x: 40, y: 5 },
        { x: 25, y: 50 },
      ],
    })
    const bbox = computeBbox(action, 0)
    expect(bbox).toEqual({ x1: 10, y1: 5, x2: 40, y2: 50 })
  })

  it('applies padding symmetrically', () => {
    const action = makeAction({
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
    })
    const bbox = computeBbox(action, 15)
    expect(bbox).toEqual({ x1: -15, y1: -15, x2: 115, y2: 115 })
  })

  it('handles negative coordinates', () => {
    const action = makeAction({
      points: [
        { x: -30, y: -10 },
        { x: 20, y: 40 },
      ],
    })
    const bbox = computeBbox(action, 0)
    expect(bbox).toEqual({ x1: -30, y1: -10, x2: 20, y2: 40 })
  })

  it('uses the curve, not the control point, for a bent line/arrow bbox', () => {
    for (const tool of ['line', 'arrow'] as const) {
      const action = makeAction({
        tool,
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 80 },
          { x: 100, y: 0 },
        ],
      })
      expect(computeBbox(action, 0)).toEqual({ x1: 0, y1: 0, x2: 100, y2: 40 })
    }
  })
})

// ---------------------------------------------------------------------------
// bboxesIntersect
// ---------------------------------------------------------------------------
describe('bboxesIntersect', () => {
  it('detects overlapping boxes', () => {
    const a = { x1: 0, y1: 0, x2: 10, y2: 10 }
    const b = { x1: 5, y1: 5, x2: 15, y2: 15 }
    expect(bboxesIntersect(a, b)).toBe(true)
  })

  it('detects non-overlapping boxes', () => {
    const a = { x1: 0, y1: 0, x2: 10, y2: 10 }
    const b = { x1: 20, y1: 20, x2: 30, y2: 30 }
    expect(bboxesIntersect(a, b)).toBe(false)
  })

  it('detects edge-touching boxes as intersecting', () => {
    const a = { x1: 0, y1: 0, x2: 10, y2: 10 }
    const b = { x1: 10, y1: 0, x2: 20, y2: 10 }
    expect(bboxesIntersect(a, b)).toBe(true)
  })

  it('detects containment', () => {
    const outer = { x1: 0, y1: 0, x2: 100, y2: 100 }
    const inner = { x1: 20, y1: 20, x2: 40, y2: 40 }
    expect(bboxesIntersect(outer, inner)).toBe(true)
    expect(bboxesIntersect(inner, outer)).toBe(true)
  })

  it('returns false when separated on Y axis only', () => {
    const a = { x1: 0, y1: 0, x2: 10, y2: 10 }
    const b = { x1: 0, y1: 11, x2: 10, y2: 20 }
    expect(bboxesIntersect(a, b)).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// cloneActionWithOffset
// ---------------------------------------------------------------------------
describe('cloneActionWithOffset', () => {
  it('offsets points by (dx, dy)', () => {
    const action = makeAction({
      points: [
        { x: 10, y: 20 },
        { x: 30, y: 40 },
      ],
    })
    const cloned = cloneActionWithOffset(action, 5, -3)
    expect(cloned.points).toEqual([
      { x: 15, y: 17 },
      { x: 35, y: 37 },
    ])
  })

  it('preserves pressure and pointerType when offsetting', () => {
    const action = makeAction({
      pointerType: 'pen',
      points: [
        { x: 10, y: 20, pressure: 0.4 },
        { x: 30, y: 40, pressure: 0.8 },
      ],
    })
    const cloned = cloneActionWithOffset(action, 5, -3)
    expect(cloned.pointerType).toBe('pen')
    expect(cloned.points).toEqual([
      { x: 15, y: 17, pressure: 0.4 },
      { x: 35, y: 37, pressure: 0.8 },
    ])
  })

  it('offsets bbox', () => {
    const action = makeAction({
      points: [{ x: 0, y: 0 }],
      bbox: { x1: 0, y1: 0, x2: 100, y2: 100 },
    })
    const cloned = cloneActionWithOffset(action, 10, 20)
    expect(cloned.bbox).toEqual({ x1: 10, y1: 20, x2: 110, y2: 120 })
  })

  it('offsets rectHit', () => {
    const action = makeAction({
      points: [{ x: 0, y: 0 }],
      rectHit: { x0: 0, y0: 0, x1: 50, y1: 50 },
    })
    const cloned = cloneActionWithOffset(action, -5, 10)
    expect(cloned.rectHit).toEqual({ x0: -5, y0: 10, x1: 45, y1: 60 })
  })

  it('offsets ellipseHit (cx/cy only, rx/ry unchanged)', () => {
    const action = makeAction({
      points: [{ x: 0, y: 0 }],
      ellipseHit: { cx: 50, cy: 50, rx: 30, ry: 20 },
    })
    const cloned = cloneActionWithOffset(action, 10, 10)
    expect(cloned.ellipseHit).toEqual({ cx: 60, cy: 60, rx: 30, ry: 20 })
  })

  it('preserves undefined optional fields', () => {
    const action = makeAction({ points: [{ x: 0, y: 0 }] })
    const cloned = cloneActionWithOffset(action, 1, 1)
    expect(cloned.bbox).toBeUndefined()
    expect(cloned.rectHit).toBeUndefined()
    expect(cloned.ellipseHit).toBeUndefined()
    expect(cloned.attachedErasers).toBeUndefined()
  })

  it('recursively offsets attachedErasers', () => {
    const eraser = makeAction({
      tool: 'eraser',
      points: [{ x: 5, y: 5 }],
      bbox: { x1: 0, y1: 0, x2: 10, y2: 10 },
    })
    const action = makeAction({
      points: [{ x: 20, y: 20 }],
      attachedErasers: [eraser],
    })
    const cloned = cloneActionWithOffset(action, 100, 200)
    expect(cloned.attachedErasers).toHaveLength(1)
    expect(cloned.attachedErasers![0].points[0]).toEqual({ x: 105, y: 205 })
    expect(cloned.attachedErasers![0].bbox).toEqual({ x1: 100, y1: 200, x2: 110, y2: 210 })
  })

  it('gives the clone its own textOutline style object', () => {
    const action = makeAction({
      tool: 'text',
      points: [{ x: 10, y: 20 }],
      text: 'A',
      textOutline: { enabled: true, colorMode: 'fixed', color: '#000000', width: 2 },
    })
    const cloned = cloneActionWithOffset(action, 10, 10)

    expect(cloned.textOutline).toEqual(action.textOutline)
    expect(cloned.textOutline).not.toBe(action.textOutline)
    cloned.textOutline!.width = 99
    expect(action.textOutline!.width).toBe(2)
  })

  it('does not mutate the original action', () => {
    const action = makeAction({
      points: [{ x: 10, y: 20 }],
      bbox: { x1: 5, y1: 15, x2: 15, y2: 25 },
    })
    cloneActionWithOffset(action, 99, 99)
    expect(action.points[0]).toEqual({ x: 10, y: 20 })
    expect(action.bbox).toEqual({ x1: 5, y1: 15, x2: 15, y2: 25 })
  })
})

// ---------------------------------------------------------------------------
// offsetAttachedErasers
// ---------------------------------------------------------------------------
describe('offsetAttachedErasers', () => {
  it('does nothing when no attachedErasers', () => {
    const action = makeAction({ points: [{ x: 0, y: 0 }] })
    offsetAttachedErasers(action, 10, 10)
    expect(action.attachedErasers).toBeUndefined()
  })

  it('does nothing for empty attachedErasers array', () => {
    const action = makeAction({ points: [{ x: 0, y: 0 }], attachedErasers: [] })
    offsetAttachedErasers(action, 10, 10)
    expect(action.attachedErasers).toEqual([])
  })

  it('offsets each attached eraser in place', () => {
    const e1 = makeAction({ tool: 'eraser', points: [{ x: 10, y: 20 }] })
    const e2 = makeAction({ tool: 'eraser', points: [{ x: 30, y: 40 }] })
    const action = makeAction({ points: [{ x: 0, y: 0 }], attachedErasers: [e1, e2] })
    offsetAttachedErasers(action, 5, -5)
    expect(action.attachedErasers![0].points[0]).toEqual({ x: 15, y: 15 })
    expect(action.attachedErasers![1].points[0]).toEqual({ x: 35, y: 35 })
  })
})

// ---------------------------------------------------------------------------
// updateShapeHitCache
// ---------------------------------------------------------------------------
describe('updateShapeHitCache', () => {
  it('clears caches for fewer than 2 points', () => {
    const action = makeAction({
      tool: 'rect',
      points: [{ x: 0, y: 0 }],
      rectHit: { x0: 0, y0: 0, x1: 1, y1: 1 },
    })
    updateShapeHitCache(action)
    expect(action.rectHit).toBeUndefined()
    expect(action.ellipseHit).toBeUndefined()
  })

  it('computes rectHit for rect tool', () => {
    const action = makeAction({
      tool: 'rect',
      points: [
        { x: 30, y: 10 },
        { x: 10, y: 50 },
      ],
    })
    updateShapeHitCache(action)
    expect(action.rectHit).toEqual({ x0: 10, y0: 10, x1: 30, y1: 50 })
    expect(action.ellipseHit).toBeUndefined()
  })

  it('computes ellipseHit for ellipse tool', () => {
    const action = makeAction({
      tool: 'ellipse',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 60 },
      ],
    })
    updateShapeHitCache(action)
    expect(action.ellipseHit).toEqual({ cx: 50, cy: 30, rx: 50, ry: 30 })
    expect(action.rectHit).toBeUndefined()
  })

  it('does nothing for pen tool', () => {
    const action = makeAction({
      tool: 'pen',
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ],
    })
    updateShapeHitCache(action)
    expect(action.rectHit).toBeUndefined()
    expect(action.ellipseHit).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// distToSeg / distancePointToSegment
// ---------------------------------------------------------------------------
describe('distToSeg', () => {
  it('returns 0 when point is on the segment', () => {
    expect(distToSeg(5, 0, 0, 0, 10, 0)).toBe(0)
  })

  it('returns perpendicular distance to mid-segment', () => {
    expect(distToSeg(5, 3, 0, 0, 10, 0)).toBe(3)
  })

  it('returns distance to nearest endpoint when projection falls outside', () => {
    const d = distToSeg(15, 0, 0, 0, 10, 0)
    expect(d).toBe(5)
  })

  it('handles degenerate segment (single point)', () => {
    const d = distToSeg(3, 4, 0, 0, 0, 0)
    expect(d).toBe(5)
  })

  it('handles diagonal segment', () => {
    // perpendicular distance from (0,1) to segment (0,0)→(1,1) = 1/√2
    const d = distToSeg(0, 1, 0, 0, 1, 1)
    expect(d).toBeCloseTo(Math.SQRT1_2, 10)
  })
})

describe('distancePointToSegment', () => {
  it('delegates to distToSeg with Point objects', () => {
    const p: Point = { x: 5, y: 3 }
    const a: Point = { x: 0, y: 0 }
    const b: Point = { x: 10, y: 0 }
    expect(distancePointToSegment(p, a, b)).toBe(3)
  })
})

// ---------------------------------------------------------------------------
// snapPointToAngle
// ---------------------------------------------------------------------------
describe('snapPointToAngle', () => {
  it('keeps the raw point when the segment is already aligned', () => {
    const snapped = snapPointToAngle({ x: 0, y: 0 }, { x: 100, y: 0 })
    expect(snapped.x).toBeCloseTo(100)
    expect(snapped.y).toBeCloseTo(0)
  })

  it('snaps to the nearest 15-degree angle while preserving length', () => {
    const snapped = snapPointToAngle({ x: 0, y: 0 }, { x: 100, y: 50 })
    const angle = Math.atan2(snapped.y, snapped.x)
    expect((angle * 180) / Math.PI).toBeCloseTo(30, 1)
    expect(Math.hypot(snapped.x, snapped.y)).toBeCloseTo(Math.hypot(100, 50), 10)
  })

  it('supports fine custom steps (1 degree) with fractional values', () => {
    const snapped = snapPointToAngle({ x: 0, y: 0 }, { x: 100, y: 37 }, 1)
    const angleDeg = (Math.atan2(snapped.y, snapped.x) * 180) / Math.PI
    expect(angleDeg).toBeCloseTo(Math.round((Math.atan2(37, 100) * 180) / Math.PI), 5)
    expect(Math.hypot(snapped.x, snapped.y)).toBeCloseTo(Math.hypot(100, 37), 10)
  })

  it('returns a copy of the raw point when length is zero', () => {
    const raw = { x: 10, y: 10 }
    const snapped = snapPointToAngle({ x: 10, y: 10 }, raw)
    expect(snapped).toEqual(raw)
    expect(snapped).not.toBe(raw)
  })
})

// ---------------------------------------------------------------------------
// perfectCircleCornersFromCenter
// ---------------------------------------------------------------------------
describe('perfectCircleCornersFromCenter', () => {
  it('expands equally in all directions from the center', () => {
    const { start, end } = perfectCircleCornersFromCenter({ x: 100, y: 80 }, { x: 130, y: 80 })
    expect(start).toEqual({ x: 70, y: 50 })
    expect(end).toEqual({ x: 130, y: 110 })
  })

  it('uses Euclidean distance so diagonal drags grow the full radius', () => {
    const { start, end } = perfectCircleCornersFromCenter({ x: 0, y: 0 }, { x: 30, y: 40 })
    expect(start.x).toBeCloseTo(-50)
    expect(start.y).toBeCloseTo(-50)
    expect(end.x).toBeCloseTo(50)
    expect(end.y).toBeCloseTo(50)
  })

  it('collapses to a point when the pointer is on the center', () => {
    const { start, end } = perfectCircleCornersFromCenter({ x: 12, y: 34 }, { x: 12, y: 34 })
    expect(start).toEqual({ x: 12, y: 34 })
    expect(end).toEqual({ x: 12, y: 34 })
  })
})

// ---------------------------------------------------------------------------
// hitTestAction
// ---------------------------------------------------------------------------
describe('hitTestAction', () => {
  describe('general', () => {
    it('returns false for empty points', () => {
      const action = makeAction({ points: [] })
      expect(hitTestAction(action, { x: 0, y: 0 })).toBe(false)
    })

    it('returns false when point is outside bbox', () => {
      const action = makeAction({
        points: [
          { x: 0, y: 0 },
          { x: 10, y: 10 },
        ],
        bbox: { x1: -5, y1: -5, x2: 15, y2: 15 },
      })
      expect(hitTestAction(action, { x: 100, y: 100 })).toBe(false)
    })
  })

  describe('pen tool', () => {
    it('keeps fractional tangencies and tests segments crossing the entire hover box', () => {
      const action = makeAction({
        points: [
          { x: 0.3, y: -100 },
          { x: 0.3, y: 100 },
          { x: 200, y: 100 },
        ],
      })
      expect(hitTestAction(action, { x: 10.3, y: 0 })).toBe(true)
      expect(hitTestAction(action, { x: 10.30000001, y: 0 })).toBe(false)
      expect(hitTestAction(action, { x: 100, y: 112 }, 2)).toBe(true)
      expect(hitTestAction(action, { x: 208, y: 108 })).toBe(false)
    })

    it('hits a single-point pen stroke', () => {
      const action = makeAction({
        tool: 'pen',
        lineWidth: 3,
        points: [{ x: 50, y: 50 }],
        bbox: { x1: 40, y1: 40, x2: 60, y2: 60 },
      })
      expect(hitTestAction(action, { x: 50, y: 50 })).toBe(true)
    })

    it('hits near a pen segment', () => {
      const action = makeAction({
        tool: 'pen',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        bbox: { x1: -15, y1: -15, x2: 115, y2: 15 },
      })
      expect(hitTestAction(action, { x: 50, y: 5 })).toBe(true)
    })

    it('misses far from a pen segment', () => {
      const action = makeAction({
        tool: 'pen',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        bbox: { x1: -15, y1: -50, x2: 115, y2: 50 },
      })
      expect(hitTestAction(action, { x: 50, y: 40 })).toBe(false)
    })

    it('extraMargin expands hit radius', () => {
      const action = makeAction({
        tool: 'pen',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        bbox: { x1: -15, y1: -50, x2: 115, y2: 50 },
      })
      expect(hitTestAction(action, { x: 50, y: 40 }, 30)).toBe(true)
    })
  })

  describe('highlighter tool', () => {
    it('hits near a highlighter segment', () => {
      const action = makeAction({
        tool: 'highlighter',
        lineWidth: 20,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        bbox: { x1: -25, y1: -25, x2: 125, y2: 25 },
      })
      expect(hitTestAction(action, { x: 50, y: 8 })).toBe(true)
    })
  })

  describe('line tool', () => {
    it('hits near a line', () => {
      const action = makeAction({
        tool: 'line',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        bbox: { x1: -15, y1: -15, x2: 115, y2: 15 },
      })
      expect(hitTestAction(action, { x: 50, y: 5 })).toBe(true)
    })

    it('misses far from a line', () => {
      const action = makeAction({
        tool: 'line',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        bbox: { x1: -15, y1: -50, x2: 115, y2: 50 },
      })
      expect(hitTestAction(action, { x: 50, y: 40 })).toBe(false)
    })

    it('returns false for line with fewer than 2 points', () => {
      const action = makeAction({
        tool: 'line',
        points: [{ x: 0, y: 0 }],
        bbox: { x1: -15, y1: -15, x2: 15, y2: 15 },
      })
      expect(hitTestAction(action, { x: 0, y: 0 })).toBe(false)
    })
  })

  describe('arrow tool', () => {
    it('detects bent lines and arrows by point count', () => {
      for (const tool of ['line', 'arrow'] as const) {
        expect(
          isCurvedLinearAction(
            makeAction({
              tool,
              points: [
                { x: 0, y: 0 },
                { x: 100, y: 0 },
              ],
            }),
          ),
        ).toBe(false)
        expect(
          isCurvedLinearAction(
            makeAction({
              tool,
              points: [
                { x: 0, y: 0 },
                { x: 50, y: 80 },
                { x: 100, y: 0 },
              ],
            }),
          ),
        ).toBe(true)
      }
      expect(
        isCurvedLinearAction(
          makeAction({
            tool: 'rect',
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 80 },
              { x: 100, y: 0 },
            ],
          }),
        ),
      ).toBe(false)
    })

    it('hits near a curved line/arrow shaft', () => {
      for (const tool of ['line', 'arrow'] as const) {
        const action = makeAction({
          tool,
          lineWidth: 3,
          points: [
            { x: 0, y: 0 },
            { x: 50, y: 80 },
            { x: 100, y: 0 },
          ],
          bbox: { x1: -15, y1: -15, x2: 115, y2: 55 },
        })
        // B(0.5) = (50, 40) sits on the curve.
        expect(hitTestAction(action, { x: 50, y: 40 })).toBe(true)
        expect(hitTestAction(action, { x: 50, y: 70 })).toBe(false)
      }
    })

    it('hits near an arrow shaft', () => {
      const action = makeAction({
        tool: 'arrow',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
        ],
        bbox: { x1: -15, y1: -15, x2: 115, y2: 15 },
      })
      expect(hitTestAction(action, { x: 50, y: 5 })).toBe(true)
    })
  })

  describe('quadratic arrow helpers', () => {
    const p0 = { x: 0, y: 0 }
    const c = { x: 50, y: 80 }
    const p1 = { x: 100, y: 0 }

    it('computes tight bounds from curve extrema, not the control point', () => {
      const b = quadraticBounds(p0, c, p1)
      expect(b.x0).toBeCloseTo(0, 5)
      expect(b.y0).toBeCloseTo(0, 5)
      expect(b.x1).toBeCloseTo(100, 5)
      expect(b.y1).toBeCloseTo(40, 5)
    })

    it('round-trips the bend handle through the control point', () => {
      const control = quadraticControlFromHandle(p0, p1, { x: 50, y: 40 })
      expect(control.x).toBeCloseTo(50, 5)
      expect(control.y).toBeCloseTo(80, 5)

      for (const tool of ['line', 'arrow'] as const) {
        const action = makeAction({ tool, points: [p0, control, p1] })
        expect(curveBendPoint(action)).toMatchObject({ x: 50, y: 40 })
      }
    })

    it('uses the chord midpoint for a straight line/arrow bend handle', () => {
      for (const tool of ['line', 'arrow'] as const) {
        const action = makeAction({
          tool,
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 60 },
          ],
        })
        expect(curveBendPoint(action)).toMatchObject({ x: 50, y: 30 })
      }
      expect(curveBendPoint(makeAction({ tool: 'rect', points: [p0, p1] }))).toBeNull()
    })

    it('samples inclusive endpoints', () => {
      const samples = sampleQuadratic(p0, c, p1, 4)
      expect(samples).toHaveLength(5)
      expect(samples[0]).toMatchObject({ x: 0, y: 0 })
      expect(samples[4]).toMatchObject({ x: 100, y: 0 })
      expect(samples[2]).toMatchObject({ x: 50, y: 40 })
    })
  })

  describe('hold-locked ink', () => {
    const straight = makeAction({
      tool: 'pen',
      lockedLine: true,
      // 时间戳相差很大（速度很快）：如果锁定的直线也吃速度，笔宽会变细。
      points: [
        { x: 0, y: 0, pressure: 0.6, t: 0 },
        { x: 100, y: 0, pressure: 0.6, t: 5 },
      ],
    })
    const bent = makeAction({
      tool: 'pen',
      lockedLine: true,
      points: [
        { x: 0, y: 0, pressure: 0.6 },
        { x: 50, y: 80, pressure: 0.6 },
        { x: 100, y: 0, pressure: 0.6 },
      ],
    })

    it('treats only locked ink as a bendable linear path', () => {
      expect(isCurvedLinearAction(straight)).toBe(false)
      expect(isCurvedLinearAction(bent)).toBe(true)
      expect(
        isCurvedLinearAction(
          makeAction({
            tool: 'pen',
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 80 },
              { x: 100, y: 0 },
            ],
          }),
        ),
      ).toBe(false)
      expect(curveBendPoint(straight)).toMatchObject({ x: 50, y: 0 })
      expect(curveBendPoint(bent)).toMatchObject({ x: 50, y: 40 })
    })

    it('uses the curve for bbox and hit testing', () => {
      expect(computeBbox(bent, 0)).toEqual({ x1: 0, y1: 0, x2: 100, y2: 40 })
      expect(hitTestAction(bent, { x: 50, y: 40 })).toBe(true)
      expect(hitTestAction(bent, { x: 50, y: 70 })).toBe(false)
    })

    it('paints a locked line at uniform width — a shape carries no 锋', () => {
      const ink = actionInkNodes(straight)!
      // 3 / 2 = 1.5px at every sample, tip included: two round caps, no taper.
      expect(Math.min(...ink.map((n) => n.r))).toBeCloseTo(1.5, 10)
      expect(Math.max(...ink.map((n) => n.r))).toBeCloseTo(1.5, 10)

      // The same samples as freehand ink taper the lifted tip and thin out under speed.
      const freehand = actionInkNodes({ ...straight, lockedLine: false })!
      expect(freehand[freehand.length - 1].r).toBeLessThan(1.5)
      expect(freehand[0].r).toBeCloseTo(1.5, 10)
      expect(Math.min(...freehand.map((n) => n.r))).toBeLessThan(1)
    })
  })

  describe('rect tool', () => {
    it('hits on the edge of a rectangle', () => {
      const action = makeAction({
        tool: 'rect',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 80 },
        ],
        bbox: { x1: -15, y1: -15, x2: 115, y2: 95 },
      })
      // point near top edge
      expect(hitTestAction(action, { x: 50, y: 2 })).toBe(true)
    })

    it('misses inside a rectangle (not filled)', () => {
      const action = makeAction({
        tool: 'rect',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 200 },
        ],
        bbox: { x1: -15, y1: -15, x2: 215, y2: 215 },
      })
      expect(hitTestAction(action, { x: 100, y: 100 })).toBe(false)
    })

    it('hits anywhere inside a filled rectangle', () => {
      const action = makeAction({
        tool: 'rect',
        lineWidth: 3,
        fill: 1,
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 200 },
        ],
        bbox: { x1: -15, y1: -15, x2: 215, y2: 215 },
      })
      expect(hitTestAction(action, { x: 100, y: 100 })).toBe(true)
      // Outline-only probe (drag mode with a drawing tool): the interior stays free to draw on.
      expect(hitTestAction(action, { x: 100, y: 100 }, 0, false)).toBe(false)
      expect(hitTestAction(action, { x: 100, y: 1 }, 0, false)).toBe(true)
    })

    it('hits inside a filled rotated rectangle only within its rotated frame', () => {
      const action = makeAction({
        tool: 'rect',
        lineWidth: 2,
        fill: 1,
        rotation: Math.PI / 4,
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 200 },
        ],
        bbox: { x1: -50, y1: -50, x2: 250, y2: 250 },
      })
      updateShapeHitCache(action)
      expect(hitTestAction(action, { x: 100, y: 100 })).toBe(true)
      // Inside the upright square but beyond the edge of the 45° rotated one.
      expect(hitTestAction(action, { x: 20, y: 20 })).toBe(false)
    })

    it('uses cached rectHit when available', () => {
      const action = makeAction({
        tool: 'rect',
        lineWidth: 3,
        points: [
          { x: 50, y: 50 },
          { x: 0, y: 0 },
        ],
        rectHit: { x0: 0, y0: 0, x1: 50, y1: 50 },
        bbox: { x1: -15, y1: -15, x2: 65, y2: 65 },
      })
      expect(hitTestAction(action, { x: 25, y: 1 })).toBe(true)
    })

    it('returns false for rect with fewer than 2 points', () => {
      const action = makeAction({
        tool: 'rect',
        points: [{ x: 0, y: 0 }],
        bbox: { x1: -15, y1: -15, x2: 15, y2: 15 },
      })
      expect(hitTestAction(action, { x: 0, y: 0 })).toBe(false)
    })
  })

  describe('ellipse tool', () => {
    it('hits on the perimeter of an ellipse', () => {
      const action = makeAction({
        tool: 'ellipse',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 60 },
        ],
        ellipseHit: { cx: 50, cy: 30, rx: 50, ry: 30 },
        bbox: { x1: -15, y1: -15, x2: 115, y2: 75 },
      })
      // rightmost point of ellipse
      expect(hitTestAction(action, { x: 100, y: 30 })).toBe(true)
    })

    it('misses inside a large ellipse', () => {
      const action = makeAction({
        tool: 'ellipse',
        lineWidth: 3,
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 200 },
        ],
        ellipseHit: { cx: 100, cy: 100, rx: 100, ry: 100 },
        bbox: { x1: -15, y1: -15, x2: 215, y2: 215 },
      })
      expect(hitTestAction(action, { x: 100, y: 100 })).toBe(false)
    })

    it('hits inside a filled ellipse but not in its bbox corners', () => {
      const action = makeAction({
        tool: 'ellipse',
        lineWidth: 3,
        fill: 1,
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 200 },
        ],
        ellipseHit: { cx: 100, cy: 100, rx: 100, ry: 100 },
        bbox: { x1: -15, y1: -15, x2: 215, y2: 215 },
      })
      expect(hitTestAction(action, { x: 100, y: 100 })).toBe(true)
      expect(hitTestAction(action, { x: 20, y: 20 })).toBe(false)
      expect(hitTestAction(action, { x: 100, y: 100 }, 0, false)).toBe(false)
      expect(hitTestAction(action, { x: 200, y: 100 }, 0, false)).toBe(true)
    })

    it('hits a degenerate (tiny) ellipse at its center', () => {
      const action = makeAction({
        tool: 'ellipse',
        lineWidth: 3,
        points: [
          { x: 50, y: 50 },
          { x: 50, y: 50 },
        ],
        ellipseHit: { cx: 50, cy: 50, rx: 0, ry: 0 },
        bbox: { x1: 35, y1: 35, x2: 65, y2: 65 },
      })
      expect(hitTestAction(action, { x: 50, y: 50 })).toBe(true)
    })

    it('returns false for ellipse with fewer than 2 points', () => {
      const action = makeAction({
        tool: 'ellipse',
        points: [{ x: 50, y: 50 }],
        bbox: { x1: 35, y1: 35, x2: 65, y2: 65 },
      })
      expect(hitTestAction(action, { x: 50, y: 50 })).toBe(false)
    })
  })

  describe('text tool', () => {
    it('hits inside the text bounding box', () => {
      const action = makeAction({
        tool: 'text',
        lineWidth: 3,
        points: [{ x: 100, y: 100 }],
        text: 'Hello',
        fontSize: 24,
        textWidth: 60,
        bbox: { x1: 85, y1: 75, x2: 170, y2: 140 },
      })
      expect(hitTestAction(action, { x: 110, y: 105 })).toBe(true)
    })

    it('misses outside the text bounding box', () => {
      const action = makeAction({
        tool: 'text',
        lineWidth: 3,
        points: [{ x: 100, y: 100 }],
        text: 'Hello',
        fontSize: 24,
        textWidth: 60,
        bbox: { x1: 85, y1: 75, x2: 170, y2: 140 },
      })
      expect(hitTestAction(action, { x: 300, y: 300 })).toBe(false)
    })

    it('accounts for multiline text height', () => {
      const action = makeAction({
        tool: 'text',
        lineWidth: 3,
        points: [{ x: 50, y: 50 }],
        text: 'Line1\nLine2\nLine3',
        fontSize: 20,
        textWidth: 80,
        bbox: { x1: 30, y1: 20, x2: 160, y2: 150 },
      })
      // within the multiline region (content height = lineCount * lh, plus 10px pad)
      const lh = Math.round(20 * 1.3)
      const boxY = 50 - lh / 2 - 10
      const boxBottom = boxY + 3 * lh + 20
      expect(hitTestAction(action, { x: 60, y: boxBottom - 5 })).toBe(true)
      // one full line below the frame must miss (regression: old bbox was +lh too tall)
      expect(hitTestAction(action, { x: 60, y: boxBottom + lh / 2 })).toBe(false)
    })

    it('computeTextBbox height matches line centers without an extra blank line', () => {
      const fs = 24
      const lh = Math.round(fs * 1.3)
      const action = makeAction({
        tool: 'text',
        points: [{ x: 100, y: 100 }],
        text: '多对对',
        fontSize: fs,
        textWidth: 80,
      })
      const box = computeTextBbox(action)!
      expect(box.y1).toBe(100 - lh / 2 - 10)
      expect(box.y2).toBe(100 - lh / 2 + lh + 10)
      expect(box.y2 - box.y1).toBe(lh + 20)
    })

    it('returns false for text without text content', () => {
      const action = makeAction({
        tool: 'text',
        points: [{ x: 50, y: 50 }],
        bbox: { x1: 35, y1: 35, x2: 65, y2: 65 },
      })
      // no text → falls through to generic path, no special text handling
      expect(hitTestAction(action, { x: 50, y: 50 })).toBe(false)
    })
  })

  describe('stamp tool', () => {
    it('hits inside the stamp circle', () => {
      const action = makeAction({
        tool: 'stamp',
        lineWidth: 3,
        points: [{ x: 100, y: 100 }],
        text: '1',
        fontSize: 24,
        bbox: { x1: 82, y1: 82, x2: 118, y2: 118 },
      })
      expect(hitTestAction(action, { x: 100, y: 100 })).toBe(true)
      expect(hitTestAction(action, { x: 110, y: 100 })).toBe(true)
    })

    it('misses outside the stamp circle', () => {
      const action = makeAction({
        tool: 'stamp',
        lineWidth: 3,
        points: [{ x: 100, y: 100 }],
        text: '1',
        fontSize: 24,
        bbox: { x1: 82, y1: 82, x2: 118, y2: 118 },
      })
      expect(hitTestAction(action, { x: 160, y: 100 })).toBe(false)
    })

    it('follows the stretched disc when a stamp becomes an ellipse', () => {
      const action = makeAction({
        tool: 'stamp',
        lineWidth: 3,
        points: [{ x: 100, y: 100 }],
        text: '1',
        fontSize: 24,
        stretchX: 3,
        bbox: { x1: 40, y1: 82, x2: 160, y2: 118 },
      })
      // stampRadius(24, '1') = 19.68 → rx = 59.04, ry stays 19.68.
      expect(hitTestAction(action, { x: 155, y: 100 })).toBe(true)
      expect(hitTestAction(action, { x: 100, y: 155 })).toBe(false)
    })

    it('rotates the stamp hit disc with the shape', () => {
      const action = makeAction({
        tool: 'stamp',
        lineWidth: 3,
        points: [{ x: 100, y: 100 }],
        text: '1',
        fontSize: 24,
        stretchX: 3,
        rotation: Math.PI / 2,
        // Rotated AABB: rx = 59.04 runs vertically, ry = 19.68 horizontally.
        bbox: { x1: 80.32, y1: 40.96, x2: 119.68, y2: 159.04 },
      })
      // Quarter turn swaps the axes: the long radius now runs vertically.
      expect(hitTestAction(action, { x: 100, y: 155 })).toBe(true)
      expect(hitTestAction(action, { x: 155, y: 100 })).toBe(false)
    })
  })
})

// ---------------------------------------------------------------------------
// inkHalfWidth — how far the paint reaches beside the centreline
// ---------------------------------------------------------------------------
describe('inkHalfWidth', () => {
  it('is half the stroke width for uniform ink', () => {
    expect(inkHalfWidth(makeAction({ tool: 'pen', lineWidth: 6 }))).toBe(3)
    expect(inkHalfWidth(makeAction({ tool: 'highlighter', lineWidth: 21 }))).toBe(10.5)
    expect(inkHalfWidth(makeAction({ tool: 'rect', lineWidth: 4 }))).toBe(2)
    expect(inkHalfWidth(makeAction({ tool: 'arrow', lineWidth: 1.15 }))).toBeCloseTo(0.575, 10)
  })

  it('uses the widest pressure radius for solid pressure ink', () => {
    // pressureFloor + pressureRange = 0.55 + 0.9 = 1.45 → 6 / 2 × 1.45
    expect(inkHalfWidth(makeAction({ tool: 'pen', lineWidth: 6, pointerType: 'pen' }))).toBeCloseTo(4.35, 10)
    expect(inkHalfWidth(makeAction({ tool: 'pen', lineWidth: 6, pointerType: 'touch' }))).toBeCloseTo(4.35, 10)
    expect(inkHalfWidth(makeAction({ tool: 'pen', lineWidth: 6, pointerType: 'mouse' }))).toBe(3)
  })

  it('keeps the constant width for dashed pen ink (stroked, not swept)', () => {
    expect(inkHalfWidth(makeAction({ tool: 'pen', lineWidth: 6, pointerType: 'pen', dashStyle: 'dashed' }))).toBe(3)
    expect(inkHalfWidth(makeAction({ tool: 'pen', lineWidth: 6, pointerType: 'pen', dashStyle: 'dotted' }))).toBe(3)
  })

  it('never reports a zero-width band for a degenerate action', () => {
    expect(inkHalfWidth(makeAction({ tool: 'pen', lineWidth: 0 }))).toBe(0.5)
  })
})

// ---------------------------------------------------------------------------
// Convex polygon probe helpers (the eraser footprint)
// ---------------------------------------------------------------------------
/** Axis-aligned square probe, `half` px around (cx, cy). */
function squareProbe(cx: number, cy: number, half: number, expand = 0): EraserFootprint {
  return {
    polygon: [
      { x: cx - half, y: cy - half },
      { x: cx + half, y: cy - half },
      { x: cx + half, y: cy + half },
      { x: cx - half, y: cy + half },
    ],
    expand,
    bounds: { x1: cx - half - expand, y1: cy - half - expand, x2: cx + half + expand, y2: cy + half + expand },
  }
}

describe('pointInConvexPolygon', () => {
  const square = squareProbe(0, 0, 5).polygon

  it('accepts interior and boundary points', () => {
    expect(pointInConvexPolygon({ x: 0, y: 0 }, square)).toBe(true)
    expect(pointInConvexPolygon({ x: 4.9, y: -4.9 }, square)).toBe(true)
    expect(pointInConvexPolygon({ x: 5, y: 0 }, square)).toBe(true)
  })

  it('rejects points outside any edge', () => {
    expect(pointInConvexPolygon({ x: 5.1, y: 0 }, square)).toBe(false)
    expect(pointInConvexPolygon({ x: 0, y: -5.1 }, square)).toBe(false)
    expect(pointInConvexPolygon({ x: 99, y: 99 }, square)).toBe(false)
  })

  it('works for either winding', () => {
    expect(pointInConvexPolygon({ x: 0, y: 0 }, [...square].reverse())).toBe(true)
    expect(pointInConvexPolygon({ x: 99, y: 0 }, [...square].reverse())).toBe(false)
  })
})

describe('distancePointToConvexPolygon', () => {
  const square = squareProbe(0, 0, 5).polygon

  it('is zero inside', () => {
    expect(distancePointToConvexPolygon({ x: 0, y: 0 }, square)).toBe(0)
    expect(distancePointToConvexPolygon({ x: 5, y: 5 }, square)).toBe(0)
  })

  it('measures perpendicular distance beside an edge', () => {
    expect(distancePointToConvexPolygon({ x: 8, y: 0 }, square)).toBeCloseTo(3, 10)
    expect(distancePointToConvexPolygon({ x: 0, y: -9 }, square)).toBeCloseTo(4, 10)
  })

  it('measures corner distance on the diagonal', () => {
    expect(distancePointToConvexPolygon({ x: 8, y: 8 }, square)).toBeCloseTo(Math.hypot(3, 3), 10)
  })
})

describe('distanceSegmentToConvexPolygon', () => {
  const square = squareProbe(0, 0, 5).polygon

  it('is zero when either endpoint is inside', () => {
    expect(distanceSegmentToConvexPolygon({ x: 0, y: 0 }, { x: 50, y: 50 }, square)).toBe(0)
  })

  it('is zero when the segment crosses with both endpoints outside', () => {
    expect(distanceSegmentToConvexPolygon({ x: -20, y: 0 }, { x: 20, y: 0 }, square)).toBe(0)
    expect(distanceSegmentToConvexPolygon({ x: 20, y: -20 }, { x: -20, y: 20 }, square)).toBe(0)
  })

  it('measures the gap of a parallel segment', () => {
    expect(distanceSegmentToConvexPolygon({ x: -20, y: 8 }, { x: 20, y: 8 }, square)).toBeCloseTo(3, 10)
  })

  it('measures corner distance for a segment that misses the corner', () => {
    // x + y = 11 passes 0.7071px outside the (5, 5) corner and never enters the square.
    const gap = distanceSegmentToConvexPolygon({ x: 9, y: 2 }, { x: 2, y: 9 }, square)
    expect(gap).toBeCloseTo(Math.SQRT1_2, 10)
  })
})

describe('convexPolygonsOverlap', () => {
  const square = squareProbe(0, 0, 5).polygon

  it('overlaps itself and neighbours', () => {
    expect(convexPolygonsOverlap(square, square)).toBe(true)
    expect(convexPolygonsOverlap(square, squareProbe(9, 9, 5).polygon)).toBe(true)
  })

  it('treats touching edges as overlapping', () => {
    expect(convexPolygonsOverlap(square, squareProbe(10, 0, 5).polygon)).toBe(true)
  })

  it('detects containment in both directions', () => {
    expect(convexPolygonsOverlap(square, squareProbe(0, 0, 1).polygon)).toBe(true)
    expect(convexPolygonsOverlap(squareProbe(0, 0, 1).polygon, square)).toBe(true)
  })

  it('rejects separated boxes', () => {
    expect(convexPolygonsOverlap(square, squareProbe(10.1, 0, 5).polygon)).toBe(false)
  })

  it('detects a cross with no vertex inside either shape', () => {
    const horizontal = [
      { x: -10, y: -1 },
      { x: 10, y: -1 },
      { x: 10, y: 1 },
      { x: -10, y: 1 },
    ]
    const vertical = [
      { x: -1, y: -10 },
      { x: 1, y: -10 },
      { x: 1, y: 10 },
      { x: -1, y: 10 },
    ]
    expect(convexPolygonsOverlap(horizontal, vertical)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// hitTestActionWithFootprint — what the object eraser uses
// ---------------------------------------------------------------------------
describe('hitTestActionWithFootprint', () => {
  function stroke(overrides: Partial<DrawAction> = {}): DrawAction {
    return makeAction({
      tool: 'pen',
      lineWidth: 6,
      pointerType: 'mouse',
      points: [
        { x: 50, y: 0 },
        { x: 50, y: 100 },
      ],
      bbox: { x1: 40, y1: -10, x2: 60, y2: 110 },
      ...overrides,
    })
  }

  describe('general', () => {
    it('returns false for an action without points', () => {
      expect(hitTestActionWithFootprint(makeAction({ points: [] }), squareProbe(0, 0, 5))).toBe(false)
    })

    it('rejects early when the probe is outside the padded bbox', () => {
      expect(hitTestActionWithFootprint(stroke(), squareProbe(200, 200, 5))).toBe(false)
    })

    it('touches as soon as the probe reaches the paint, not before', () => {
      // Ink reaches 3px beside the centreline; a 5px half-square touches at 8px.
      expect(hitTestActionWithFootprint(stroke(), squareProbe(58 - 0.01, 50, 5))).toBe(true)
      expect(hitTestActionWithFootprint(stroke(), squareProbe(58 + 0.01, 50, 5))).toBe(false)
    })

    it('counts the painted expansion of the probe', () => {
      expect(hitTestActionWithFootprint(stroke(), squareProbe(60 - 0.01, 50, 5, 2))).toBe(true)
      expect(hitTestActionWithFootprint(stroke(), squareProbe(60 + 0.01, 50, 5, 2))).toBe(false)
    })

    it('accounts for the wider pressure ribbon', () => {
      const action = stroke({
        pointerType: 'pen',
        points: [
          { x: 50, y: 0, pressure: 1 },
          { x: 50, y: 100, pressure: 1 },
        ],
      })
      // Full pressure: 6 / 2 × 1.45 = 4.35px. Only the lifted tip is 笔锋-tapered,
      // so the widest painted cross-section is the full-width body.
      const widest = Math.max(...actionInkNodes(action)!.map((n) => n.r))
      expect(widest).toBeCloseTo(4.35, 10)
      expect(hitTestActionWithFootprint(action, squareProbe(50 + widest + 5 - 0.01, 50, 5))).toBe(true)
      expect(hitTestActionWithFootprint(action, squareProbe(50 + widest + 5 + 0.01, 50, 5))).toBe(false)
    })

    it('erases where the tapered tip is, not where the old round cap was', () => {
      const action = stroke({
        pointerType: 'pen',
        points: [
          { x: 50, y: 0, pressure: 1 },
          { x: 50, y: 100, pressure: 1 },
        ],
      })
      const tip = actionInkNodes(action)!.reduce((lowest, node) => (node.y > lowest.y ? node : lowest))
      // 4.35 × endTipScale — the paint ends in a thin thread, not a disc.
      expect(tip.r).toBeCloseTo(4.35 * PEN_TAPER.endTipScale, 5)
      expect(hitTestActionWithFootprint(action, squareProbe(50, 100, 5))).toBe(true)
      // The old round cap reached 4.35px at the tip; the tapered ribbon is gone by then.
      expect(hitTestActionWithFootprint(action, squareProbe(50 + 4.35 + 5 - 0.01, 100, 5))).toBe(false)
    })

    it('reaches single-point dots', () => {
      const dot = makeAction({
        tool: 'pen',
        lineWidth: 6,
        points: [{ x: 50, y: 50 }],
        bbox: { x1: 40, y1: 40, x2: 60, y2: 60 },
      })
      expect(hitTestActionWithFootprint(dot, squareProbe(58 - 0.01, 50, 5))).toBe(true)
      expect(hitTestActionWithFootprint(dot, squareProbe(58 + 0.01, 50, 5))).toBe(false)
    })

    it('reaches a bent line through its curve, not its control polygon', () => {
      const bent = makeAction({
        tool: 'line',
        lineWidth: 2,
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 80 },
          { x: 100, y: 0 },
        ],
        bbox: { x1: -20, y1: -20, x2: 120, y2: 100 },
      })
      // Curve apex is at (50, 40); ink reaches 1px beside it, square half is 5px.
      expect(hitTestActionWithFootprint(bent, squareProbe(50, 46 - 0.01, 5))).toBe(true)
      expect(hitTestActionWithFootprint(bent, squareProbe(50, 46 + 0.01, 5))).toBe(false)
    })
  })

  describe('curved ink', () => {
    const cx = 100
    const cy = 100
    const radius = 14
    const lineWidth = 3.25

    /**
     * A fast, tight arc — the loop of a hand-drawn "6": 3.9px between samples, i.e.
     * 16° per sample. The renderer low-passes the samples, so the painted ribbon sits
     * ~2px inside the stored polyline.
     */
    function tightLoop(): DrawAction {
      const steps = 18
      const points: Point[] = []
      for (let i = 0; i <= steps; i++) {
        const angle = (i / steps) * Math.PI * 1.6
        points.push({ x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) })
      }
      return makeAction({
        tool: 'pen',
        lineWidth,
        pointerType: 'mouse',
        points,
        bbox: { x1: cx - 60, y1: cy - 60, x2: cx + 60, y2: cy + 60 },
      })
    }

    /** Smallest footprint radius, centred on the arc centre, that touches the ink. */
    function eraserBoundary(action: DrawAction): number {
      let lo = 0
      let hi = 60
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2
        if (hitTestActionWithFootprint(action, squareProbe(cx, cy, 0.01, mid))) hi = mid
        else lo = mid
      }
      return hi
    }

    it('paints inside the stored polyline, so the raw samples would be wrong', () => {
      const ink = actionInkNodes(tightLoop())!
      // Closest approach of the *paint* to the arc centre.
      const inkRadius = Math.min(...ink.map((n) => Math.hypot(n.x - cx, n.y - cy) - n.r))
      const rawBoundary = radius - lineWidth / 2
      expect(rawBoundary - inkRadius).toBeGreaterThan(1.5)
    })

    it('erases when the footprint reaches the painted ribbon, not the samples', () => {
      const action = tightLoop()
      const ink = actionInkNodes(action)!
      const inkRadius = Math.min(...ink.map((n) => Math.hypot(n.x - cx, n.y - cy) - n.r))
      const rawBoundary = radius - lineWidth / 2
      const boundary = eraserBoundary(action)

      // The eraser starts where the ink is, i.e. ~2px inside where the raw samples are.
      expect(boundary).toBeCloseTo(inkRadius, 1)
      expect(boundary).toBeLessThan(rawBoundary - 1.5)
    })

    it('follows the curve of a bent dashed pen, not its control polygon', () => {
      // Control (50, 220) is 60px below the curve apex (50, 160); a dashed stroke is
      // stroked along the quadratic (`drawCurvedLine`), so only the curve is paint.
      const bent = makeAction({
        tool: 'pen',
        lineWidth: 3.25,
        pointerType: 'mouse',
        dashStyle: 'dashed',
        lockedLine: true,
        points: [
          { x: 0, y: 100 },
          { x: 50, y: 220 },
          { x: 100, y: 100 },
        ],
        bbox: { x1: -40, y1: 60, x2: 140, y2: 280 },
      })
      expect(hitTestActionWithFootprint(bent, squareProbe(50, 160, 0.01))).toBe(true)
      expect(hitTestActionWithFootprint(bent, squareProbe(50, 220, 0.01))).toBe(false)
    })
  })

  describe('ink node cache', () => {
    it('rebuilds the ribbon after a width edit', () => {
      const action = makeAction({
        tool: 'pen',
        lineWidth: 3.25,
        pointerType: 'mouse',
        points: [
          { x: 0, y: 0 },
          { x: 0, y: 100 },
        ],
        bbox: { x1: -40, y1: -40, x2: 40, y2: 140 },
      })
      // Prime the cache with the 3.25px ribbon (r = 1.625).
      expect(hitTestActionWithFootprint(action, squareProbe(5, 20, 0.01))).toBe(false)
      action.lineWidth = 20
      // The repainted ribbon is ~9px wide here (the 锋 ramp only eats the last 70px); a
      // stale radius would still report 1.625 and leave the ink under the glyph unerased.
      expect(hitTestActionWithFootprint(action, squareProbe(5, 20, 0.01))).toBe(true)
    })

    it('rebuilds bent ink after the bend handle moves', () => {
      const action = makeAction({
        tool: 'pen',
        lineWidth: 3.25,
        pointerType: 'mouse',
        lockedLine: true,
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 20 },
          { x: 100, y: 0 },
        ],
        bbox: { x1: -40, y1: -40, x2: 140, y2: 260 },
      })
      // Apex B(0.5) = (p0 + 2c + p1) / 4 = (50, 10).
      expect(hitTestActionWithFootprint(action, squareProbe(50, 10, 0.01))).toBe(true)
      // The bend handle mutates the control point in place; the painted apex moves to (50, 110).
      action.points[1].y = 220
      expect(hitTestActionWithFootprint(action, squareProbe(50, 10, 0.01))).toBe(false)
      expect(hitTestActionWithFootprint(action, squareProbe(50, 110, 0.01))).toBe(true)
    })
  })

  describe('shapes', () => {
    it('tests the rect outline, not its interior', () => {
      const rect = makeAction({
        tool: 'rect',
        lineWidth: 4,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
        bbox: { x1: -20, y1: -20, x2: 120, y2: 120 },
      })
      expect(hitTestActionWithFootprint(rect, squareProbe(106 - 0.01, 50, 4))).toBe(true)
      expect(hitTestActionWithFootprint(rect, squareProbe(106 + 0.01, 50, 4))).toBe(false)
      expect(hitTestActionWithFootprint(rect, squareProbe(50, 50, 4))).toBe(false)
    })

    it('follows a rotated rect edge', () => {
      const rect = makeAction({
        tool: 'rect',
        lineWidth: 4,
        rotation: Math.PI / 4,
        points: [
          { x: 50, y: 50 },
          { x: 150, y: 150 },
        ],
        bbox: { x1: -50, y1: -50, x2: 250, y2: 250 },
      })
      updateShapeHitCache(rect)
      // Top edge midpoint (100, 50) rotates around (100, 100) by +45°; ink reaches 2px
      // beside the edge, so a 4px half-square touches at 6px.
      const mid = rotatePointAround({ x: 100, y: 50 }, 100, 100, Math.PI / 4)
      const normal = { x: Math.SQRT1_2, y: -Math.SQRT1_2 }
      const at = (distance: number) => ({ x: mid.x + normal.x * distance, y: mid.y + normal.y * distance })
      // Rotated into the shape's frame the square becomes a diamond, so it reaches
      // 4√2 along the edge normal; ink reaches 2 → touch at 4√2 + 2.
      const boundary = 4 * Math.SQRT2 + 2
      expect(hitTestActionWithFootprint(rect, squareProbe(at(boundary - 0.01).x, at(boundary - 0.01).y, 4))).toBe(true)
      expect(hitTestActionWithFootprint(rect, squareProbe(at(boundary + 0.01).x, at(boundary + 0.01).y, 4))).toBe(false)
      expect(hitTestActionWithFootprint(rect, squareProbe(100, 100, 4))).toBe(false)
    })

    it('tests the ellipse outline with a dense ring', () => {
      const ellipse = makeAction({
        tool: 'ellipse',
        lineWidth: 2,
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 100 },
        ],
        bbox: { x1: -20, y1: -20, x2: 220, y2: 120 },
      })
      // Rightmost point is (200, 50); ink reaches 1px beside it, square half is 4px.
      expect(hitTestActionWithFootprint(ellipse, squareProbe(205 - 0.01, 50, 4))).toBe(true)
      expect(hitTestActionWithFootprint(ellipse, squareProbe(205 + 0.01, 50, 4))).toBe(false)
      expect(hitTestActionWithFootprint(ellipse, squareProbe(100, 50, 4))).toBe(false)
    })

    it('counts both the stroke and eraser expansion at the rotated tip of an ellipse', () => {
      const ellipse = makeAction({
        tool: 'ellipse',
        lineWidth: 6,
        rotation: Math.PI / 2,
        points: [
          { x: -500, y: -60 },
          { x: 500, y: 60 },
        ],
      })
      // The long axis now ends at y=500. Add half the stroke, probe half-size and expansion.
      expect(hitTestActionWithFootprint(ellipse, squareProbe(0, 509, 4, 2))).toBe(true)
      expect(hitTestActionWithFootprint(ellipse, squareProbe(0, 509.01, 4, 2))).toBe(false)
    })

    it('erases a filled rect from its interior, but not from outside', () => {
      const rect = makeAction({
        tool: 'rect',
        lineWidth: 4,
        fill: 1,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
        bbox: { x1: -20, y1: -20, x2: 120, y2: 120 },
      })
      expect(hitTestActionWithFootprint(rect, squareProbe(50, 50, 4))).toBe(true)
      expect(hitTestActionWithFootprint(rect, squareProbe(106 + 0.01, 50, 4))).toBe(false)
    })

    it('erases a filled rotated rect inside its rotated frame only', () => {
      const rect = makeAction({
        tool: 'rect',
        lineWidth: 2,
        fill: 1,
        rotation: Math.PI / 4,
        points: [
          { x: 50, y: 50 },
          { x: 150, y: 150 },
        ],
        bbox: { x1: -50, y1: -50, x2: 250, y2: 250 },
      })
      updateShapeHitCache(rect)
      expect(hitTestActionWithFootprint(rect, squareProbe(100, 100, 2))).toBe(true)
      // (55, 55) is inside the upright square but outside the 45° rotated one.
      expect(hitTestActionWithFootprint(rect, squareProbe(55, 55, 2))).toBe(false)
    })

    it('erases a filled ellipse from its interior, including a probe covering the centre', () => {
      const ellipse = makeAction({
        tool: 'ellipse',
        lineWidth: 2,
        fill: 1,
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 100 },
        ],
        bbox: { x1: -20, y1: -20, x2: 220, y2: 120 },
      })
      expect(hitTestActionWithFootprint(ellipse, squareProbe(150, 50, 4))).toBe(true)
      expect(hitTestActionWithFootprint(ellipse, squareProbe(100, 50, 4))).toBe(true)
      // Bbox corner region lies outside the ellipse.
      expect(hitTestActionWithFootprint(ellipse, squareProbe(10, 8, 2))).toBe(false)
    })

    it('treats any fill level as erasable interior, and ignores it when asked for the outline only', () => {
      for (const fill of [0.25, 0.5, 0.75, 1]) {
        const rect = makeAction({
          tool: 'rect',
          lineWidth: 4,
          fill,
          points: [
            { x: 0, y: 0 },
            { x: 100, y: 100 },
          ],
          bbox: { x1: -20, y1: -20, x2: 120, y2: 120 },
        })
        expect(hitTestActionWithFootprint(rect, squareProbe(50, 50, 4))).toBe(true)
        expect(hitTestActionWithFootprint(rect, squareProbe(50, 50, 4), false)).toBe(false)
        expect(hitTestActionWithFootprint(rect, squareProbe(100, 50, 4), false)).toBe(true)
      }
    })

    it('classifies outline, interior-only and missed footprints', () => {
      const ellipse = makeAction({
        tool: 'ellipse',
        lineWidth: 2,
        fill: 0.5,
        points: [
          { x: 0, y: 0 },
          { x: 200, y: 100 },
        ],
        bbox: { x1: -20, y1: -20, x2: 220, y2: 120 },
      })
      expect(classifyFootprintHit(ellipse, squareProbe(200, 50, 4))).toBe('ink')
      expect(classifyFootprintHit(ellipse, squareProbe(100, 50, 4))).toBe('interior')
      expect(classifyFootprintHit(ellipse, squareProbe(10, 8, 2))).toBe('none')

      const outline = makeAction({ ...ellipse, fill: undefined })
      expect(classifyFootprintHit(outline, squareProbe(100, 50, 4))).toBe('none')
    })

    it('treats a borderless block as all interior, including its edge', () => {
      const block = makeAction({
        tool: 'rect',
        lineWidth: 4,
        fill: 0.25,
        borderless: true,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
        bbox: { x1: -20, y1: -20, x2: 120, y2: 120 },
      })
      expect(classifyFootprintHit(block, squareProbe(100, 50, 4))).toBe('interior')
      expect(classifyFootprintHit(block, squareProbe(50, 50, 4))).toBe('interior')
      expect(classifyFootprintHit(block, squareProbe(200, 50, 4))).toBe('none')
      // Outline-only point hits (hover drag) find nothing to grab on a borderless block.
      expect(hitTestAction(block, { x: 100, y: 50 })).toBe(true)
      expect(hitTestAction(block, { x: 100, y: 50 }, 0, false)).toBe(false)
    })

    it('ignores the fill flag on tools that cannot be filled', () => {
      const line = makeAction({
        tool: 'line',
        lineWidth: 2,
        fill: 1,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
        bbox: { x1: -10, y1: -10, x2: 110, y2: 110 },
      })
      expect(hitTestActionWithFootprint(line, squareProbe(80, 20, 4))).toBe(false)
    })
  })

  describe('text and stamps', () => {
    it('touches the glyphs, not the padded selection frame', () => {
      const action = makeAction({
        tool: 'text',
        points: [{ x: 100, y: 100 }],
        text: 'hi',
        fontSize: 24,
        textWidth: 60,
      })
      // Glyphs span x = 102…162 and y = 84.5…115.5 (24px font, one 31px line).
      expect(hitTestActionWithFootprint(action, squareProbe(167 - 0.01, 100, 5))).toBe(true)
      expect(hitTestActionWithFootprint(action, squareProbe(167 + 0.01, 100, 5))).toBe(false)
      // The selection frame reaches 20px further right.
      expect(hitTestActionWithFootprint(action, squareProbe(167.5, 100, 0.01))).toBe(false)
      // Corners are round, not square: a diagonal miss is not a touch.
      expect(hitTestActionWithFootprint(action, squareProbe(166, 120.5, 0.01))).toBe(false)
    })

    it('touches the stamp disc', () => {
      const action = makeAction({
        tool: 'stamp',
        points: [{ x: 100, y: 100 }],
        text: '1',
        fontSize: 24,
        bbox: { x1: 80, y1: 80, x2: 120, y2: 120 },
      })
      // stampRadius(24, '1') = 24 × 0.82 = 19.68, so a 5px half-square touches at 24.68.
      expect(hitTestActionWithFootprint(action, squareProbe(124.66, 100, 5))).toBe(true)
      expect(hitTestActionWithFootprint(action, squareProbe(124.7, 100, 5))).toBe(false)
    })

    it('uses only eraser expansion beyond the rim of a rotated, stretched stamp', () => {
      const stamp = makeAction({
        tool: 'stamp',
        points: [{ x: 0, y: 0 }],
        text: '1',
        fontSize: 50,
        stretchX: 2,
        rotation: Math.PI / 2,
      })
      // The stretched radius is 82. All probe vertices are outside the stamp.
      expect(hitTestActionWithFootprint(stamp, squareProbe(0, 87, 3, 2))).toBe(true)
      expect(hitTestActionWithFootprint(stamp, squareProbe(0, 87.01, 3, 2))).toBe(false)
    })

    it('erases a stamp from inside its filled disc', () => {
      const action = makeAction({
        tool: 'stamp',
        points: [{ x: 100, y: 100 }],
        text: '1',
        fontSize: 24,
        bbox: { x1: 80, y1: 80, x2: 120, y2: 120 },
      })
      // Parked in the middle: no rim contact, but the disc is painted there.
      expect(hitTestActionWithFootprint(action, squareProbe(100, 100, 5))).toBe(true)
      // A footprint large enough to swallow the disc still erases it.
      expect(hitTestActionWithFootprint(action, squareProbe(100, 100, 40))).toBe(true)
    })

    it('follows a rotated text glyph box', () => {
      const action = makeAction({
        tool: 'text',
        points: [{ x: 100, y: 100 }],
        text: 'hi',
        fontSize: 24,
        textWidth: 60,
        rotation: Math.PI / 2,
        // Padded local box 90…180 × 74.5…125.5 rotated a quarter turn about (132, 100).
        bbox: { x1: 106.5, y1: 58, x2: 157.5, y2: 148 },
      })
      // Ink box 102…162 × 84.5…115.5, centre (132, 100); a quarter turn makes it tall.
      expect(hitTestAction(action, { x: 132, y: 120 })).toBe(true)
      expect(hitTestAction(action, { x: 160, y: 100 })).toBe(false)
    })
  })

  describe('real eraser glyph', () => {
    it('erases exactly when the visible glyph edge reaches a vertical stroke', () => {
      // 26px cursor: the glyph's leftmost arc sits (12 − 2) / 24 × 26 = 10.833px from
      // the pointer, its visible edge — the 2-unit stroke (1.083px) plus the fixed
      // AA/shadow tolerance (1.2px) — 2.283px further.
      const glyphEdge = ((12 - 2) / 24) * 26
      const visible = (ERASER_GLYPH_HALF_STROKE / 24) * 26 + ERASER_FOOTPRINT_TOLERANCE_PX
      const inkHalf = 1.625
      const boundary = 50 + glyphEdge + visible + inkHalf
      expect(
        hitTestActionWithFootprint(stroke({ lineWidth: 3.25 }), buildEraserFootprint(boundary - 0.01, 50, 26)),
      ).toBe(true)
      expect(
        hitTestActionWithFootprint(stroke({ lineWidth: 3.25 }), buildEraserFootprint(boundary + 0.01, 50, 26)),
      ).toBe(false)
    })

    it('clips the bottom-right chamfer, so ink outside the icon is not erased', () => {
      // ViewBox (20, 21) sits in the empty wedge beyond the chamfer. The old chord
      // polygon (which dropped `L12.834 21`) included it and erased ink several pixels
      // outside the icon; the real outline must not.
      const dot = makeAction({
        tool: 'pen',
        lineWidth: 3.25,
        points: [{ x: 50 + ((20 - 12) / 24) * 26, y: 50 + ((21 - 12) / 24) * 26 }],
        bbox: { x1: 40, y1: 40, x2: 80, y2: 80 },
      })
      expect(hitTestActionWithFootprint(dot, buildEraserFootprint(50, 50, 26))).toBe(false)
    })
  })
})

describe('resolveObjectEraserSample', () => {
  const box = (fill: number) => makeAction({ tool: 'rect', fill })
  const ink = () => makeAction({ tool: 'pen' })
  const hit = (action: DrawAction, kind: FootprintHitKind) => ({ action, kind })
  const never = () => false

  it('removes a filled shape touched only on its interior', () => {
    const highlight = box(0.25)
    expect(resolveObjectEraserSample([hit(highlight, 'interior')], never)).toEqual({
      remove: [highlight],
      protect: [],
    })
  })

  it('erases ink on top of a fill and protects the fill instead', () => {
    for (const fill of [0.25, 1]) {
      const shape = box(fill)
      const text = ink()
      const result = resolveObjectEraserSample([hit(text, 'ink'), hit(shape, 'interior')], never)
      expect(result.remove).toEqual([text])
      expect(result.protect).toEqual([shape])
    }
  })

  it('protects a translucent fill over visible ink, but not a solid block over hidden ink', () => {
    const below = ink()
    const translucent = box(0.5)
    expect(resolveObjectEraserSample([hit(translucent, 'interior'), hit(below, 'ink')], never)).toEqual({
      remove: [below],
      protect: [translucent],
    })

    const solid = box(1)
    expect(resolveObjectEraserSample([hit(solid, 'interior'), hit(below, 'ink')], never)).toEqual({
      remove: [solid, below],
      protect: [],
    })
  })

  it('keeps a protected shape while sweeping its empty interior, but its outline still removes it', () => {
    const highlight = box(0.25)
    const isProtected = (action: DrawAction) => action === highlight
    expect(resolveObjectEraserSample([hit(highlight, 'interior')], isProtected)).toEqual({ remove: [], protect: [] })
    expect(resolveObjectEraserSample([hit(highlight, 'ink')], isProtected).remove).toEqual([highlight])
  })

  it('leaves ink hidden under a solid block that stays', () => {
    const text = ink()
    const block = box(1)
    const hidden = ink()
    expect(resolveObjectEraserSample([hit(text, 'ink'), hit(block, 'interior'), hit(hidden, 'ink')], never)).toEqual({
      remove: [text],
      protect: [block],
    })
    // Later in the same sweep the block is already protected: nothing under it goes.
    const isProtected = (action: DrawAction) => action === block
    expect(resolveObjectEraserSample([hit(block, 'interior'), hit(hidden, 'ink')], isProtected)).toEqual({
      remove: [],
      protect: [],
    })
  })

  it('does not let another fill count as ink', () => {
    const top = box(0.25)
    const bottom = box(0.25)
    expect(resolveObjectEraserSample([hit(top, 'interior'), hit(bottom, 'interior')], never).remove).toEqual([
      top,
      bottom,
    ])
  })
})

// ---------------------------------------------------------------------------
// Lasso selection
// ---------------------------------------------------------------------------
describe('pointInPolygon', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 },
    { x: 0, y: 10 },
  ]

  it('accepts points inside either winding', () => {
    expect(pointInPolygon({ x: 5, y: 5 }, square)).toBe(true)
    expect(pointInPolygon({ x: 5, y: 5 }, [...square].reverse())).toBe(true)
  })

  it('rejects points outside and needs at least three vertices', () => {
    expect(pointInPolygon({ x: 15, y: 5 }, square)).toBe(false)
    expect(pointInPolygon({ x: 5, y: 5 }, square.slice(0, 2))).toBe(false)
  })

  it('handles a concave outline', () => {
    const concave = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 3 },
      { x: 3, y: 3 },
      { x: 3, y: 10 },
      { x: 0, y: 10 },
    ]
    expect(pointInPolygon({ x: 1, y: 1 }, concave)).toBe(true)
    expect(pointInPolygon({ x: 8, y: 8 }, concave)).toBe(false)
  })
  it('keeps the double-wrapped interior inside when a lasso overshoots its start', () => {
    // 1.25 clockwise turns around (50, 50) — top-right quadrant is wrapped twice.
    const overshot: { x: number; y: number }[] = []
    for (let i = 0; i <= 40; i++) {
      const a = (i / 32) * Math.PI * 2
      overshot.push({ x: 50 + 40 * Math.cos(a), y: 50 + 40 * Math.sin(a) })
    }
    expect(pointInPolygon({ x: 50, y: 50 }, overshot)).toBe(true)
    expect(pointInPolygon({ x: 70, y: 70 }, overshot)).toBe(true)
    expect(pointInPolygon({ x: 100, y: 50 }, overshot)).toBe(false)
  })
})

describe('prepareLassoPolygon', () => {
  it('rejects degenerate trails with fewer than three vertices or zero area', () => {
    expect(prepareLassoPolygon([])).toBeNull()
    expect(
      prepareLassoPolygon([
        { x: 0, y: 0 },
        { x: 10, y: 10 },
      ]),
    ).toBeNull()
    expect(
      prepareLassoPolygon([
        { x: 0, y: 10 },
        { x: 50, y: 10 },
        { x: 100, y: 10 },
      ]),
    ).toBeNull()
  })

  it('simplifies dense freehand trails while keeping their bounding box intact', () => {
    const dense: { x: number; y: number }[] = []
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2
      dense.push({ x: 200 + 80 * Math.cos(a), y: 200 + 80 * Math.sin(a) })
    }
    const prepared = prepareLassoPolygon(dense)!
    expect(prepared).not.toBeNull()
    expect(prepared.points.length).toBeLessThan(dense.length)
    expect(prepared.points.length).toBeGreaterThanOrEqual(8)
  })
})

describe('actionSelectedByLasso', () => {
  const square = [
    { x: 0, y: 0 },
    { x: 20, y: 0 },
    { x: 20, y: 20 },
    { x: 0, y: 20 },
  ]

  function circlePoints(cx: number, cy: number, r: number, count = 48) {
    const pts: { x: number; y: number }[] = []
    for (let i = 0; i <= count; i++) {
      const a = (i / count) * Math.PI * 2
      pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
    }
    return pts
  }

  it('selects only the inner circle when an open U-lasso wraps around it across two long crossing lines', () => {
    const verticalCross = makeAction({
      points: Array.from({ length: 41 }, (_, i) => ({ x: 200, y: i * 10 })),
    })
    const horizontalCross = makeAction({
      points: Array.from({ length: 41 }, (_, i) => ({ x: i * 10, y: 200 })),
    })
    const innerCircle = makeAction({
      points: circlePoints(200, 200, 45),
    })

    // Open U-shaped lasso around the inner circle, leaving a small gap at the top.
    const uLasso: { x: number; y: number }[] = []
    for (let i = 0; i <= 36; i++) {
      const a = -Math.PI * 0.3 + (i / 36) * (Math.PI * 1.6)
      uLasso.push({ x: 200 + 75 * Math.cos(a), y: 200 + 75 * Math.sin(a) })
    }

    const prepared = prepareLassoPolygon(uLasso)!
    expect(actionSelectedByLasso(innerCircle, prepared)).toBe(true)
    expect(actionSelectedByLasso(verticalCross, prepared)).toBe(false)
    expect(actionSelectedByLasso(horizontalCross, prepared)).toBe(false)
  })

  it('selects a stroke enclosed by the lasso and rejects a long crossing stroke', () => {
    const enclosed = makeAction({
      points: [
        { x: 6, y: 6 },
        { x: 14, y: 14 },
      ],
    })
    const crossing = makeAction({
      points: [
        { x: -20, y: 10 },
        { x: 40, y: 10 },
      ],
    })
    expect(actionSelectedByLasso(enclosed, square)).toBe(true)
    expect(actionSelectedByLasso(crossing, square)).toBe(false)
  })

  it('measures 2-point lines by real arc length even when endpoints sit outside', () => {
    // 100px line with 90px inside [0, 90]×[0, 90] and both endpoints slightly outside.
    const bigBox = [
      { x: 5, y: 0 },
      { x: 95, y: 0 },
      { x: 95, y: 40 },
      { x: 5, y: 40 },
    ]
    const mostlyInside = makeAction({
      tool: 'line',
      points: [
        { x: 0, y: 20 },
        { x: 100, y: 20 },
      ],
    })
    const onlyHalfInside = makeAction({
      tool: 'arrow',
      points: [
        { x: 0, y: 20 },
        { x: 180, y: 20 },
      ],
    })
    expect(actionSelectedByLasso(mostlyInside, bigBox)).toBe(true)
    expect(actionSelectedByLasso(onlyHalfInside, bigBox)).toBe(false)
  })

  it('handles single-point pen dots and curved quadratic lines', () => {
    const dotIn = makeAction({ points: [{ x: 10, y: 10 }] })
    const dotOut = makeAction({ points: [{ x: 30, y: 10 }] })
    expect(actionSelectedByLasso(dotIn, square)).toBe(true)
    expect(actionSelectedByLasso(dotOut, square)).toBe(false)

    // Bent line whose curve bows outside the lasso even though both endpoints are inside.
    const bowedOut = makeAction({
      tool: 'line',
      points: [
        { x: 2, y: 10 },
        { x: 10, y: -120 },
        { x: 18, y: 10 },
      ],
    })
    expect(actionSelectedByLasso(bowedOut, square)).toBe(false)

    const bowedIn = makeAction({
      tool: 'arrow',
      points: [
        { x: 2, y: 10 },
        { x: 10, y: 18 },
        { x: 18, y: 10 },
      ],
    })
    expect(actionSelectedByLasso(bowedIn, square)).toBe(true)
  })

  it('ignores a stroke completely outside the lasso', () => {
    const action = makeAction({
      points: [
        { x: 100, y: 100 },
        { x: 120, y: 120 },
      ],
    })
    expect(actionSelectedByLasso(action, square)).toBe(false)
  })

  it('uses the supplied text bounds fallback and requires majority area for wide text', () => {
    const smallText = makeAction({ tool: 'text', text: 'ok', fontSize: 20, points: [{ x: 5, y: 10 }] })
    const textBounds = { x1: 2, y1: 2, x2: 18, y2: 18 }
    expect(actionSelectedByLasso(smallText, square, textBounds)).toBe(true)

    const wideText = makeAction({
      tool: 'text',
      text: 'very wide annotation text',
      fontSize: 20,
      textWidth: 260,
      points: [{ x: 5, y: 10 }],
    })
    expect(actionSelectedByLasso(wideText, square)).toBe(false)
  })

  it('does not select a hollow shape when only its empty middle or one edge is inside', () => {
    const rect = makeAction({
      tool: 'rect',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
      rectHit: { x0: 0, y0: 0, x1: 100, y1: 100 },
    })
    const inner = [
      { x: 20, y: 20 },
      { x: 80, y: 20 },
      { x: 80, y: 80 },
      { x: 20, y: 80 },
    ]
    const overOneEdge = [
      { x: -10, y: 30 },
      { x: 15, y: 30 },
      { x: 15, y: 70 },
      { x: -10, y: 70 },
    ]
    const aroundRect = [
      { x: -10, y: -10 },
      { x: 110, y: -10 },
      { x: 110, y: 110 },
      { x: -10, y: 110 },
    ]
    expect(actionSelectedByLasso(rect, inner, { x1: -20, y1: -20, x2: 120, y2: 120 })).toBe(false)
    expect(actionSelectedByLasso(rect, overOneEdge)).toBe(false)
    expect(actionSelectedByLasso(rect, aroundRect)).toBe(true)
  })

  it('selects filled shapes and stamps by area ratio, leaving large background blocks untouched', () => {
    const bgBlock = makeAction({
      tool: 'rect',
      fill: 0.5,
      points: [
        { x: 0, y: 0 },
        { x: 200, y: 200 },
      ],
      rectHit: { x0: 0, y0: 0, x1: 200, y1: 200 },
    })
    const smallInnerLasso = [
      { x: 70, y: 70 },
      { x: 130, y: 70 },
      { x: 130, y: 130 },
      { x: 70, y: 130 },
    ]
    // ~9% of the background block is inside → not selected.
    expect(actionSelectedByLasso(bgBlock, smallInnerLasso)).toBe(false)

    // Circular lasso closely framing a filled square clips corners (~78% area ≥ 60%) → selected.
    const circleAroundSquare = circlePoints(100, 100, 102)
    expect(actionSelectedByLasso(bgBlock, circleAroundSquare)).toBe(true)

    const filledEllipse = makeAction({
      tool: 'ellipse',
      fill: 0.75,
      points: [
        { x: 60, y: 60 },
        { x: 140, y: 140 },
      ],
      ellipseHit: { cx: 100, cy: 100, rx: 40, ry: 40 },
    })
    const stamp = makeAction({
      tool: 'stamp',
      text: '1',
      fontSize: 24,
      points: [{ x: 100, y: 100 }],
    })
    const aroundCenter = [
      { x: 55, y: 55 },
      { x: 145, y: 55 },
      { x: 145, y: 145 },
      { x: 55, y: 145 },
    ]
    expect(actionSelectedByLasso(filledEllipse, aroundCenter)).toBe(true)
    expect(actionSelectedByLasso(stamp, aroundCenter)).toBe(true)
    expect(actionSelectedByLasso(stamp, square)).toBe(false)
  })

  it('respects shape rotation for hollow and filled shapes', () => {
    // 100×20 rect centered at (100, 100), rotated 90° so it spans x∈[90,110], y∈[50,150].
    const rotated = makeAction({
      tool: 'rect',
      points: [
        { x: 50, y: 90 },
        { x: 150, y: 110 },
      ],
      rectHit: { x0: 50, y0: 90, x1: 150, y1: 110 },
      rotation: Math.PI / 2,
    })
    const horizontalBox = [
      { x: 40, y: 80 },
      { x: 160, y: 80 },
      { x: 160, y: 120 },
      { x: 40, y: 120 },
    ]
    const verticalBox = [
      { x: 80, y: 40 },
      { x: 120, y: 40 },
      { x: 120, y: 160 },
      { x: 80, y: 160 },
    ]
    expect(actionSelectedByLasso(rotated, horizontalBox)).toBe(false)
    expect(actionSelectedByLasso(rotated, verticalBox)).toBe(true)
  })
})

describe('actionSelectedByRect', () => {
  function circlePoints(cx: number, cy: number, r: number, count = 48) {
    const pts: { x: number; y: number }[] = []
    for (let i = 0; i <= count; i++) {
      const a = (i / count) * Math.PI * 2
      pts.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
    }
    return pts
  }

  it('selects only the inner circle when boxing it across two long crossing lines', () => {
    const verticalCross = makeAction({
      points: Array.from({ length: 41 }, (_, i) => ({ x: 200, y: i * 10 })),
    })
    const horizontalCross = makeAction({
      points: Array.from({ length: 41 }, (_, i) => ({ x: i * 10, y: 200 })),
    })
    const innerCircle = makeAction({
      points: circlePoints(200, 200, 45),
    })

    const box = { x1: 130, y1: 130, x2: 270, y2: 270 }
    expect(actionSelectedByRect(innerCircle, box)).toBe(true)
    expect(actionSelectedByRect(verticalCross, box)).toBe(false)
    expect(actionSelectedByRect(horizontalCross, box)).toBe(false)
  })

  it('handles reversed drag coordinates and rejects zero-area rectangles', () => {
    const stroke = makeAction({
      points: [
        { x: 20, y: 20 },
        { x: 40, y: 40 },
      ],
    })
    expect(actionSelectedByRect(stroke, { x1: 50, y1: 50, x2: 10, y2: 10 })).toBe(true)
    expect(actionSelectedByRect(stroke, { x1: 20, y1: 10, x2: 20, y2: 50 })).toBe(false)
  })

  it('ignores a diagonal line whose empty bbox corner the marquee touches', () => {
    const diagonal = makeAction({
      tool: 'line',
      points: [
        { x: 0, y: 0 },
        { x: 200, y: 200 },
      ],
    })
    expect(actionSelectedByRect(diagonal, { x1: 140, y1: 0, x2: 200, y2: 60 })).toBe(false)
  })

  it('ignores a hollow container or large filled block when boxing an inner region', () => {
    const hollowRect = makeAction({
      tool: 'rect',
      points: [
        { x: 0, y: 0 },
        { x: 200, y: 200 },
      ],
      rectHit: { x0: 0, y0: 0, x1: 200, y1: 200 },
    })
    const filledBg = makeAction({
      tool: 'rect',
      fill: 0.5,
      points: [
        { x: 0, y: 0 },
        { x: 200, y: 200 },
      ],
      rectHit: { x0: 0, y0: 0, x1: 200, y1: 200 },
    })
    const innerBox = { x1: 60, y1: 60, x2: 140, y2: 140 }
    expect(actionSelectedByRect(hollowRect, innerBox)).toBe(false)
    expect(actionSelectedByRect(filledBg, innerBox)).toBe(false)

    // Boxing ≥ 60% of the filled block selects it.
    expect(actionSelectedByRect(filledBg, { x1: 0, y1: 0, x2: 200, y2: 140 })).toBe(true)
  })

  it('measures only remaining visible ink when an action has pixel-eraser attachments', () => {
    // 500px horizontal stroke with its left 350px erased, leaving x∈[350, 500] visible.
    const eraser = makeAction({
      tool: 'eraser',
      lineWidth: 30,
      points: [
        { x: 0, y: 100 },
        { x: 350, y: 100 },
      ],
      bbox: { x1: -20, y1: 80, x2: 370, y2: 120 },
    })
    const partiallyErased = makeAction({
      points: [
        { x: 0, y: 100 },
        { x: 500, y: 100 },
      ],
      attachedErasers: [eraser],
    })

    // Boxing or lassoing only the visible right fragment selects it.
    expect(actionSelectedByRect(partiallyErased, { x1: 340, y1: 80, x2: 520, y2: 120 })).toBe(true)
    expect(
      actionSelectedByLasso(partiallyErased, [
        { x: 340, y: 80 },
        { x: 520, y: 80 },
        { x: 520, y: 120 },
        { x: 340, y: 120 },
      ]),
    ).toBe(true)

    // Boxing only the erased invisible region does not select it.
    expect(actionSelectedByRect(partiallyErased, { x1: -10, y1: 80, x2: 340, y2: 120 })).toBe(false)

    // A 100% erased ghost stroke is never selected even when completely enclosed.
    const fullEraser = makeAction({
      tool: 'eraser',
      lineWidth: 30,
      points: [
        { x: -10, y: 100 },
        { x: 510, y: 100 },
      ],
      bbox: { x1: -30, y1: 80, x2: 530, y2: 120 },
    })
    const ghost = makeAction({
      points: [
        { x: 0, y: 100 },
        { x: 500, y: 100 },
      ],
      attachedErasers: [fullEraser],
    })
    expect(actionSelectedByRect(ghost, { x1: -50, y1: 50, x2: 550, y2: 150 })).toBe(false)
  })

  it('computes text and stamp bounds properly when bbox and bounds are omitted', () => {
    const wideText = makeAction({
      tool: 'text',
      text: 'wide annotation text',
      fontSize: 20,
      textWidth: 260,
      points: [{ x: 0, y: 50 }],
    })
    // Region starts at x = 30 (past the default 20px anchor pad), covering ~88% of the glyphs.
    expect(actionSelectedByRect(wideText, { x1: 30, y1: 20, x2: 280, y2: 80 })).toBe(true)

    const bigStamp = makeAction({
      tool: 'stamp',
      text: '12',
      fontSize: 72,
      points: [{ x: 100, y: 100 }],
    })
    expect(actionSelectedByRect(bigStamp, { x1: 40, y1: 40, x2: 160, y2: 160 })).toBe(true)
  })

  it('never selects non-drawable tools even when fully inside the marquee', () => {
    const eraser = makeAction({
      tool: 'eraser',
      points: [
        { x: 20, y: 20 },
        { x: 40, y: 40 },
      ],
    })
    expect(actionSelectedByRect(eraser, { x1: 0, y1: 0, x2: 100, y2: 100 })).toBe(false)
  })
})
