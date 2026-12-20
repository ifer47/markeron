import { describe, expect, it } from 'vitest'
import type { DrawAction } from '../composables/drawingTypes'
import {
  actionEndpointAnchors,
  collectEndpointAnchors,
  ENDPOINT_SNAP_RADIUS_PX,
  findEndpointSnap,
  shouldSnapEndpointsForTool,
} from './endpointSnap'

function action(overrides: Partial<DrawAction>): DrawAction {
  return {
    tool: 'line',
    color: '#FF0000',
    lineWidth: 3,
    opacity: 1,
    points: [],
    ...overrides,
  }
}

describe('shouldSnapEndpointsForTool', () => {
  it('only enables snapping for line and arrow', () => {
    expect(shouldSnapEndpointsForTool('line')).toBe(true)
    expect(shouldSnapEndpointsForTool('arrow')).toBe(true)
    for (const tool of [
      'pen',
      'highlighter',
      'rect',
      'ellipse',
      'text',
      'stamp',
      'eraser',
      'laser',
      'select',
    ] as const) {
      expect(shouldSnapEndpointsForTool(tool), tool).toBe(false)
    }
  })
})

describe('actionEndpointAnchors', () => {
  it('returns both ends of lines, arrows and freehand strokes', () => {
    expect(
      actionEndpointAnchors(
        action({
          tool: 'line',
          points: [
            { x: 1, y: 2 },
            { x: 30, y: 40 },
          ],
        }),
      ),
    ).toEqual([
      { x: 1, y: 2 },
      { x: 30, y: 40 },
    ])
    expect(
      actionEndpointAnchors(
        action({
          tool: 'arrow',
          points: [
            { x: 0, y: 0 },
            { x: 9, y: 9 },
          ],
        }),
      ),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 9, y: 9 },
    ])
    expect(
      actionEndpointAnchors(
        action({
          tool: 'pen',
          points: [
            { x: 5, y: 6 },
            { x: 10, y: 12 },
            { x: 20, y: 24 },
            { x: 40, y: 50 },
          ],
        }),
      ),
    ).toEqual([
      { x: 5, y: 6 },
      { x: 40, y: 50 },
    ])
    expect(actionEndpointAnchors(action({ tool: 'highlighter', points: [{ x: 7, y: 8 }] }))).toEqual([{ x: 7, y: 8 }])
  })

  it('skips the control point of a bent line', () => {
    const anchors = actionEndpointAnchors(
      action({
        tool: 'line',
        points: [
          { x: 0, y: 0 },
          { x: 50, y: 80 },
          { x: 100, y: 0 },
        ],
      }),
    )
    expect(anchors).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ])
  })

  it('returns the four corners of a rect and honours rotation', () => {
    const upright = actionEndpointAnchors(
      action({
        tool: 'rect',
        points: [
          { x: 10, y: 20 },
          { x: 50, y: 40 },
        ],
      }),
    )
    expect(upright).toEqual([
      { x: 10, y: 20 },
      { x: 50, y: 20 },
      { x: 50, y: 40 },
      { x: 10, y: 40 },
    ])

    const rotated = actionEndpointAnchors(
      action({
        tool: 'rect',
        points: [
          { x: -10, y: -10 },
          { x: 10, y: 10 },
        ],
        rotation: Math.PI / 2,
      }),
    )
    expect(rotated[0].x).toBeCloseTo(10)
    expect(rotated[0].y).toBeCloseTo(-10)
    expect(rotated[1].x).toBeCloseTo(10)
    expect(rotated[1].y).toBeCloseTo(10)
  })

  it('offers no anchors for closed or non-stroke elements', () => {
    for (const tool of ['ellipse', 'text', 'stamp', 'eraser', 'laser'] as const) {
      expect(
        actionEndpointAnchors(
          action({
            tool,
            points: [
              { x: 0, y: 0 },
              { x: 10, y: 10 },
            ],
          }),
        ),
        tool,
      ).toEqual([])
    }
  })
})

describe('collectEndpointAnchors', () => {
  it('flattens actions and can exclude the action being edited', () => {
    const line = action({
      tool: 'line',
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
      ],
    })
    const rect = action({
      tool: 'rect',
      points: [
        { x: 200, y: 200 },
        { x: 220, y: 220 },
      ],
    })
    expect(collectEndpointAnchors([line, rect])).toHaveLength(6)
    expect(collectEndpointAnchors([line, rect], line)).toEqual([
      { x: 200, y: 200 },
      { x: 220, y: 200 },
      { x: 220, y: 220 },
      { x: 200, y: 220 },
    ])
  })
})

describe('findEndpointSnap', () => {
  const anchors = [
    { x: 100, y: 100 },
    { x: 200, y: 100 },
  ]

  it('snaps to the nearest anchor within the radius', () => {
    expect(findEndpointSnap({ x: 106, y: 103 }, anchors)).toEqual({ x: 100, y: 100 })
    expect(findEndpointSnap({ x: 194, y: 100 }, anchors)).toEqual({ x: 200, y: 100 })
  })

  it('returns null outside the radius (inclusive at the edge)', () => {
    const r = ENDPOINT_SNAP_RADIUS_PX
    expect(findEndpointSnap({ x: 100 + r, y: 100 }, anchors)).toEqual({ x: 100, y: 100 })
    expect(findEndpointSnap({ x: 100 + r + 0.01, y: 100 }, anchors)).toBeNull()
  })

  it('returns a copy so callers cannot mutate the source action point', () => {
    const snap = findEndpointSnap({ x: 101, y: 101 }, anchors)!
    snap.x = 999
    expect(anchors[0]).toEqual({ x: 100, y: 100 })
  })

  it('skips excluded points, including anchors sharing those coordinates', () => {
    expect(findEndpointSnap({ x: 101, y: 100 }, anchors, { exclude: [{ x: 100, y: 100 }] })).toBeNull()
    expect(findEndpointSnap({ x: 194, y: 100 }, anchors, { exclude: [{ x: 100, y: 100 }] })).toEqual({
      x: 200,
      y: 100,
    })
  })

  it('honours a custom radius and rejects non-positive radii', () => {
    expect(findEndpointSnap({ x: 130, y: 100 }, anchors, { radius: 40 })).toEqual({ x: 100, y: 100 })
    expect(findEndpointSnap({ x: 100, y: 100 }, anchors, { radius: 0 })).toBeNull()
  })
})
