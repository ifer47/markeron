import type { DrawAction, Point, Tool } from '../composables/drawingTypes'

/** CSS px radius within which a line / arrow endpoint snaps to an existing endpoint. */
export const ENDPOINT_SNAP_RADIUS_PX = 10

export interface EndpointSnapOptions {
  /** Override the default {@link ENDPOINT_SNAP_RADIUS_PX}. */
  radius?: number
  /**
   * Points that must not act as targets, e.g. the line's own fixed endpoint.
   * Comparing coordinates (rather than object identity) also excludes anchors
   * shared with that endpoint, so a line never collapses onto itself.
   */
  exclude?: readonly Point[]
}

/** Tools whose placed endpoints connect to existing strokes. */
export function shouldSnapEndpointsForTool(tool: Tool): boolean {
  return tool === 'line' || tool === 'arrow'
}

function rectCorners(action: DrawAction): Point[] {
  const pts = action.points
  if (pts.length < 2) return []
  const a = pts[0]
  const b = pts[1]
  const x0 = Math.min(a.x, b.x)
  const y0 = Math.min(a.y, b.y)
  const x1 = Math.max(a.x, b.x)
  const y1 = Math.max(a.y, b.y)
  const corners: Point[] = [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ]
  const rotation = typeof action.rotation === 'number' && Number.isFinite(action.rotation) ? action.rotation : 0
  if (rotation === 0) return corners
  const cx = (x0 + x1) / 2
  const cy = (y0 + y1) / 2
  const cos = Math.cos(rotation)
  const sin = Math.sin(rotation)
  return corners.map(({ x, y }) => {
    const dx = x - cx
    const dy = y - cy
    return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos }
  })
}

/**
 * Connection points an action offers as snap targets:
 * - open strokes (line, arrow, pen, highlighter): both ends — for a bent line
 *   the stored control point is skipped in favour of the visible end;
 * - rect: its four corners (rotated shapes honour `rotation`).
 *
 * Closed ellipses, text, stamps and erasers have no stroke endpoints.
 */
export function actionEndpointAnchors(action: DrawAction): Point[] {
  const pts = action.points
  switch (action.tool) {
    case 'line':
    case 'arrow':
    case 'pen':
    case 'highlighter': {
      if (pts.length === 0) return []
      const first = pts[0]
      if (pts.length === 1) return [{ x: first.x, y: first.y }]
      const last = pts[pts.length - 1]
      return [
        { x: first.x, y: first.y },
        { x: last.x, y: last.y },
      ]
    }
    case 'rect':
      return rectCorners(action)
    default:
      return []
  }
}

/** Flatten every action's endpoints into one anchor list, optionally skipping an action. */
export function collectEndpointAnchors(actions: readonly DrawAction[], exclude?: DrawAction | null): Point[] {
  const anchors: Point[] = []
  for (const action of actions) {
    if (action === exclude) continue
    for (const anchor of actionEndpointAnchors(action)) anchors.push(anchor)
  }
  return anchors
}

function distanceSq(a: Point, b: Point): number {
  const dx = a.x - b.x
  const dy = a.y - b.y
  return dx * dx + dy * dy
}

/** Coordinate tolerance for treating an anchor as one of the excluded points. */
const EXCLUDE_EPSILON_SQ = 1e-6

/**
 * Nearest anchor within `radius` of `point`, or null. Coordinates are copied so
 * callers cannot mutate the source action through the snap target.
 */
export function findEndpointSnap(
  point: Point,
  anchors: readonly Point[],
  options: EndpointSnapOptions = {},
): Point | null {
  const radius = options.radius ?? ENDPOINT_SNAP_RADIUS_PX
  if (!(radius > 0)) return null
  const radiusSq = radius * radius
  const exclude = options.exclude
  let best: Point | null = null
  let bestDist = Infinity
  for (const anchor of anchors) {
    if (exclude && exclude.some((p) => distanceSq(anchor, p) <= EXCLUDE_EPSILON_SQ)) continue
    const dist = distanceSq(point, anchor)
    if (dist <= radiusSq && dist < bestDist) {
      best = anchor
      bestDist = dist
    }
  }
  return best ? { x: best.x, y: best.y } : null
}
