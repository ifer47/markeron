import type { DrawAction, Point } from './drawingTypes'
import { textOutlinePadding } from '../constants/textOutline'
import { stampBboxPad, stampRadius } from '../constants/stamp'
import { hasShapeBorder, isFilledShape, isNonSolidDashStyle, shapeFillAlpha } from '../constants/tools'
import {
  brushProfileFor,
  connectingQuadPoints,
  nodesFromSmoothedPoints,
  polylineLength,
  isInkTaperEnabled,
  SWEPT_STYLE,
  taperMetrics,
  taperNodes,
  taperStyleFor,
  usesPressureInk,
  type StylusNode,
} from '../constants/sweptStylus'
import type { EraserFootprint } from '../utils/eraserFootprint'

/** Rotate point `p` around `(cx, cy)` by `angle` radians. */
export function rotatePointAround(p: Point, cx: number, cy: number, angle: number): Point {
  if (!angle) return { x: p.x, y: p.y }
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const dx = p.x - cx
  const dy = p.y - cy
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }
}

export function rotatePointsInPlace(pts: Point[], cx: number, cy: number, angle: number): void {
  if (!angle || pts.length === 0) return
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  for (const pt of pts) {
    const dx = pt.x - cx
    const dy = pt.y - cy
    pt.x = cx + dx * cos - dy * sin
    pt.y = cy + dx * sin + dy * cos
  }
}

export function getShapeRotation(action: DrawAction): number {
  // Text and stamps rotate around their own frame centre, so they honor `rotation` too.
  if (action.tool !== 'rect' && action.tool !== 'ellipse' && action.tool !== 'text' && action.tool !== 'stamp') return 0
  const r = action.rotation
  return typeof r === 'number' && Number.isFinite(r) ? r : 0
}

/** Horizontal stretch of text / stamps (1 = natural aspect). */
export function actionStretchX(action: DrawAction): number {
  const s = action.stretchX
  return typeof s === 'number' && Number.isFinite(s) && s > 0 ? s : 1
}

/** Pen / highlighter stroke straightened by holding still (0.5s). */
export function isLockedInkAction(action: DrawAction): boolean {
  return (action.tool === 'pen' || action.tool === 'highlighter') && action.lockedLine === true
}

/**
 * A bent two-point path stores `[start, control, end]`; a straight one stores
 * `[start, end]`. Covers lines, arrows, and hold-locked ink strokes.
 */
export function isCurvedLinearAction(action: DrawAction): boolean {
  return (action.tool === 'line' || action.tool === 'arrow' || isLockedInkAction(action)) && action.points.length >= 3
}

/** Point on the quadratic Bézier `p0 → c → p1` at `t`. */
export function quadraticPoint(p0: Point, c: Point, p1: Point, t: number): Point {
  const u = 1 - t
  return {
    x: u * u * p0.x + 2 * u * t * c.x + t * t * p1.x,
    y: u * u * p0.y + 2 * u * t * c.y + t * t * p1.y,
  }
}

/**
 * Control point that makes the curve pass through `handle` at `t = 0.5`.
 * `B(0.5) = (p0 + 2c + p1) / 4`, so `c = 2 × handle − (p0 + p1) / 2`.
 */
export function quadraticControlFromHandle(p0: Point, p1: Point, handle: Point): Point {
  return {
    x: 2 * handle.x - (p0.x + p1.x) / 2,
    y: 2 * handle.y - (p0.y + p1.y) / 2,
  }
}

/** Tight axis-aligned bounds of a quadratic Bézier (endpoints + interior extrema). */
export function quadraticBounds(p0: Point, c: Point, p1: Point): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Math.min(p0.x, p1.x)
  let x1 = Math.max(p0.x, p1.x)
  let y0 = Math.min(p0.y, p1.y)
  let y1 = Math.max(p0.y, p1.y)

  const denX = p0.x - 2 * c.x + p1.x
  if (Math.abs(denX) > 1e-9) {
    const t = (p0.x - c.x) / denX
    if (t > 0 && t < 1) {
      const x = quadraticPoint(p0, c, p1, t).x
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
    }
  }

  const denY = p0.y - 2 * c.y + p1.y
  if (Math.abs(denY) > 1e-9) {
    const t = (p0.y - c.y) / denY
    if (t > 0 && t < 1) {
      const y = quadraticPoint(p0, c, p1, t).y
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
  }

  return { x0, y0, x1, y1 }
}

/** Sample a quadratic Bézier into `segments + 1` points (inclusive endpoints). */
export function sampleQuadratic(p0: Point, c: Point, p1: Point, segments: number): Point[] {
  const count = Math.max(1, Math.floor(segments))
  const out: Point[] = []
  for (let i = 0; i <= count; i++) out.push(quadraticPoint(p0, c, p1, i / count))
  return out
}

/**
 * Bend handle position for a line/arrow: the curve midpoint when bent, the chord
 * midpoint when still straight. `null` for every other tool.
 */
export function curveBendPoint(action: DrawAction): Point | null {
  const linear = action.tool === 'line' || action.tool === 'arrow' || isLockedInkAction(action)
  if (!linear) return null
  const pts = action.points
  if (pts.length < 2) return null
  const p0 = pts[0]
  const p1 = pts[pts.length - 1]
  if (pts.length >= 3) return quadraticPoint(p0, pts[1], p1, 0.5)
  return { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 }
}

export function computeBbox(action: DrawAction, pad: number): DrawAction['bbox'] {
  const pts = action.points
  if (pts.length === 0) return undefined

  const rot = getShapeRotation(action)
  if (rot !== 0 && pts.length >= 2 && (action.tool === 'rect' || action.tool === 'ellipse')) {
    const x0 = Math.min(pts[0].x, pts[1].x)
    const y0 = Math.min(pts[0].y, pts[1].y)
    const x1 = Math.max(pts[0].x, pts[1].x)
    const y1 = Math.max(pts[0].y, pts[1].y)
    const cx = (x0 + x1) / 2
    const cy = (y0 + y1) / 2
    const corners = [
      rotatePointAround({ x: x0, y: y0 }, cx, cy, rot),
      rotatePointAround({ x: x1, y: y0 }, cx, cy, rot),
      rotatePointAround({ x: x1, y: y1 }, cx, cy, rot),
      rotatePointAround({ x: x0, y: y1 }, cx, cy, rot),
    ]
    let minX = corners[0].x
    let minY = corners[0].y
    let maxX = corners[0].x
    let maxY = corners[0].y
    for (let i = 1; i < corners.length; i++) {
      const c = corners[i]
      if (c.x < minX) minX = c.x
      if (c.y < minY) minY = c.y
      if (c.x > maxX) maxX = c.x
      if (c.y > maxY) maxY = c.y
    }
    return { x1: minX - pad, y1: minY - pad, x2: maxX + pad, y2: maxY + pad }
  }

  // Bent lines/arrows/locked ink: the control point is outside the visible curve,
  // so use the exact quadratic extrema instead of the control-polygon bounds.
  if (isCurvedLinearAction(action)) {
    const b = quadraticBounds(pts[0], pts[1], pts[pts.length - 1])
    return { x1: b.x0 - pad, y1: b.y0 - pad, x2: b.x1 + pad, y2: b.y1 + pad }
  }

  return paddedPointBounds(pts, pad)
}

/** Axis-aligned bounds of a non-empty point list, in the points' own coordinate space. */
function paddedPointBounds(pts: readonly Point[], pad: number): BoxBounds {
  let x1 = pts[0].x,
    y1 = pts[0].y,
    x2 = pts[0].x,
    y2 = pts[0].y
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].x < x1) x1 = pts[i].x
    if (pts[i].y < y1) y1 = pts[i].y
    if (pts[i].x > x2) x2 = pts[i].x
    if (pts[i].y > y2) y2 = pts[i].y
  }
  return { x1: x1 - pad, y1: y1 - pad, x2: x2 + pad, y2: y2 + pad }
}

type BoxBounds = { x1: number; y1: number; x2: number; y2: number }

// Subpixel subtraction can round past an exact touch (10.3 - 10 > 0.3).
// Only widen the cheap rejection box, never the actual hit threshold.
const HIT_BOX_EPSILON = 1e-7

/** Reject only segments wholly outside one side. Keep tangencies for the exact distance test. */
function segmentMayTouchBox(a: Point, b: Point, box: BoxBounds): boolean {
  return !(
    (a.x < box.x1 && b.x < box.x1) ||
    (a.x > box.x2 && b.x > box.x2) ||
    (a.y < box.y1 && b.y < box.y1) ||
    (a.y > box.y2 && b.y > box.y2)
  )
}

/** World AABB of `box` after rotating it about (cx, cy) — picking must cover the paint. */
function rotatedBounds(box: BoxBounds, cx: number, cy: number, rot: number): BoxBounds {
  if (rot === 0) return box
  const corners = [
    rotatePointAround({ x: box.x1, y: box.y1 }, cx, cy, rot),
    rotatePointAround({ x: box.x2, y: box.y1 }, cx, cy, rot),
    rotatePointAround({ x: box.x2, y: box.y2 }, cx, cy, rot),
    rotatePointAround({ x: box.x1, y: box.y2 }, cx, cy, rot),
  ]
  let x1 = corners[0].x
  let y1 = corners[0].y
  let x2 = corners[0].x
  let y2 = corners[0].y
  for (let i = 1; i < corners.length; i++) {
    const c = corners[i]
    if (c.x < x1) x1 = c.x
    if (c.y < y1) y1 = c.y
    if (c.x > x2) x2 = c.x
    if (c.y > y2) y2 = c.y
  }
  return { x1, y1, x2, y2 }
}

/** Padded selection box in the text's local (unrotated) frame. */
function textPaddedBox(action: DrawAction): BoxBounds {
  const fs = action.fontSize ?? 24
  const lh = Math.round(fs * 1.3)
  const lineCount = Math.max(1, (action.text ?? '').split('\n').length)
  const outlinePad = textOutlinePadding(action.textOutline)
  const x = action.points[0].x
  const y = action.points[0].y
  const textWidth = action.textWidth ?? 200
  // Match drawText / TextBox: line i is centered at y + i*lh, so content spans
  // [y - lh/2, y - lh/2 + lineCount*lh]. The old y2 used +lineCount*lh + lh/2 and
  // left an extra blank line under the selection frame.
  const top = y - lh / 2
  const bottom = top + lineCount * lh

  return {
    x1: x - 10 - outlinePad,
    y1: top - 10 - outlinePad,
    x2: x + textWidth + 20 + outlinePad,
    y2: bottom + 10 + outlinePad,
  }
}

export function computeTextBbox(action: DrawAction): DrawAction['bbox'] {
  if (action.tool !== 'text' || action.points.length === 0) return undefined
  const ink = textInkBox(action)
  return rotatedBounds(textPaddedBox(action), (ink.x1 + ink.x2) / 2, (ink.y1 + ink.y2) / 2, getShapeRotation(action))
}

/** Padded selection box in the stamp's local (unrotated) frame. */
function stampPaddedBox(action: DrawAction): BoxBounds {
  const fs = action.fontSize ?? 24
  const r = stampRadius(fs, action.text ?? '')
  const pad = stampBboxPad(r)
  const rx = r * actionStretchX(action)
  const { x, y } = action.points[0]
  return { x1: x - rx - pad, y1: y - r - pad, x2: x + rx + pad, y2: y + r + pad }
}

export function computeStampBbox(action: DrawAction): DrawAction['bbox'] {
  if (action.tool !== 'stamp' || action.points.length === 0) return undefined
  const { x, y } = action.points[0]
  return rotatedBounds(stampPaddedBox(action), x, y, getShapeRotation(action))
}

export function bboxesIntersect(a: NonNullable<DrawAction['bbox']>, b: NonNullable<DrawAction['bbox']>) {
  return a.x1 <= b.x2 && a.x2 >= b.x1 && a.y1 <= b.y2 && a.y2 >= b.y1
}

/**
 * Minimum fraction of arc length (strokes / outlines) or area (filled shapes, text, stamps)
 * that must lie inside the selection region (lasso or rectangle marquee) for an action to be
 * selected. Matches WPF InkCanvas (`LassoSelectionBehavior`: 80% for ink, 60% for area
 * elements) so selecting an inner shape never drags long crossing lines or background blocks
 * along with it.
 */
export const SELECTION_INK_CONTAINMENT = 0.8
export const SELECTION_AREA_CONTAINMENT = 0.6

/** Dense freehand trails simplify above this vertex count to keep 60fps preview light. */
const LASSO_SIMPLIFY_MIN_POINTS = 48
const LASSO_SIMPLIFY_EPSILON_PX = 1.5
/** Numerical slack so exact boundary ratios (e.g. 80.00% or 60.00%) pass cleanly. */
const SELECTION_RATIO_EPSILON = 1e-6

interface SelectionRegion {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
  /** True when the region is convex and equals its own AABB (enables O(1) bbox fast path). */
  readonly axisAlignedRect: boolean
  readonly contains: (x: number, y: number) => boolean
}

type ErasedPointCheck = (x: number, y: number) => boolean

function isSelectableTool(tool: DrawAction['tool']): boolean {
  return (
    tool === 'pen' ||
    tool === 'highlighter' ||
    tool === 'line' ||
    tool === 'arrow' ||
    tool === 'rect' ||
    tool === 'ellipse' ||
    tool === 'text' ||
    tool === 'stamp'
  )
}

/** True when `(x, y)` lies inside any pixel-eraser stroke attached to an action. */
function isPointErasedByAttachments(x: number, y: number, erasers: readonly DrawAction[]): boolean {
  for (let e = 0; e < erasers.length; e++) {
    const ae = erasers[e]
    const pts = ae.points
    if (pts.length === 0) continue
    const r = (ae.lineWidth || 0) / 2
    if (r <= 0) continue
    const b = ae.bbox
    if (b && (x < b.x1 || x > b.x2 || y < b.y1 || y > b.y2)) continue
    if (pts.length === 1) {
      if (Math.hypot(x - pts[0].x, y - pts[0].y) <= r) return true
    } else {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i]
        const c = pts[i + 1]
        if (Math.min(a.x, c.x) - r > x || Math.max(a.x, c.x) + r < x) continue
        if (Math.min(a.y, c.y) - r > y || Math.max(a.y, c.y) + r < y) continue
        if (distToSeg(x, y, a.x, a.y, c.x, c.y) <= r) return true
      }
    }
  }
  return false
}

export interface LassoPolygon {
  readonly points: readonly Point[]
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
}

/**
 * Non-zero winding point-in-polygon for an arbitrary (possibly concave or self-overlapping)
 * closed outline. Identical to ray-casting on simple polygons, while keeping double-wrapped
 * interiors selected when a freehand lasso overshoots past its start point.
 */
export function pointInPolygon(p: Point, polygon: readonly Point[]): boolean {
  const n = polygon.length
  if (n < 3) return false
  let winding = 0
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = polygon[j]
    const b = polygon[i]
    if (a.y <= p.y) {
      if (b.y > p.y) {
        const cross = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y)
        if (cross > 0) winding++
      }
    } else if (b.y <= p.y) {
      const cross = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y)
      if (cross < 0) winding--
    }
  }
  return winding !== 0
}

/** Iterative Ramer-Douglas-Peucker simplification for long freehand lasso paths. */
function simplifyLassoVertices(points: readonly Point[], epsilon: number): readonly Point[] {
  const n = points.length
  if (n <= LASSO_SIMPLIFY_MIN_POINTS) return points

  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  const stack: number[] = [0, n - 1]

  while (stack.length >= 2) {
    const end = stack.pop()!
    const start = stack.pop()!
    if (end - start <= 1) continue

    const a = points[start]
    const b = points[end]
    let maxDist = -1
    let farthest = -1
    for (let i = start + 1; i < end; i++) {
      const d = distToSeg(points[i].x, points[i].y, a.x, a.y, b.x, b.y)
      if (d > maxDist) {
        maxDist = d
        farthest = i
      }
    }

    if (maxDist > epsilon && farthest !== -1) {
      keep[farthest] = 1
      stack.push(start, farthest, farthest, end)
    }
  }

  const out: Point[] = []
  for (let i = 0; i < n; i++) {
    if (keep[i]) out.push(points[i])
  }
  return out.length >= 3 ? out : points
}

/**
 * Prepare a lasso trail once per scan: reject degenerate (< 3 points or zero-area) trails,
 * compute the bounding box, and thin dense freehand paths for fast containment checks.
 */
export function prepareLassoPolygon(points: readonly Point[]): LassoPolygon | null {
  if (points.length < 3) return null
  const vertices = simplifyLassoVertices(points, LASSO_SIMPLIFY_EPSILON_PX)
  let minX = vertices[0].x
  let minY = vertices[0].y
  let maxX = minX
  let maxY = minY
  for (let i = 1; i < vertices.length; i++) {
    const p = vertices[i]
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  if (maxX - minX < 1e-6 || maxY - minY < 1e-6) return null
  return { points: vertices, minX, minY, maxX, maxY }
}

function lassoRegion(lasso: LassoPolygon): SelectionRegion {
  const { points, minX, minY, maxX, maxY } = lasso
  return {
    minX,
    minY,
    maxX,
    maxY,
    axisAlignedRect: false,
    contains: (x, y) => x >= minX && x <= maxX && y >= minY && y <= maxY && pointInPolygon({ x, y }, points),
  }
}

function rectRegion(rect: BoxBounds): SelectionRegion | null {
  const minX = Math.min(rect.x1, rect.x2)
  const maxX = Math.max(rect.x1, rect.x2)
  const minY = Math.min(rect.y1, rect.y2)
  const maxY = Math.max(rect.y1, rect.y2)
  if (maxX - minX < 1e-6 || maxY - minY < 1e-6) return null
  return {
    minX,
    minY,
    maxX,
    maxY,
    axisAlignedRect: true,
    contains: (x, y) => x >= minX && x <= maxX && y >= minY && y <= maxY,
  }
}

/**
 * True when at least `threshold` of `polyline`'s visible (non-erased) arc length falls
 * inside `region`. Long segments are subdivided adaptively so 2-point lines and fast drags
 * measure containment by real length rather than raw endpoint count.
 */
function polylineContainedInRegion(
  polyline: readonly Point[],
  region: SelectionRegion,
  threshold: number,
  isErased?: ErasedPointCheck,
): boolean {
  if (polyline.length === 0) return false
  if (polyline.length === 1) {
    const p = polyline[0]
    if (isErased?.(p.x, p.y)) return false
    return region.contains(p.x, p.y)
  }

  let totalLen = 0
  for (let i = 0; i < polyline.length - 1; i++) {
    totalLen += Math.hypot(polyline[i + 1].x - polyline[i].x, polyline[i + 1].y - polyline[i].y)
  }
  if (totalLen < 1e-6) {
    const p = polyline[0]
    if (isErased?.(p.x, p.y)) return false
    return region.contains(p.x, p.y)
  }

  // Keep resolution tight (~3% or better) on short strokes while bounding work on giant scribbles.
  const stepPx = Math.max(totalLen / 200, Math.min(6, totalLen / 32))

  if (isErased) {
    let visibleLen = 0
    let insideLen = 0
    for (let i = 0; i < polyline.length - 1; i++) {
      const a = polyline[i]
      const b = polyline[i + 1]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const segLen = Math.hypot(dx, dy)
      if (segLen < 1e-9) continue

      const steps = Math.max(1, Math.ceil(segLen / stepPx))
      const subLen = segLen / steps
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps
        const sx = a.x + dx * t
        const sy = a.y + dy * t
        if (isErased(sx, sy)) continue
        visibleLen += subLen
        if (region.contains(sx, sy)) insideLen += subLen
      }
    }
    return visibleLen > 0 && insideLen >= visibleLen * threshold - SELECTION_RATIO_EPSILON
  }

  const needed = totalLen * threshold - SELECTION_RATIO_EPSILON
  const maxOutside = totalLen * (1 - threshold) + SELECTION_RATIO_EPSILON

  let insideLen = 0
  let outsideLen = 0
  for (let i = 0; i < polyline.length - 1; i++) {
    const a = polyline[i]
    const b = polyline[i + 1]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const segLen = Math.hypot(dx, dy)
    if (segLen < 1e-9) continue

    const steps = Math.max(1, Math.ceil(segLen / stepPx))
    const subLen = segLen / steps
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps
      if (region.contains(a.x + dx * t, a.y + dy * t)) {
        insideLen += subLen
        if (insideLen >= needed) return true
      } else {
        outsideLen += subLen
        if (outsideLen > maxOutside) return false
      }
    }
  }
  return insideLen >= needed
}

/**
 * True when at least `threshold` of a (possibly rotated) rectangle's visible interior area
 * lies inside `region`, measured over a stratified grid of cell centres.
 */
function rectAreaContainedInRegion(
  box: BoxBounds,
  cx: number,
  cy: number,
  rot: number,
  region: SelectionRegion,
  threshold: number,
  isErased?: ErasedPointCheck,
): boolean {
  const width = box.x2 - box.x1
  const height = box.y2 - box.y1
  if (width < 1e-6 && height < 1e-6) {
    if (isErased?.(cx, cy)) return false
    return region.contains(cx, cy)
  }
  if (width < 1e-6 || height < 1e-6) {
    const a = rotatePointAround({ x: box.x1, y: box.y1 }, cx, cy, rot)
    const b = rotatePointAround({ x: box.x2, y: box.y2 }, cx, cy, rot)
    return polylineContainedInRegion([a, b], region, threshold, isErased)
  }

  const cols = width < 2 ? 1 : Math.min(24, Math.max(6, Math.ceil(width / 8)))
  const rows = height < 2 ? 1 : Math.min(24, Math.max(6, Math.ceil(height / 8)))
  const cos = rot !== 0 ? Math.cos(rot) : 1
  const sin = rot !== 0 ? Math.sin(rot) : 0

  if (isErased) {
    let visible = 0
    let inside = 0
    for (let r = 0; r < rows; r++) {
      const ly = box.y1 + ((r + 0.5) / rows) * height
      const dy = ly - cy
      for (let c = 0; c < cols; c++) {
        const lx = box.x1 + ((c + 0.5) / cols) * width
        const dx = lx - cx
        const wx = rot !== 0 ? cx + dx * cos - dy * sin : lx
        const wy = rot !== 0 ? cy + dx * sin + dy * cos : ly
        if (isErased(wx, wy)) continue
        visible++
        if (region.contains(wx, wy)) inside++
      }
    }
    return visible > 0 && inside >= visible * threshold - SELECTION_RATIO_EPSILON
  }

  const total = cols * rows
  const needed = total * threshold - SELECTION_RATIO_EPSILON
  const maxOutside = total * (1 - threshold) + SELECTION_RATIO_EPSILON

  let inside = 0
  let outside = 0
  for (let r = 0; r < rows; r++) {
    const ly = box.y1 + ((r + 0.5) / rows) * height
    const dy = ly - cy
    for (let c = 0; c < cols; c++) {
      const lx = box.x1 + ((c + 0.5) / cols) * width
      const dx = lx - cx
      const wx = rot !== 0 ? cx + dx * cos - dy * sin : lx
      const wy = rot !== 0 ? cy + dx * sin + dy * cos : ly
      if (region.contains(wx, wy)) {
        inside++
        if (inside >= needed) return true
      } else {
        outside++
        if (outside > maxOutside) return false
      }
    }
  }
  return inside >= needed
}

/**
 * True when at least `threshold` of a (possibly rotated) filled ellipse's visible area lies
 * inside `region`, measured over uniform cell centres inside the unit disc.
 */
function ellipseAreaContainedInRegion(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  region: SelectionRegion,
  threshold: number,
  isErased?: ErasedPointCheck,
): boolean {
  if (rx < 1e-6 && ry < 1e-6) {
    if (isErased?.(cx, cy)) return false
    return region.contains(cx, cy)
  }
  if (rx < 1e-6 || ry < 1e-6) {
    const a = rotatePointAround({ x: cx - rx, y: cy - ry }, cx, cy, rot)
    const b = rotatePointAround({ x: cx + rx, y: cy + ry }, cx, cy, rot)
    return polylineContainedInRegion([a, b], region, threshold, isErased)
  }

  const cols = rx < 1 ? 1 : Math.min(24, Math.max(8, Math.ceil((rx * 2) / 8)))
  const rows = ry < 1 ? 1 : Math.min(24, Math.max(8, Math.ceil((ry * 2) / 8)))
  const cos = rot !== 0 ? Math.cos(rot) : 1
  const sin = rot !== 0 ? Math.sin(rot) : 0

  if (isErased) {
    let visible = 0
    let inside = 0
    for (let r = 0; r < rows; r++) {
      const ny = ((r + 0.5) / rows) * 2 - 1
      const ny2 = ny * ny
      const dy = ny * ry
      for (let c = 0; c < cols; c++) {
        const nx = ((c + 0.5) / cols) * 2 - 1
        if (nx * nx + ny2 > 1) continue
        const dx = nx * rx
        const wx = rot !== 0 ? cx + dx * cos - dy * sin : cx + dx
        const wy = rot !== 0 ? cy + dx * sin + dy * cos : cy + dy
        if (isErased(wx, wy)) continue
        visible++
        if (region.contains(wx, wy)) inside++
      }
    }
    return visible > 0 && inside >= visible * threshold - SELECTION_RATIO_EPSILON
  }

  // Count cells inside the ellipse first so early exit knows exact totals.
  let total = 0
  for (let r = 0; r < rows; r++) {
    const ny = ((r + 0.5) / rows) * 2 - 1
    const ny2 = ny * ny
    for (let c = 0; c < cols; c++) {
      const nx = ((c + 0.5) / cols) * 2 - 1
      if (nx * nx + ny2 <= 1) total++
    }
  }
  if (total === 0) return region.contains(cx, cy)

  const needed = total * threshold - SELECTION_RATIO_EPSILON
  const maxOutside = total * (1 - threshold) + SELECTION_RATIO_EPSILON

  let inside = 0
  let outside = 0
  for (let r = 0; r < rows; r++) {
    const ny = ((r + 0.5) / rows) * 2 - 1
    const ny2 = ny * ny
    const dy = ny * ry
    for (let c = 0; c < cols; c++) {
      const nx = ((c + 0.5) / cols) * 2 - 1
      if (nx * nx + ny2 > 1) continue
      const dx = nx * rx
      const wx = rot !== 0 ? cx + dx * cos - dy * sin : cx + dx
      const wy = rot !== 0 ? cy + dx * sin + dy * cos : cy + dy
      if (region.contains(wx, wy)) {
        inside++
        if (inside >= needed) return true
      } else {
        outside++
        if (outside > maxOutside) return false
      }
    }
  }
  return inside >= needed
}

function actionContainedInRegion(action: DrawAction, region: SelectionRegion, bounds?: DrawAction['bbox']): boolean {
  if (action.points.length === 0 || !isSelectableTool(action.tool)) return false

  const bbox =
    bounds ??
    action.bbox ??
    (action.tool === 'text'
      ? computeTextBbox(action)
      : action.tool === 'stamp'
        ? computeStampBbox(action)
        : computeBbox(action, Math.max(20, (action.lineWidth || 2) / 2 + 10)))
  if (!bbox) return false
  if (bbox.x2 < region.minX || bbox.x1 > region.maxX || bbox.y2 < region.minY || bbox.y1 > region.maxY) return false

  const erasers = action.attachedErasers?.length ? action.attachedErasers : null
  // O(1) fast path for rectangle marquees: any un-erased action whose padded bbox sits
  // completely inside the convex marquee is 100% enclosed without walking its geometry.
  if (
    region.axisAlignedRect &&
    !erasers &&
    bbox.x1 >= region.minX &&
    bbox.x2 <= region.maxX &&
    bbox.y1 >= region.minY &&
    bbox.y2 <= region.maxY
  ) {
    return true
  }

  const isErased: ErasedPointCheck | undefined = erasers
    ? (x, y) => isPointErasedByAttachments(x, y, erasers)
    : undefined

  const pts = action.points
  switch (action.tool) {
    case 'pen':
    case 'highlighter':
    case 'line':
    case 'arrow': {
      if (isCurvedLinearAction(action)) {
        const p0 = pts[0]
        const control = pts[1]
        const p1 = pts[pts.length - 1]
        const samples = sampleQuadratic(p0, control, p1, curveSampleCount(p0, control, p1))
        return polylineContainedInRegion(samples, region, SELECTION_INK_CONTAINMENT, isErased)
      }
      return polylineContainedInRegion(pts, region, SELECTION_INK_CONTAINMENT, isErased)
    }
    case 'rect': {
      if (pts.length < 2) {
        if (isErased?.(pts[0].x, pts[0].y)) return false
        return region.contains(pts[0].x, pts[0].y)
      }
      const rect = action.rectHit ?? {
        x0: Math.min(pts[0].x, pts[1].x),
        y0: Math.min(pts[0].y, pts[1].y),
        x1: Math.max(pts[0].x, pts[1].x),
        y1: Math.max(pts[0].y, pts[1].y),
      }
      const rot = getShapeRotation(action)
      const cx = (rect.x0 + rect.x1) / 2
      const cy = (rect.y0 + rect.y1) / 2
      if (isFilledShape(action)) {
        return rectAreaContainedInRegion(
          { x1: rect.x0, y1: rect.y0, x2: rect.x1, y2: rect.y1 },
          cx,
          cy,
          rot,
          region,
          SELECTION_AREA_CONTAINMENT,
          isErased,
        )
      }
      const tl = rotatePointAround({ x: rect.x0, y: rect.y0 }, cx, cy, rot)
      const tr = rotatePointAround({ x: rect.x1, y: rect.y0 }, cx, cy, rot)
      const br = rotatePointAround({ x: rect.x1, y: rect.y1 }, cx, cy, rot)
      const bl = rotatePointAround({ x: rect.x0, y: rect.y1 }, cx, cy, rot)
      return polylineContainedInRegion([tl, tr, br, bl, tl], region, SELECTION_INK_CONTAINMENT, isErased)
    }
    case 'ellipse': {
      if (pts.length < 2) {
        if (isErased?.(pts[0].x, pts[0].y)) return false
        return region.contains(pts[0].x, pts[0].y)
      }
      const ellipse = action.ellipseHit ?? {
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
        rx: Math.abs(pts[1].x - pts[0].x) / 2,
        ry: Math.abs(pts[1].y - pts[0].y) / 2,
      }
      const rot = getShapeRotation(action)
      if (isFilledShape(action)) {
        return ellipseAreaContainedInRegion(
          ellipse.cx,
          ellipse.cy,
          ellipse.rx,
          ellipse.ry,
          rot,
          region,
          SELECTION_AREA_CONTAINMENT,
          isErased,
        )
      }
      if (ellipse.rx < 1e-6 && ellipse.ry < 1e-6) {
        if (isErased?.(ellipse.cx, ellipse.cy)) return false
        return region.contains(ellipse.cx, ellipse.cy)
      }
      const segments = Math.min(128, ellipseRingSegments(ellipse.rx, ellipse.ry))
      const cos = rot !== 0 ? Math.cos(rot) : 1
      const sin = rot !== 0 ? Math.sin(rot) : 0
      const ring: Point[] = []
      for (let i = 0; i <= segments; i++) {
        const angle = (i / segments) * Math.PI * 2
        const dx = ellipse.rx * Math.cos(angle)
        const dy = ellipse.ry * Math.sin(angle)
        ring.push({
          x: rot !== 0 ? ellipse.cx + dx * cos - dy * sin : ellipse.cx + dx,
          y: rot !== 0 ? ellipse.cy + dx * sin + dy * cos : ellipse.cy + dy,
        })
      }
      return polylineContainedInRegion(ring, region, SELECTION_INK_CONTAINMENT, isErased)
    }
    case 'text': {
      if (action.textWidth == null && bounds) {
        return rectAreaContainedInRegion(
          bounds,
          (bounds.x1 + bounds.x2) / 2,
          (bounds.y1 + bounds.y2) / 2,
          0,
          region,
          SELECTION_AREA_CONTAINMENT,
          isErased,
        )
      }
      const ink = textInkBox(action)
      return rectAreaContainedInRegion(
        ink,
        (ink.x1 + ink.x2) / 2,
        (ink.y1 + ink.y2) / 2,
        getShapeRotation(action),
        region,
        SELECTION_AREA_CONTAINMENT,
        isErased,
      )
    }
    case 'stamp': {
      const r = stampRadius(action.fontSize ?? 24, action.text ?? '')
      const rx = r * actionStretchX(action)
      const { x, y } = pts[0]
      return ellipseAreaContainedInRegion(
        x,
        y,
        rx,
        r,
        getShapeRotation(action),
        region,
        SELECTION_AREA_CONTAINMENT,
        isErased,
      )
    }
    default:
      return false
  }
}

/**
 * True when an action is enclosed enough by a free-form lasso polygon to be selected:
 * - Strokes, lines, arrows, and hollow shape outlines need ≥ 80% of their arc length inside.
 * - Filled shapes (color or mosaic), text boxes, and stamps need ≥ 60% of their area inside.
 *
 * Accepts either raw lasso points or a precomputed {@link LassoPolygon} from
 * {@link prepareLassoPolygon} (used by `findActionsInLasso` to avoid re-simplifying per action).
 */
export function actionSelectedByLasso(
  action: DrawAction,
  polygon: readonly Point[] | LassoPolygon,
  bounds?: DrawAction['bbox'],
): boolean {
  const lasso = Array.isArray(polygon) ? prepareLassoPolygon(polygon) : (polygon as LassoPolygon)
  if (!lasso) return false
  return actionContainedInRegion(action, lassoRegion(lasso), bounds)
}

/**
 * True when an action is enclosed enough by a rectangular marquee to be selected.
 * Uses the same containment thresholds as {@link actionSelectedByLasso} (≥ 80% arc length
 * for strokes/outlines, ≥ 60% area for filled shapes, text, and stamps), so boxing an inner
 * shape never drags long crossing lines or background blocks along with it.
 */
export function actionSelectedByRect(
  action: DrawAction,
  rect: { x1: number; y1: number; x2: number; y2: number },
  bounds?: DrawAction['bbox'],
): boolean {
  const region = rectRegion(rect)
  if (!region) return false
  return actionContainedInRegion(action, region, bounds)
}

export function cloneActionWithOffset(action: DrawAction, dx: number, dy: number): DrawAction {
  return {
    ...action,
    points: action.points.map((pt) => ({
      x: pt.x + dx,
      y: pt.y + dy,
      ...(pt.pressure != null ? { pressure: pt.pressure } : {}),
      ...(pt.t != null ? { t: pt.t } : {}),
    })),
    ...(action.rotation != null ? { rotation: action.rotation } : {}),
    // Style object is mutated in place by the outline controls — clones must own it.
    ...(action.textOutline ? { textOutline: { ...action.textOutline } } : {}),
    // Mosaic clones share the captured pixels but get their own tile cache: two shapes at
    // different sizes would otherwise keep resizing one shared cache canvas per repaint.
    // The recorded sample box moves with the clone so it still paints where it was read.
    ...(action.mosaic
      ? {
          mosaic: {
            source: action.mosaic.source,
            rect: {
              x: action.mosaic.rect.x + dx,
              y: action.mosaic.rect.y + dy,
              width: action.mosaic.rect.width,
              height: action.mosaic.rect.height,
            },
          },
        }
      : {}),
    bbox: action.bbox
      ? {
          x1: action.bbox.x1 + dx,
          y1: action.bbox.y1 + dy,
          x2: action.bbox.x2 + dx,
          y2: action.bbox.y2 + dy,
        }
      : undefined,
    rectHit: action.rectHit
      ? {
          x0: action.rectHit.x0 + dx,
          y0: action.rectHit.y0 + dy,
          x1: action.rectHit.x1 + dx,
          y1: action.rectHit.y1 + dy,
        }
      : undefined,
    ellipseHit: action.ellipseHit
      ? {
          cx: action.ellipseHit.cx + dx,
          cy: action.ellipseHit.cy + dy,
          rx: action.ellipseHit.rx,
          ry: action.ellipseHit.ry,
        }
      : undefined,
    attachedErasers: action.attachedErasers?.map((ae) => cloneActionWithOffset(ae, dx, dy)),
  }
}

export function offsetAttachedErasers(action: DrawAction, dx: number, dy: number) {
  if (!action.attachedErasers?.length) return
  for (let i = 0; i < action.attachedErasers.length; i++) {
    action.attachedErasers[i] = cloneActionWithOffset(action.attachedErasers[i], dx, dy)
  }
}

export function updateShapeHitCache(action: DrawAction) {
  action.rectHit = undefined
  action.ellipseHit = undefined

  if (action.points.length < 2) return

  if (action.tool === 'rect') {
    action.rectHit = {
      x0: Math.min(action.points[0].x, action.points[1].x),
      y0: Math.min(action.points[0].y, action.points[1].y),
      x1: Math.max(action.points[0].x, action.points[1].x),
      y1: Math.max(action.points[0].y, action.points[1].y),
    }
    return
  }

  if (action.tool === 'ellipse') {
    action.ellipseHit = {
      cx: (action.points[0].x + action.points[1].x) / 2,
      cy: (action.points[0].y + action.points[1].y) / 2,
      rx: Math.abs(action.points[1].x - action.points[0].x) / 2,
      ry: Math.abs(action.points[1].y - action.points[0].y) / 2,
    }
  }
}

export function distToSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax,
    dy = by - ay
  const l2 = dx * dx + dy * dy
  if (l2 === 0) return Math.hypot(px - ax, py - ay)
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

export function distancePointToSegment(p: Point, a: Point, b: Point): number {
  return distToSeg(p.x, p.y, a.x, a.y, b.x, b.y)
}

export function snapPointToAngle(start: Point, raw: Point, stepDegrees = 15): Point {
  const dx = raw.x - start.x
  const dy = raw.y - start.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return { ...raw }

  const safeStep = Number.isFinite(stepDegrees) && stepDegrees > 0 ? stepDegrees : 15
  const step = (Math.PI / 180) * safeStep
  const snappedAngle = Math.round(Math.atan2(dy, dx) / step) * step
  return {
    x: start.x + Math.cos(snappedAngle) * length,
    y: start.y + Math.sin(snappedAngle) * length,
  }
}

/**
 * Diagonal corners of an axis-aligned circle grown from `center` toward `pointer`.
 * Radius is the Euclidean distance so the rim tracks the cursor.
 */
export function perfectCircleCornersFromCenter(center: Point, pointer: Point): { start: Point; end: Point } {
  const r = Math.hypot(pointer.x - center.x, pointer.y - center.y)
  return {
    start: { x: center.x - r, y: center.y - r },
    end: { x: center.x + r, y: center.y + r },
  }
}

/**
 * Point hit test against an action's visible ink. `fillInterior` = false treats a filled
 * rect / ellipse as its outline only, so drawing on top of a solid block does not grab it.
 */
export function hitTestAction(action: DrawAction, p: Point, extraMargin = 0, fillInterior = true): boolean {
  const pts = action.points
  if (pts.length === 0) return false
  // A borderless block has no outline to grab: without its interior nothing is visible.
  if (!fillInterior && !hasShapeBorder(action)) return false

  const bbox = action.bbox
  if (bbox) {
    const m = extraMargin
    if (p.x < bbox.x1 - m || p.x > bbox.x2 + m || p.y < bbox.y1 - m || p.y > bbox.y2 + m) return false
  }

  const threshold = Math.max(10, (action.lineWidth || 2) / 2 + 5) + extraMargin

  if (action.tool === 'text' && action.text) {
    if (action.points.length === 0) return false
    const textBox = textPaddedBox(action)
    const rot = getShapeRotation(action)
    // Rotate the probe into the text's local frame (the frame centre is the render pivot).
    const ink = textInkBox(action)
    const probe = rot !== 0 ? rotatePointAround(p, (ink.x1 + ink.x2) / 2, (ink.y1 + ink.y2) / 2, -rot) : p
    return probe.x >= textBox.x1 && probe.x <= textBox.x2 && probe.y >= textBox.y1 && probe.y <= textBox.y2
  }

  if (action.tool === 'stamp' && action.text) {
    const fs = action.fontSize ?? 24
    const r = stampRadius(fs, action.text)
    const rot = getShapeRotation(action)
    const { x, y } = pts[0]
    const local = rot !== 0 ? rotatePointAround(p, x, y, -rot) : p
    const rx = r * actionStretchX(action) + extraMargin
    const ry = r + extraMargin
    const dx = local.x - x
    const dy = local.y - y
    return (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1
  }

  if (action.tool === 'pen' || action.tool === 'highlighter') {
    // Variable-width ink can exceed lineWidth/2; keep a slightly generous hit radius.
    const inkThreshold = Math.max(10, action.lineWidth * 0.65 + 5) + extraMargin
    if (isCurvedLinearAction(action)) {
      const samples = sampleQuadratic(pts[0], pts[1], pts[pts.length - 1], 24)
      for (let j = 0; j < samples.length - 1; j++) {
        if (distToSeg(p.x, p.y, samples[j].x, samples[j].y, samples[j + 1].x, samples[j + 1].y) <= inkThreshold) {
          return true
        }
      }
      return false
    }
    if (pts.length === 1) {
      if (Math.hypot(p.x - pts[0].x, p.y - pts[0].y) <= inkThreshold) return true
    } else {
      const pad = inkThreshold + HIT_BOX_EPSILON
      const box = { x1: p.x - pad, y1: p.y - pad, x2: p.x + pad, y2: p.y + pad }
      for (let j = 0, end = pts.length - 1; j < end; j++) {
        const a = pts[j]
        const b = pts[j + 1]
        if (!segmentMayTouchBox(a, b, box)) continue
        if (distToSeg(p.x, p.y, a.x, a.y, b.x, b.y) <= inkThreshold) return true
      }
    }
    return false
  }

  if (action.tool === 'line' || action.tool === 'arrow') {
    if (isCurvedLinearAction(action)) {
      const samples = sampleQuadratic(pts[0], pts[1], pts[pts.length - 1], 24)
      for (let j = 0; j < samples.length - 1; j++) {
        if (distToSeg(p.x, p.y, samples[j].x, samples[j].y, samples[j + 1].x, samples[j + 1].y) <= threshold) {
          return true
        }
      }
      return false
    }
    if (pts.length >= 2) {
      if (distancePointToSegment(p, pts[0], pts[1]) <= threshold) return true
    }
    return false
  }

  if (action.tool === 'rect') {
    if (pts.length >= 2) {
      const rect = action.rectHit ?? {
        x0: Math.min(pts[0].x, pts[1].x),
        y0: Math.min(pts[0].y, pts[1].y),
        x1: Math.max(pts[0].x, pts[1].x),
        y1: Math.max(pts[0].y, pts[1].y),
      }
      const rot = getShapeRotation(action)
      const cx = (rect.x0 + rect.x1) / 2
      const cy = (rect.y0 + rect.y1) / 2
      const local = rot !== 0 ? rotatePointAround(p, cx, cy, -rot) : p

      // A solid block is grabbable anywhere inside, not only on its outline.
      if (
        fillInterior &&
        isFilledShape(action) &&
        local.x >= rect.x0 &&
        local.x <= rect.x1 &&
        local.y >= rect.y0 &&
        local.y <= rect.y1
      ) {
        return true
      }

      const d1 = distToSeg(local.x, local.y, rect.x0, rect.y0, rect.x1, rect.y0)
      const d2 = distToSeg(local.x, local.y, rect.x1, rect.y0, rect.x1, rect.y1)
      const d3 = distToSeg(local.x, local.y, rect.x1, rect.y1, rect.x0, rect.y1)
      const d4 = distToSeg(local.x, local.y, rect.x0, rect.y1, rect.x0, rect.y0)

      if (Math.min(d1, d2, d3, d4) <= threshold) return true
    }
    return false
  }

  if (action.tool === 'ellipse') {
    if (pts.length >= 2) {
      const ellipse = action.ellipseHit ?? {
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
        rx: Math.abs(pts[1].x - pts[0].x) / 2,
        ry: Math.abs(pts[1].y - pts[0].y) / 2,
      }
      const rot = getShapeRotation(action)
      const local = rot !== 0 ? rotatePointAround(p, ellipse.cx, ellipse.cy, -rot) : p

      if (ellipse.rx < 1 || ellipse.ry < 1) {
        return Math.hypot(local.x - ellipse.cx, local.y - ellipse.cy) <= threshold
      }

      if (
        local.x < ellipse.cx - ellipse.rx - threshold ||
        local.x > ellipse.cx + ellipse.rx + threshold ||
        local.y < ellipse.cy - ellipse.ry - threshold ||
        local.y > ellipse.cy + ellipse.ry + threshold
      )
        return false

      if (fillInterior && isFilledShape(action)) {
        const nx = (local.x - ellipse.cx) / ellipse.rx
        const ny = (local.y - ellipse.cy) / ellipse.ry
        if (nx * nx + ny * ny <= 1) return true
      }

      let minDist = Infinity
      for (let j = 0; j < 32; j++) {
        const angle = (j / 32) * Math.PI * 2
        const px = ellipse.cx + ellipse.rx * Math.cos(angle)
        const py = ellipse.cy + ellipse.ry * Math.sin(angle)
        const dist = Math.hypot(local.x - px, local.y - py)
        if (dist < minDist) minDist = dist
      }
      return minDist <= threshold
    }
  }

  return false
}

/**
 * Bent ink is already a mathematically smooth curve. Position smoothing would
 * lag it behind the bend handle, so only the pressure EMA stays enabled.
 */
export const CURVED_INK_STYLE = { ...SWEPT_STYLE, positionStreamline: 0 }

/**
 * Sample a bent hold-locked ink stroke into a polyline for the swept ribbon.
 * Every sample keeps the stroke's frozen pressure so the width stays uniform.
 */
export function curvedInkPoints(action: DrawAction): Point[] {
  const pts = action.points
  const p0 = pts[0]
  const c = pts[1]
  const p1 = pts[pts.length - 1]
  const chord = Math.hypot(c.x - p0.x, c.y - p0.y) + Math.hypot(p1.x - c.x, p1.y - c.y)
  const segments = Math.max(16, Math.min(64, Math.ceil(chord / 4)))
  const pressure = p0.pressure
  return sampleQuadratic(p0, c, p1, segments).map((p) => (pressure != null ? { ...p, pressure } : p))
}

interface InkNodeCacheEntry {
  /** Sample array the nodes were built from (replaced by drag/undo/lock edits). */
  points: Point[]
  count: number
  startX: number
  startY: number
  /** Bend control point of a 3-point stroke — mutated in place by the bend handle. */
  middleX: number
  middleY: number
  endX: number
  endY: number
  /** Painted radius inputs: a width edit repaints the ink without touching the points. */
  lineWidth: number
  pointerType: string | undefined
  tool: DrawAction['tool']
  dashStyle: DrawAction['dashStyle']
  /** Global 笔锋 switch the nodes were tapered with. */
  taper: boolean
  /** A hold-locked stroke is a line (a shape) and paints no 锋 at all. */
  lockedLine: boolean
  nodes: StylusNode[]
}

let inkNodeCache = new WeakMap<DrawAction, InkNodeCacheEntry>()

/** Drop every cached ribbon so a 笔锋 toggle repaints hit testing with the new radii. */
export function clearInkNodeCache(): void {
  inkNodeCache = new WeakMap()
}

/**
 * True when `entry` still describes `action`'s painted ink.
 *
 * Every input the ribbon depends on is compared: replacing or appending to the sample
 * array, editing a width preset / pressure source, or dragging the bend control point
 * repaints the ink, and a stale radius would move the eraser's contact point off the
 * glyph edge.
 */
function inkCacheMatches(entry: InkNodeCacheEntry | undefined, action: DrawAction): entry is InkNodeCacheEntry {
  if (!entry) return false
  const pts = action.points
  if (entry.points !== pts || pts.length !== entry.count) return false
  if (
    action.lineWidth !== entry.lineWidth ||
    action.pointerType !== entry.pointerType ||
    action.tool !== entry.tool ||
    action.dashStyle !== entry.dashStyle ||
    entry.taper !== isInkTaperEnabled() ||
    entry.lockedLine !== (action.lockedLine === true)
  ) {
    return false
  }
  const first = pts[0]
  const last = pts[pts.length - 1]
  if (first.x !== entry.startX || first.y !== entry.startY || last.x !== entry.endX || last.y !== entry.endY) {
    return false
  }
  if (pts.length === 3 && (pts[1].x !== entry.middleX || pts[1].y !== entry.middleY)) return false
  return true
}

/**
 * The swept ribbon the renderer fills for solid pen / highlighter ink.
 *
 * `buildInkPath` does **not** paint the stored samples: positions go through a
 * 0.65 EMA and sharp turns are replaced by rounded corners. On a fast, tight curve —
 * the loop of a hand-drawn "6" — the painted ribbon therefore sits up to ~6px *inside*
 * the stored polyline. Hit-testing the samples erases early on the inside of a curve
 * and late on the outside, which is exactly the shape-dependent error the eraser shows.
 * So the eraser has to use the same nodes the renderer fills.
 *
 * Returns `null` for tools that are stroked directly from their geometry (dashed pen,
 * line, arrow, rect, ellipse, text, stamp) — their ink is not a swept ribbon.
 */
export function actionInkNodes(action: DrawAction): StylusNode[] | null {
  const solidRibbon = action.tool === 'highlighter' || (action.tool === 'pen' && !isNonSolidDashStyle(action.dashStyle))
  if (!solidRibbon) return null
  const pts = action.points
  if (pts.length < 2) return null

  const cached = inkNodeCache.get(action)
  if (inkCacheMatches(cached, action)) return cached.nodes

  const points = isCurvedLinearAction(action) ? curvedInkPoints(action) : pts
  const smoothed = nodesFromSmoothedPoints(
    points,
    action.lineWidth,
    isCurvedLinearAction(action) ? CURVED_INK_STYLE : SWEPT_STYLE,
    action.pointerType,
    brushProfileFor(action.tool, action.lockedLine === true),
  )
  // The 笔锋 ramp shrinks the painted radius at the lifted tip, so the eraser has to see
  // the tapered nodes too — otherwise it erases the air where the round cap used to be.
  const nodes = taperNodes(
    smoothed,
    action.lineWidth,
    polylineLength(smoothed),
    taperStyleFor(action.tool, action.lockedLine === true),
    { metrics: taperMetrics(smoothed) },
  )

  const first = pts[0]
  const last = pts[pts.length - 1]
  inkNodeCache.set(action, {
    points: pts,
    count: pts.length,
    startX: first.x,
    startY: first.y,
    middleX: pts.length === 3 ? pts[1].x : 0,
    middleY: pts.length === 3 ? pts[1].y : 0,
    endX: last.x,
    endY: last.y,
    lineWidth: action.lineWidth,
    pointerType: action.pointerType,
    tool: action.tool,
    dashStyle: action.dashStyle,
    taper: isInkTaperEnabled(),
    lockedLine: action.lockedLine === true,
    nodes,
  })
  return nodes
}

/**
 * How far the *paint* reaches beside an action's centreline.
 *
 * Solid pen / highlighter ink is a swept ribbon whose radius peaks at
 * `pressureFloor + pressureRange` × `lineWidth / 2` on pressure devices; every
 * other tool strokes a constant `lineWidth` band, i.e. `lineWidth / 2` per side.
 * Dashed pen ink is stroked with `lineWidth` as well, so it keeps the constant width.
 */
export function inkHalfWidth(action: DrawAction): number {
  const w = Math.max(1, action.lineWidth || 0)
  const pressureInk =
    action.tool === 'pen' && !isNonSolidDashStyle(action.dashStyle) && usesPressureInk(action.pointerType)
  return pressureInk ? (w / 2) * (SWEPT_STYLE.pressureFloor + SWEPT_STYLE.pressureRange) : w / 2
}

/**
 * Outline sample count for a disc / ellipse, dense enough to keep the chord error under ~0.1px
 * (large radii need more segments than small ones for the same accuracy).
 */
function ellipseRingSegments(rx: number, ry: number): number {
  const perimeter = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)))
  return Math.min(256, Math.max(48, Math.ceil(perimeter / 6)))
}

function footprintTouchesRing(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  local: readonly Point[],
  reach: number,
): boolean {
  // The probe has already been rotated into the shape's frame. Screen bounds
  // would discard real contacts on rotated ellipses and stretched stamps.
  const box = local.length ? paddedPointBounds(local, reach + HIT_BOX_EPSILON) : null
  const segments = ellipseRingSegments(rx, ry)
  let previous = { x: cx + rx, y: cy }
  for (let i = 1; i <= segments; i++) {
    const angle = (i / segments) * Math.PI * 2
    const next = { x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) }
    if (
      (!box || segmentMayTouchBox(previous, next, box)) &&
      distanceSegmentToConvexPolygon(previous, next, local) <= reach
    ) {
      return true
    }
    previous = next
  }
  return false
}

/**
 * Quadratic Bézier sample count that keeps the chord error under ~0.1px
 * (long curves need more segments than short ones for the same accuracy).
 */
function curveSampleCount(p0: Point, control: Point, p1: Point): number {
  const length = Math.hypot(control.x - p0.x, control.y - p0.y) + Math.hypot(p1.x - control.x, p1.y - control.y)
  return Math.min(96, Math.max(16, Math.ceil(length / 6)))
}

/** Signed area cross product of `a → b` and `a → p`; sign tells which side `p` is on. */
function crossSign(a: Point, b: Point, p: Point): number {
  return (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
}

/** True when `p` lies inside (or on) a convex polygon of either winding. */
export function pointInConvexPolygon(p: Point, polygon: readonly Point[]): boolean {
  let positive = false
  let negative = false
  for (let i = 0; i < polygon.length; i++) {
    const sign = crossSign(polygon[i], polygon[(i + 1) % polygon.length], p)
    if (sign > 0) positive = true
    else if (sign < 0) negative = true
    if (positive && negative) return false
  }
  return true
}

/** Distance from `p` to a convex polygon; 0 when inside. */
export function distancePointToConvexPolygon(p: Point, polygon: readonly Point[]): number {
  if (pointInConvexPolygon(p, polygon)) return 0
  let min = Infinity
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i]
    const b = polygon[(i + 1) % polygon.length]
    const d = distToSeg(p.x, p.y, a.x, a.y, b.x, b.y)
    if (d < min) min = d
  }
  return min
}

/** True when the segments `a–b` and `c–d` share at least one point. */
function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  if (Math.max(a.x, b.x) < Math.min(c.x, d.x) || Math.max(c.x, d.x) < Math.min(a.x, b.x)) return false
  if (Math.max(a.y, b.y) < Math.min(c.y, d.y) || Math.max(c.y, d.y) < Math.min(a.y, b.y)) return false
  return crossSign(a, b, c) * crossSign(a, b, d) <= 0 && crossSign(c, d, a) * crossSign(c, d, b) <= 0
}

/** Distance from the segment `a–b` to a convex polygon; 0 when they touch. */
export function distanceSegmentToConvexPolygon(a: Point, b: Point, polygon: readonly Point[]): number {
  for (let i = 0; i < polygon.length; i++) {
    if (segmentsIntersect(a, b, polygon[i], polygon[(i + 1) % polygon.length])) return 0
  }
  let min = Math.min(distancePointToConvexPolygon(a, polygon), distancePointToConvexPolygon(b, polygon))
  // A closest pair of two disjoint convex shapes always includes a vertex of one of them.
  for (const v of polygon) {
    const d = distToSeg(v.x, v.y, a.x, a.y, b.x, b.y)
    if (d < min) min = d
  }
  return min
}

/** Separating-axis test: true when the two convex polygons share any area (touching counts). */
export function convexPolygonsOverlap(a: readonly Point[], b: readonly Point[]): boolean {
  return !hasSeparatingAxis(a, b) && !hasSeparatingAxis(b, a)
}

function hasSeparatingAxis(edgeOwner: readonly Point[], other: readonly Point[]): boolean {
  for (let i = 0; i < edgeOwner.length; i++) {
    const p1 = edgeOwner[i]
    const p2 = edgeOwner[(i + 1) % edgeOwner.length]
    const nx = p2.y - p1.y
    const ny = p1.x - p2.x
    let minA = Infinity
    let maxA = -Infinity
    for (const v of edgeOwner) {
      const d = v.x * nx + v.y * ny
      if (d < minA) minA = d
      if (d > maxA) maxA = d
    }
    let minB = Infinity
    let maxB = -Infinity
    for (const v of other) {
      const d = v.x * nx + v.y * ny
      if (d < minB) minB = d
      if (d > maxB) maxB = d
    }
    if (maxA < minB || maxB < minA) return true
  }
  return false
}

/** Distance between two convex polygons; 0 when they overlap. */
export function distanceConvexPolygons(a: readonly Point[], b: readonly Point[]): number {
  if (convexPolygonsOverlap(a, b)) return 0
  // Disjoint convex shapes: the closest pair always includes a vertex of one of them.
  let min = Infinity
  for (const v of a) min = Math.min(min, distancePointToConvexPolygon(v, b))
  for (const v of b) min = Math.min(min, distancePointToConvexPolygon(v, a))
  return min
}

/** Glyph extents of a text action — the selection frame pads 10–20px more. */
export function textInkBox(action: DrawAction): { x1: number; y1: number; x2: number; y2: number } {
  const pts = action.points
  const fs = action.fontSize ?? 24
  const lineHeight = Math.round(fs * 1.3)
  const lines = Math.max(1, (action.text ?? '').split('\n').length)
  const left = pts[0].x + 2 // drawText starts the glyphs 2px right of the anchor
  const top = pts[0].y - lineHeight / 2
  return { x1: left, y1: top, x2: left + (action.textWidth ?? 200), y2: top + lines * lineHeight }
}

/** Outer disc extents of a stamp action (ring included, no shadow padding). */
export function stampInkBox(action: DrawAction): { x1: number; y1: number; x2: number; y2: number } {
  const { x, y } = action.points[0] ?? { x: 0, y: 0 }
  const r = stampRadius(action.fontSize ?? 24, action.text ?? '')
  const rx = r * actionStretchX(action)
  return { x1: x - rx, y1: y - r, x2: x + rx, y2: y + r }
}

/**
 * True when the eraser footprint — the glyph body the user sees — overlaps an action's
 * paint.
 *
 * {@link hitTestAction} pads every threshold so thin strokes stay clickable with a
 * mouse; that padding is 10–15px too generous to drive an eraser with, because the
 * eraser would start removing a stroke while its own glyph is still far away. This test
 * compares the *paint itself* against the footprint, so erasing starts when the visible
 * eraser glyph — stroke plus its AA/shadow halo — touches the ink.
 *
 * `fillInterior` = false ignores the interior of a filled rect / ellipse, so only its
 * outline counts; see {@link classifyFootprintHit}.
 */
export function hitTestActionWithFootprint(
  action: DrawAction,
  footprint: EraserFootprint,
  fillInterior = true,
): boolean {
  const pts = action.points
  if (pts.length === 0) return false

  const polygon = footprint.polygon
  const half = inkHalfWidth(action)
  // Ink reaches `half` past the centreline, paint reaches `expand` past the body outline.
  const reach = footprint.expand + half

  const bbox = action.bbox
  const bounds = footprint.bounds
  if (
    bbox &&
    (bbox.x2 + half < bounds.x1 ||
      bbox.x1 - half > bounds.x2 ||
      bbox.y2 + half < bounds.y1 ||
      bbox.y1 - half > bounds.y2)
  ) {
    return false
  }

  switch (action.tool) {
    case 'text': {
      const box = textInkBox(action)
      const rot = getShapeRotation(action)
      const cx = (box.x1 + box.x2) / 2
      const cy = (box.y1 + box.y2) / 2
      const local = rot !== 0 ? polygon.map((v) => rotatePointAround(v, cx, cy, -rot)) : polygon
      const corners = [
        { x: box.x1, y: box.y1 },
        { x: box.x2, y: box.y1 },
        { x: box.x2, y: box.y2 },
        { x: box.x1, y: box.y2 },
      ]
      return distanceConvexPolygons(local, corners) <= footprint.expand
    }
    case 'stamp': {
      const fs = action.fontSize ?? 24
      const r = stampRadius(fs, action.text ?? '')
      const rx = r * actionStretchX(action)
      const ry = r
      const rot = getShapeRotation(action)
      const { x, y } = pts[0]
      const local = rot !== 0 ? polygon.map((v) => rotatePointAround(v, x, y, -rot)) : polygon
      if (rx < 1e-6 || ry < 1e-6) return distancePointToConvexPolygon({ x, y }, local) <= footprint.expand
      // The disc is filled: a footprint parked inside it erases even without touching the rim.
      const inside = (p: Point) => {
        const ex = (p.x - x) / rx
        const ey = (p.y - y) / ry
        return ex * ex + ey * ey <= 1
      }
      if (local.some(inside)) return true
      // Ellipse is not a polygon: sample its outline, then compare with the footprint.
      return footprintTouchesRing(x, y, rx, ry, local, footprint.expand)
    }
    case 'pen':
    case 'highlighter': {
      const ink = actionInkNodes(action)
      if (ink) {
        // Solid ink is the swept ribbon: node discs stitched together by their
        // connecting hulls, exactly what `buildInkPath` fills.
        for (let i = 0; i < ink.length; i++) {
          const node = ink[i]
          const next = i + 1 < ink.length ? ink[i + 1] : null
          const r = Math.max(node.r, next ? next.r : node.r) + footprint.expand
          const x1 = Math.min(node.x, next ? next.x : node.x) - r
          const x2 = Math.max(node.x, next ? next.x : node.x) + r
          const y1 = Math.min(node.y, next ? next.y : node.y) - r
          const y2 = Math.max(node.y, next ? next.y : node.y) + r
          if (x2 < bounds.x1 || x1 > bounds.x2 || y2 < bounds.y1 || y1 > bounds.y2) continue
          if (distancePointToConvexPolygon(node, polygon) <= node.r + footprint.expand) return true
          if (next) {
            const quad = connectingQuadPoints(node, next)
            if (quad && distanceConvexPolygons(quad, polygon) <= footprint.expand) return true
          }
        }
        return false
      }
      // Bent (hold-locked) ink is painted as one quadratic curve, so its centreline is
      // the curve — not the `p0 → control → p1` polygon the samples describe. Testing
      // the polygon would erase at the bend handle and miss the painted curve.
      if (isCurvedLinearAction(action)) {
        const p0 = pts[0]
        const control = pts[1]
        const p1 = pts[pts.length - 1]
        const samples = sampleQuadratic(p0, control, p1, curveSampleCount(p0, control, p1))
        for (let i = 0; i < samples.length - 1; i++) {
          if (distanceSegmentToConvexPolygon(samples[i], samples[i + 1], polygon) <= reach) return true
        }
        return false
      }
      // Straight dashed pen is stroked along the stored samples (`drawFreehand`).
      if (pts.length === 1) return distancePointToConvexPolygon(pts[0], polygon) <= reach
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i]
        const b = pts[i + 1]
        if (Math.min(a.x, b.x) - half > bounds.x2 || Math.max(a.x, b.x) + half < bounds.x1) continue
        if (Math.min(a.y, b.y) - half > bounds.y2 || Math.max(a.y, b.y) + half < bounds.y1) continue
        if (distanceSegmentToConvexPolygon(a, b, polygon) <= reach) return true
      }
      return false
    }
    case 'line':
    case 'arrow': {
      if (isCurvedLinearAction(action)) {
        const p0 = pts[0]
        const control = pts[1]
        const p1 = pts[pts.length - 1]
        const samples = sampleQuadratic(p0, control, p1, curveSampleCount(p0, control, p1))
        for (let i = 0; i < samples.length - 1; i++) {
          if (distanceSegmentToConvexPolygon(samples[i], samples[i + 1], polygon) <= reach) return true
        }
        return false
      }
      if (pts.length === 1) return distancePointToConvexPolygon(pts[0], polygon) <= reach
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i]
        const b = pts[i + 1]
        // Cheap reject first: long strokes carry thousands of 1–2px segments and only
        // the few inside the footprint can touch it.
        if (Math.min(a.x, b.x) - half > bounds.x2 || Math.max(a.x, b.x) + half < bounds.x1) continue
        if (Math.min(a.y, b.y) - half > bounds.y2 || Math.max(a.y, b.y) + half < bounds.y1) continue
        if (distanceSegmentToConvexPolygon(a, b, polygon) <= reach) return true
      }
      return false
    }
    case 'rect': {
      if (pts.length < 2) return false
      const rect = action.rectHit ?? {
        x0: Math.min(pts[0].x, pts[1].x),
        y0: Math.min(pts[0].y, pts[1].y),
        x1: Math.max(pts[0].x, pts[1].x),
        y1: Math.max(pts[0].y, pts[1].y),
      }
      const rot = getShapeRotation(action)
      // The footprint is a polygon, so rotate it into the shape's frame instead of the
      // probe point; rotation keeps distances intact.
      const cx = (rect.x0 + rect.x1) / 2
      const cy = (rect.y0 + rect.y1) / 2
      const local = rot !== 0 ? polygon.map((v) => rotatePointAround(v, cx, cy, -rot)) : polygon
      const corners = [
        { x: rect.x0, y: rect.y0 },
        { x: rect.x1, y: rect.y0 },
        { x: rect.x1, y: rect.y1 },
        { x: rect.x0, y: rect.y1 },
      ]
      // A filled block is erased by touching its interior too.
      if (fillInterior && isFilledShape(action) && distanceConvexPolygons(local, corners) <= reach) return true
      for (let i = 0; i < corners.length; i++) {
        if (distanceSegmentToConvexPolygon(corners[i], corners[(i + 1) % corners.length], local) <= reach) {
          return true
        }
      }
      return false
    }
    case 'ellipse': {
      if (pts.length < 2) return false
      const ellipse = action.ellipseHit ?? {
        cx: (pts[0].x + pts[1].x) / 2,
        cy: (pts[0].y + pts[1].y) / 2,
        rx: Math.abs(pts[1].x - pts[0].x) / 2,
        ry: Math.abs(pts[1].y - pts[0].y) / 2,
      }
      const rot = getShapeRotation(action)
      const local = rot !== 0 ? polygon.map((v) => rotatePointAround(v, ellipse.cx, ellipse.cy, -rot)) : polygon
      if (ellipse.rx < 1 || ellipse.ry < 1) {
        return distancePointToConvexPolygon({ x: ellipse.cx, y: ellipse.cy }, local) <= reach
      }
      // Dense outline sampling: an eraser cannot tolerate the few-pixel chord error a
      // fixed 32-segment ring produces on a large ellipse.
      const { rx, ry } = ellipse
      // A solid disc is erased by touching its interior too: a footprint vertex inside the
      // ellipse, or the footprint covering the centre. Edge crossings fall to the ring test.
      if (fillInterior && isFilledShape(action)) {
        const centre = { x: ellipse.cx, y: ellipse.cy }
        if (pointInConvexPolygon(centre, local)) return true
        for (const v of local) {
          const nx = (v.x - ellipse.cx) / rx
          const ny = (v.y - ellipse.cy) / ry
          if (nx * nx + ny * ny <= 1) return true
        }
      }
      return footprintTouchesRing(ellipse.cx, ellipse.cy, rx, ry, local, reach)
    }
    default:
      return false
  }
}

/**
 * How the eraser footprint touches an action: `ink` = visible stroke, outline or glyph;
 * `interior` = only the inside of a filled rect / ellipse; `none` = not at all.
 */
export type FootprintHitKind = 'none' | 'ink' | 'interior'

export function classifyFootprintHit(action: DrawAction, footprint: EraserFootprint): FootprintHitKind {
  // A borderless block has no visible outline: all of it is interior.
  if (!hasShapeBorder(action)) return hitTestActionWithFootprint(action, footprint, true) ? 'interior' : 'none'
  if (hitTestActionWithFootprint(action, footprint, false)) return 'ink'
  if (isFilledShape(action) && hitTestActionWithFootprint(action, footprint, true)) return 'interior'
  return 'none'
}

/**
 * Object-eraser rule for one footprint sample: erase what lies on top first.
 *
 * `hits` are the actions the footprint touches, topmost first. Ink hits are always
 * removed. A filled shape touched only on its interior is removed unless the same
 * sample also touches other visible ink — ink above it, or ink below it showing
 * through a translucent fill. In that case the shape is protected instead, and stays
 * protected for the rest of the gesture (`isProtected`), so sweeping across the gaps
 * between handwriting inside a highlight never takes the highlight with it. The
 * outline still removes a protected shape. Ink hidden under a solid block that stays
 * is left alone; when the block itself is erased, the ink under it goes too, as before.
 */
export function resolveObjectEraserSample(
  hits: readonly { action: DrawAction; kind: FootprintHitKind }[],
  isProtected: (action: DrawAction) => boolean,
): { remove: DrawAction[]; protect: DrawAction[] } {
  const remove: DrawAction[] = []
  const protect: DrawAction[] = []
  // Walking top-down: once a solid block stays on the canvas, the ink beneath it at
  // this spot is hidden, so the eraser must not reach through and take it.
  let coveredBySolid = false
  for (let i = 0; i < hits.length; i++) {
    const hit = hits[i]
    if (hit.kind === 'ink') {
      if (!coveredBySolid) remove.push(hit.action)
      continue
    }
    if (hit.kind !== 'interior') continue
    const translucent = shapeFillAlpha(hit.action) < 1
    const showsOtherInk = hits.some((other, j) => j !== i && other.kind === 'ink' && (j < i || translucent))
    let stays = true
    if (showsOtherInk) protect.push(hit.action)
    else if (!isProtected(hit.action)) {
      remove.push(hit.action)
      stays = false
    }
    if (stays && !translucent) coveredBySolid = true
  }
  return { remove, protect }
}
