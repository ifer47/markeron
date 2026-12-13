import { describe, it, expect, vi } from 'vitest'
import {
  drawActionDirect,
  drawArrow,
  drawCurvedArrow,
  drawCurvedLine,
  drawEllipse,
  drawText,
  drawStamp,
  isAxisAlignedCircle,
} from './drawingRender'
import { shapeDashPattern } from '../constants/tools'
import type { DrawAction } from './drawingTypes'

function makeTextAction(overrides: Partial<DrawAction> = {}): DrawAction {
  return {
    tool: 'text',
    color: '#FF0000',
    lineWidth: 3,
    opacity: 1,
    points: [{ x: 10, y: 20 }],
    text: 'Hello',
    fontSize: 24,
    ...overrides,
  }
}

function makeTextContext(calls: string[]) {
  return {
    font: '',
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineJoin: 'miter',
    miterLimit: 10,
    textBaseline: 'alphabetic',
    measureText: vi.fn(() => ({ fontBoundingBoxAscent: 18, fontBoundingBoxDescent: 6 })),
    strokeText: vi.fn(() => calls.push('stroke')),
    fillText: vi.fn(() => calls.push('fill')),
  } as unknown as CanvasRenderingContext2D
}

describe('drawingRender text outline', () => {
  it('draws outline before filling text when enabled', () => {
    const calls: string[] = []
    const ctx = makeTextContext(calls)

    drawText(
      ctx,
      makeTextAction({
        textOutline: { enabled: true, colorMode: 'fixed', color: '#FFFFFF', width: 4 },
      }),
    )

    expect(ctx.strokeStyle).toBe('#FFFFFF')
    expect(ctx.lineWidth).toBe(4)
    expect(ctx.strokeText).toHaveBeenCalledOnce()
    expect(ctx.fillText).toHaveBeenCalledOnce()
    expect(calls).toEqual(['stroke', 'fill'])
  })

  it('keeps legacy text rendering unchanged when outline is disabled', () => {
    const calls: string[] = []
    const ctx = makeTextContext(calls)

    drawText(ctx, makeTextAction())

    expect(ctx.strokeText).not.toHaveBeenCalled()
    expect(ctx.fillText).toHaveBeenCalledOnce()
    expect(calls).toEqual(['fill'])
  })

  it('resolves automatic outline color from text color', () => {
    const calls: string[] = []
    const ctx = makeTextContext(calls)

    drawText(
      ctx,
      makeTextAction({
        color: '#FFFFFF',
        textOutline: { enabled: true, colorMode: 'auto', color: '#FFFFFF', width: 3 },
      }),
    )

    expect(ctx.strokeStyle).toBe('#000000')
    expect(calls).toEqual(['stroke', 'fill'])
  })
})

describe('drawingRender dashed shapes', () => {
  function makeStrokeContext() {
    let dash: number[] = []
    return {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      rect: vi.fn(),
      ellipse: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn((pattern: number[]) => {
        dash = pattern
      }),
      getLineDash: vi.fn(() => dash),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
    } as unknown as CanvasRenderingContext2D
  }

  it('applies setLineDash for dashed line actions', () => {
    const ctx = makeStrokeContext()
    drawActionDirect(ctx, {
      tool: 'line',
      color: '#FF0000',
      lineWidth: 3,
      opacity: 1,
      dashStyle: 'dashed',
      points: [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
      ],
    })
    expect(ctx.setLineDash).toHaveBeenCalledWith(shapeDashPattern(3, 'dashed'))
    expect(ctx.stroke).toHaveBeenCalled()
  })

  it('applies dotted pattern for dotted ellipse actions', () => {
    const ctx = makeStrokeContext()
    drawActionDirect(ctx, {
      tool: 'ellipse',
      color: '#FF0000',
      lineWidth: 3,
      opacity: 1,
      dashStyle: 'dotted',
      points: [
        { x: 0, y: 0 },
        { x: 40, y: 20 },
      ],
    })
    expect(ctx.setLineDash).toHaveBeenCalledWith(shapeDashPattern(3, 'dotted'))
  })

  it('strokes dashed pen as a centerline instead of filled ink', () => {
    const ctx = makeStrokeContext()
    drawActionDirect(ctx, {
      tool: 'pen',
      color: '#FF0000',
      lineWidth: 3,
      opacity: 1,
      dashStyle: 'dotted',
      points: [
        { x: 0, y: 0 },
        { x: 20, y: 10 },
        { x: 40, y: 0 },
      ],
    })
    expect(ctx.setLineDash).toHaveBeenCalledWith(shapeDashPattern(3, 'dotted'))
    expect(ctx.stroke).toHaveBeenCalled()
    expect(ctx.fill).not.toHaveBeenCalled()
  })

  it('scales solid pen taps with pressure', () => {
    const ctx = makeStrokeContext()
    drawActionDirect(ctx, {
      tool: 'pen',
      color: '#FF0000',
      lineWidth: 3,
      opacity: 1,
      pointerType: 'pen',
      points: [{ x: 0, y: 0, pressure: 0.05 }],
    })
    const arc = ctx.arc as unknown as { mock: { calls: number[][] } }
    // 基础半径 1.5 × (0.55 + 0.9 × 0.05) = 0.8925
    expect(arc.mock.calls[0][2]).toBeCloseTo(0.8925, 5)
    expect(ctx.fill).toHaveBeenCalled()
  })

  it('keeps dashed pen taps at the uniform stroke width', () => {
    const ctx = makeStrokeContext()
    drawActionDirect(ctx, {
      tool: 'pen',
      color: '#FF0000',
      lineWidth: 3,
      opacity: 1,
      dashStyle: 'dotted',
      pointerType: 'pen',
      points: [{ x: 0, y: 0, pressure: 0.05 }],
    })
    const arc = ctx.arc as unknown as { mock: { calls: number[][] } }
    expect(arc.mock.calls[0][2]).toBeCloseTo(1.5, 5)
    expect(ctx.fill).toHaveBeenCalled()
  })

  it('keeps solid strokes without setLineDash', () => {
    const ctx = makeStrokeContext()
    drawActionDirect(ctx, {
      tool: 'rect',
      color: '#FF0000',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 0, y: 0 },
        { x: 40, y: 20 },
      ],
    })
    expect(ctx.setLineDash).not.toHaveBeenCalled()
  })

  it('draws dashed arrows as dashed shaft plus solid head', () => {
    const ctx = makeStrokeContext()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#00FF00'
    ctx.setLineDash(shapeDashPattern(3, 'dashed'))

    drawArrow(ctx, { x: 0, y: 0 }, { x: 100, y: 0 }, true)

    expect(ctx.stroke).toHaveBeenCalled()
    expect(ctx.fill).toHaveBeenCalled()
    // Head fill clears dash so the tip stays solid.
    expect(ctx.setLineDash).toHaveBeenCalledWith([])
  })

  it('keeps solid arrows filled without reading line dash state', () => {
    const ctx = makeStrokeContext()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#00FF00'

    drawArrow(ctx, { x: 0, y: 0 }, { x: 100, y: 0 })

    expect(ctx.fill).toHaveBeenCalled()
    expect(ctx.stroke).not.toHaveBeenCalled()
    expect(ctx.getLineDash).not.toHaveBeenCalled()
  })
})

describe('drawingRender curved linear shapes', () => {
  function makeStrokeContext() {
    let dash: number[] = []
    return {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      closePath: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn((pattern: number[]) => {
        dash = pattern
      }),
      getLineDash: vi.fn(() => dash),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
    } as unknown as CanvasRenderingContext2D
  }

  const bentArrow = [
    { x: 0, y: 0 },
    { x: 50, y: 80 },
    { x: 100, y: 0 },
  ]

  it('fills a ribbon that follows the curve instead of the control point', () => {
    const ctx = makeStrokeContext()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#00FF00'

    drawCurvedArrow(ctx, bentArrow)

    expect(ctx.fill).toHaveBeenCalled()
    expect(ctx.stroke).not.toHaveBeenCalled()
    const ys = [
      ...(ctx.moveTo as unknown as { mock: { calls: number[][] } }).mock.calls,
      ...(ctx.lineTo as unknown as { mock: { calls: number[][] } }).mock.calls,
    ].map((call) => call[1])
    // Curve peaks at y = 40; the control point at y = 80 must not reach the path.
    expect(Math.max(...ys)).toBeLessThan(60)
  })

  it('strokes a dashed shaft and keeps a solid head', () => {
    const ctx = makeStrokeContext()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#00FF00'

    drawCurvedArrow(ctx, bentArrow, true)

    expect(ctx.stroke).toHaveBeenCalled()
    expect(ctx.fill).toHaveBeenCalled()
    expect(ctx.setLineDash).toHaveBeenCalledWith([])
  })

  it('strokes a bent line with a native quadratic curve', () => {
    const ctx = makeStrokeContext()
    drawCurvedLine(ctx, bentArrow)
    expect(ctx.quadraticCurveTo).toHaveBeenCalledWith(50, 80, 100, 0)
    expect(ctx.stroke).toHaveBeenCalled()
    expect(ctx.fill).not.toHaveBeenCalled()
  })

  it('routes three-point lines through the curved renderer', () => {
    const ctx = makeStrokeContext()
    drawActionDirect(ctx, {
      tool: 'line',
      color: '#FF0000',
      lineWidth: 3,
      opacity: 1,
      points: bentArrow,
    })
    expect(ctx.quadraticCurveTo).toHaveBeenCalledWith(50, 80, 100, 0)
    expect(ctx.stroke).toHaveBeenCalled()
    expect(ctx.fill).not.toHaveBeenCalled()
  })

  it('fills a bent pen ribbon and a bent highlighter ribbon', () => {
    for (const tool of ['pen', 'highlighter'] as const) {
      const ctx = makeStrokeContext()
      drawActionDirect(ctx, {
        tool,
        color: '#FF0000',
        lineWidth: 3,
        opacity: 1,
        lockedLine: true,
        pointerType: 'pen',
        points: bentArrow.map((p) => ({ ...p, pressure: 0.6 })),
      })
      expect(ctx.fill).toHaveBeenCalled()
      expect(ctx.stroke).not.toHaveBeenCalled()
    }
  })

  it('strokes a dashed bent pen as a quadratic centerline', () => {
    const ctx = makeStrokeContext()
    drawActionDirect(ctx, {
      tool: 'pen',
      color: '#FF0000',
      lineWidth: 3,
      opacity: 1,
      dashStyle: 'dashed',
      lockedLine: true,
      pointerType: 'pen',
      points: bentArrow.map((p) => ({ ...p, pressure: 0.6 })),
    })
    expect(ctx.quadraticCurveTo).toHaveBeenCalledWith(50, 80, 100, 0)
    expect(ctx.stroke).toHaveBeenCalled()
    expect(ctx.fill).not.toHaveBeenCalled()
  })

  it('routes three-point arrows through the curved renderer', () => {
    const ctx = makeStrokeContext()
    drawActionDirect(ctx, {
      tool: 'arrow',
      color: '#FF0000',
      lineWidth: 3,
      opacity: 1,
      points: bentArrow,
    })
    expect(ctx.fill).toHaveBeenCalled()
    expect(ctx.stroke).not.toHaveBeenCalled()
  })
})

describe('drawingRender stamp', () => {
  it('draws FastStone-style ring disc, fill, then label', () => {
    const calls: string[] = []
    const ctx = {
      globalAlpha: 1,
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineJoin: 'miter',
      font: '',
      textAlign: 'start',
      textBaseline: 'alphabetic',
      shadowColor: '',
      shadowBlur: 0,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      arc: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      fill: vi.fn(() => calls.push('fill')),
      stroke: vi.fn(() => calls.push('stroke')),
      fillText: vi.fn(() => calls.push('label')),
    } as unknown as CanvasRenderingContext2D

    drawStamp(ctx, {
      tool: 'stamp',
      color: '#FF3B30',
      lineWidth: 3,
      opacity: 1,
      points: [{ x: 50, y: 60 }],
      text: '1',
      fontSize: 24,
    })

    expect(ctx.save).toHaveBeenCalled()
    expect(ctx.restore).toHaveBeenCalled()
    // shadow silhouette + crisp ring disc + inner fill
    expect(ctx.arc).toHaveBeenCalledTimes(3)
    expect(ctx.scale).not.toHaveBeenCalled()
    expect(ctx.fillText).toHaveBeenCalledOnce()
    expect(calls).toEqual(['fill', 'fill', 'fill', 'label'])
    expect(ctx.fillStyle).toBe('#FFFFFF')
  })
})

describe('drawingRender circle center', () => {
  it('detects axis-aligned circles and rejects elongated ellipses', () => {
    expect(isAxisAlignedCircle({ x: 0, y: 0 }, { x: 100, y: 100 })).toBe(true)
    expect(isAxisAlignedCircle({ x: 0, y: 0 }, { x: 100, y: 60 })).toBe(false)
    expect(isAxisAlignedCircle({ x: 10, y: 10 }, { x: 11, y: 11 })).toBe(false)
  })

  it('draws a center dot for perfect circles', () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      ellipse: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn(),
      lineWidth: 3,
      strokeStyle: '#FF0000',
      fillStyle: '',
      lineCap: 'butt',
      lineJoin: 'miter',
    } as unknown as CanvasRenderingContext2D

    drawEllipse(ctx, { x: 0, y: 0 }, { x: 100, y: 100 }, { lineWidth: 3 })

    expect(ctx.ellipse).toHaveBeenCalledOnce()
    expect(ctx.stroke).toHaveBeenCalled()
    expect(ctx.arc).toHaveBeenCalledWith(50, 50, expect.any(Number), 0, Math.PI * 2)
    expect(ctx.fill).toHaveBeenCalled()
    expect(ctx.moveTo).not.toHaveBeenCalled()
    expect(ctx.lineTo).not.toHaveBeenCalled()
  })

  it('omits the center marker for non-circular ellipses', () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      ellipse: vi.fn(),
      arc: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      setLineDash: vi.fn(),
      lineWidth: 3,
      strokeStyle: '#FF0000',
      fillStyle: '',
      lineCap: 'butt',
      lineJoin: 'miter',
    } as unknown as CanvasRenderingContext2D

    drawEllipse(ctx, { x: 0, y: 0 }, { x: 100, y: 40 }, { lineWidth: 3 })

    expect(ctx.ellipse).toHaveBeenCalledOnce()
    expect(ctx.arc).not.toHaveBeenCalled()
    expect(ctx.fill).not.toHaveBeenCalled()
  })
})

describe('drawingRender solid fill', () => {
  function makeShapeContext(calls: string[]) {
    let fillStyle = ''
    return {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      rect: vi.fn(),
      ellipse: vi.fn(),
      arc: vi.fn(() => calls.push('arc')),
      stroke: vi.fn(() => calls.push('stroke')),
      fill: vi.fn(() => calls.push(`fill:${fillStyle}`)),
      setLineDash: vi.fn(),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      strokeStyle: '',
      get fillStyle() {
        return fillStyle
      },
      set fillStyle(value: string) {
        fillStyle = value
      },
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
    } as unknown as CanvasRenderingContext2D
  }

  function shape(tool: 'rect' | 'ellipse', overrides: Partial<DrawAction> = {}): DrawAction {
    return {
      tool,
      color: '#123456',
      lineWidth: 3,
      opacity: 1,
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
      ...overrides,
    }
  }

  it('fills a filled rect in its color, then strokes the outline on top', () => {
    const calls: string[] = []
    drawActionDirect(makeShapeContext(calls), shape('rect', { fill: 1 }))
    expect(calls).toEqual(['fill:#123456', 'stroke'])
  })

  it('only strokes an outline rect', () => {
    const calls: string[] = []
    drawActionDirect(makeShapeContext(calls), shape('rect'))
    expect(calls).toEqual(['stroke'])
  })

  it('fills a solid circle without drawing the hidden centre dot', () => {
    const calls: string[] = []
    drawActionDirect(makeShapeContext(calls), shape('ellipse', { fill: 1 }))
    expect(calls).toEqual(['fill:#123456', 'stroke'])
  })

  it('paints a translucent fill at its level × the action opacity and strokes at full opacity', () => {
    const calls: string[] = []
    const ctx = makeShapeContext(calls)
    const alphas: Record<string, number> = {}
    ctx.fill = vi.fn(() => {
      alphas.fill = ctx.globalAlpha
      calls.push('fill')
    }) as unknown as CanvasRenderingContext2D['fill']
    ctx.stroke = vi.fn(() => {
      alphas.stroke = ctx.globalAlpha
      calls.push('stroke')
    }) as unknown as CanvasRenderingContext2D['stroke']
    drawActionDirect(ctx, shape('rect', { fill: 0.25, opacity: 0.8 }))
    expect(calls).toEqual(['fill', 'stroke'])
    expect(alphas.fill).toBeCloseTo(0.2)
    expect(alphas.stroke).toBeCloseTo(0.8)
  })

  it('keeps the centre dot on a translucent circle', () => {
    const calls: string[] = []
    drawActionDirect(makeShapeContext(calls), shape('ellipse', { fill: 0.5 }))
    expect(calls).toEqual(['fill:#123456', 'stroke', 'arc', 'fill:#123456'])
  })

  it('paints a borderless block as fill only', () => {
    const calls: string[] = []
    drawActionDirect(makeShapeContext(calls), shape('rect', { fill: 0.25, borderless: true }))
    expect(calls).toEqual(['fill:#123456'])
  })

  it('draws a borderless circle without its centre dot', () => {
    const calls: string[] = []
    drawActionDirect(makeShapeContext(calls), shape('ellipse', { fill: 0.5, borderless: true }))
    expect(calls).toEqual(['fill:#123456'])
  })

  it('keeps the border of an unfilled shape flagged borderless', () => {
    const calls: string[] = []
    drawActionDirect(makeShapeContext(calls), shape('rect', { borderless: true }))
    expect(calls).toEqual(['stroke'])
  })

  it('paints a mosaic patch through its cached tile grid, then strokes the outline', () => {
    const calls: string[] = []
    const ctx = makeShapeContext(calls)
    Object.assign(ctx, {
      clip: vi.fn(() => calls.push('clip')),
      drawImage: vi.fn(() => calls.push('drawImage')),
      imageSmoothingEnabled: true,
    })
    // 100x100 at a 6.25px tile is a 16x16 grid; a cached grid of that size skips re-sampling.
    const patch = {
      source: {} as HTMLCanvasElement,
      rect: { x: 0, y: 0, width: 100, height: 100 },
      tiles: { canvas: { width: 16, height: 16 } as HTMLCanvasElement, cols: 16, rows: 16 },
    }
    drawActionDirect(ctx, shape('rect', { fill: 1, fillMode: 'mosaic', mosaic: patch }))
    expect(calls).toEqual(['clip', 'drawImage', 'stroke'])
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 16, 16, 0, 0, 100, 100)
  })

  it('skips a live preview sample that is much smaller than the box it would fill', () => {
    const calls: string[] = []
    const ctx = makeShapeContext(calls)
    Object.assign(ctx, {
      clip: vi.fn(() => calls.push('clip')),
      drawImage: vi.fn(() => calls.push('drawImage')),
      imageSmoothingEnabled: true,
    })
    // A 6px sample stretched across 100px would be one flat colour, i.e. the old fill.
    const patch = {
      source: {} as HTMLCanvasElement,
      rect: { x: 0, y: 0, width: 6, height: 6 },
      preview: true as const,
      tiles: { canvas: { width: 1, height: 1 } as HTMLCanvasElement, cols: 1, rows: 1 },
    }
    drawActionDirect(ctx, shape('rect', { fill: 1, fillMode: 'mosaic', mosaic: patch }))
    expect(calls).toEqual(['clip', 'stroke'])
  })

  it('paints only the outline while the first mosaic sample is still pending', () => {
    const calls: string[] = []
    drawActionDirect(makeShapeContext(calls), shape('rect', { fill: 1, fillMode: 'mosaic' }))
    // A flat block here would flash the stroke colour at the start of every drag.
    expect(calls).toEqual(['stroke'])
  })

  it('keeps a hairline on a borderless mosaic block until its first sample lands', () => {
    const calls: string[] = []
    drawActionDirect(makeShapeContext(calls), shape('rect', { fill: 1, fillMode: 'mosaic', borderless: true }))
    expect(calls).toEqual(['stroke'])
  })

  it('ignores the fill flag on tools that cannot be filled', () => {
    const calls: string[] = []
    const ctx = makeShapeContext(calls)
    Object.assign(ctx, { moveTo: vi.fn(), lineTo: vi.fn() })
    drawActionDirect(ctx, { ...shape('rect', { fill: 1 }), tool: 'line' })
    expect(calls).toEqual(['stroke'])
  })
})
