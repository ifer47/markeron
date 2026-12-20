import { describe, expect, it, vi } from 'vitest'
import {
  WHITEBOARD_DOT_RADIUS,
  WHITEBOARD_DOT_SPACING,
  paintWhiteboardFill,
  resolveWhiteboardBackground,
  resolveWhiteboardPattern,
  whiteboardBackgroundColor,
  whiteboardDotOffsets,
  whiteboardDotTileSvg,
  whiteboardFill,
  whiteboardGridAxis,
  whiteboardGridOrigin,
  whiteboardGridStyle,
} from './whiteboardBackground'

function fakeSurface() {
  const fills: string[] = []
  const surface = {
    fillStyle: '' as string | CanvasGradient | CanvasPattern,
    fillRect: vi.fn(() => fills.push(`rect:${String(surface.fillStyle)}`)),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(() => fills.push(`path:${String(surface.fillStyle)}`)),
  }
  return { surface, fills }
}

describe('whiteboardBackground', () => {
  it('defaults to white', () => {
    expect(resolveWhiteboardBackground()).toBe('white')
  })

  it('reads explicit whiteboardBackground', () => {
    expect(resolveWhiteboardBackground({ whiteboardBackground: 'black' })).toBe('black')
    expect(resolveWhiteboardBackground({ whiteboardBackground: 'white' })).toBe('white')
  })

  it('maps backgrounds to solid colors', () => {
    expect(whiteboardBackgroundColor('white')).toBe('#FFFFFF')
    expect(whiteboardBackgroundColor('black')).toBe('#000000')
  })
})

describe('whiteboard pattern', () => {
  it('defaults to a plain board', () => {
    expect(resolveWhiteboardPattern()).toBe('none')
    expect(resolveWhiteboardPattern({})).toBe('none')
  })

  it('reads the dots pattern and ignores unknown values', () => {
    expect(resolveWhiteboardPattern({ whiteboardPattern: 'dots' })).toBe('dots')
    expect(resolveWhiteboardPattern({ whiteboardPattern: 'grid' as never })).toBe('none')
  })

  it('keeps the board color and adds dots only for the dots pattern', () => {
    expect(whiteboardFill('white', 'none')).toEqual({ color: '#FFFFFF', dotColor: null, dotOrigin: null })
    expect(whiteboardFill('black', 'none')).toEqual({ color: '#000000', dotColor: null, dotOrigin: null })
    expect(whiteboardFill('white', 'dots').color).toBe('#FFFFFF')
    expect(whiteboardFill('black', 'dots').color).toBe('#000000')
  })

  it('picks a dot color that differs from the board on both backgrounds', () => {
    const onWhite = whiteboardFill('white', 'dots').dotColor
    const onBlack = whiteboardFill('black', 'dots').dotColor
    expect(onWhite).toMatch(/^#[0-9A-F]{6}$/)
    expect(onBlack).toMatch(/^#[0-9A-F]{6}$/)
    expect(onWhite).not.toBe('#FFFFFF')
    expect(onBlack).not.toBe('#000000')
    expect(onWhite).not.toBe(onBlack)
  })

  const fullHd = { width: 1920, height: 1080, dpr: 1 }

  it('has no grid layer style for a plain board', () => {
    expect(whiteboardGridStyle(whiteboardFill('white', 'none'), fullHd)).toBeNull()
    expect(whiteboardGridStyle(whiteboardFill('black', 'none'), fullHd)).toBeNull()
  })

  it('has no grid layer style until the surface is measured, or when no cell fits', () => {
    const fill = whiteboardFill('white', 'dots')
    expect(whiteboardGridStyle(fill, null)).toBeNull()
    expect(whiteboardGridStyle(fill, { width: 1920, height: 20, dpr: 1 })).toBeNull()
    expect(whiteboardGridStyle(fill, { width: 0, height: 1080, dpr: 1 })).toBeNull()
  })

  it('draws the live dot as the same circle the exports paint', () => {
    const svg = whiteboardDotTileSvg('#C4C9D2')
    const size = String(WHITEBOARD_DOT_SPACING)
    expect(svg).toContain(`width="${size}" height="${size}"`)
    // Centred in the tile, with the exported radius: screen and export stay the same shape.
    expect(svg).toContain(
      `<circle cx="${WHITEBOARD_DOT_SPACING / 2}" cy="${WHITEBOARD_DOT_SPACING / 2}" r="${WHITEBOARD_DOT_RADIUS}" fill="#C4C9D2"/>`,
    )
    expect(whiteboardDotOffsets(WHITEBOARD_DOT_SPACING, 1)).toEqual([WHITEBOARD_DOT_SPACING / 2])
  })

  it('tiles the dot image from the top-left corner without touching the board color', () => {
    const fill = whiteboardFill('black', 'dots')
    const style = whiteboardGridStyle(fill, fullHd)!
    expect(style.backgroundColor).toBeUndefined()
    expect(style.backgroundSize).toBe(`${WHITEBOARD_DOT_SPACING}px ${WHITEBOARD_DOT_SPACING}px`)
    expect(style.backgroundPosition).toBe('0 0')
    expect(style.backgroundRepeat).toBe('repeat')
  })

  it('embeds the tile as an escaped data URL that decodes back to the SVG', () => {
    const fill = whiteboardFill('white', 'dots')
    const image = whiteboardGridStyle(fill, fullHd)!.backgroundImage
    const match = /^url\("data:image\/svg\+xml,([^"]*)"\)$/.exec(image)
    expect(match).not.toBeNull()
    // A raw `#` would end the URL at the color, and a raw quote would end the `url()`.
    expect(match![1]).not.toMatch(/[#"<> ]/)
    expect(decodeURIComponent(match![1])).toBe(whiteboardDotTileSvg(fill.dotColor!))
  })

  it('centres dots in each tile and scales the lattice with the device pixel ratio', () => {
    expect(whiteboardDotOffsets(WHITEBOARD_DOT_SPACING * 3, 1)).toEqual([12, 36, 60])
    expect(whiteboardDotOffsets(WHITEBOARD_DOT_SPACING * 4, 2)).toEqual([24, 72])
    expect(whiteboardDotOffsets(WHITEBOARD_DOT_SPACING * 2 * 1.5, 1.5)).toEqual([18, 54])
  })

  it('keeps the lattice where it was when the surface is a whole number of cells', () => {
    expect(whiteboardGridAxis(1920, 1)).toEqual({ origin: 0, count: 80, step: 24 })
    expect(whiteboardGridAxis(3840, 2)).toEqual({ origin: 0, count: 80, step: 48 })
  })

  it('splits the leftover between both edges instead of leaving it all on one side', () => {
    // 2560 = 106 cells + 16px: 8px before the first cell, 8px after the last.
    const wide = whiteboardGridAxis(2560, 1)
    expect(wide).toEqual({ origin: 8, count: 106, step: 24 })
    const dots = whiteboardDotOffsets(2560, 1)
    expect(dots[0]).toBe(20)
    expect(2560 - dots[dots.length - 1]).toBe(20)

    // 1366 = 56 cells + 22px: the old corner-anchored lattice left 34px on the right.
    const laptop = whiteboardDotOffsets(1366, 1)
    expect(laptop[0]).toBe(23)
    expect(1366 - laptop[laptop.length - 1]).toBe(23)
  })

  it('draws whole dots only, at least half a cell from every edge', () => {
    for (const [length, dpr] of [
      [1366, 1],
      [1707, 1],
      [2561, 1.5],
      [3413, 1.25],
      [47, 1],
    ]) {
      const dots = whiteboardDotOffsets(length, dpr)
      const half = (WHITEBOARD_DOT_SPACING * dpr) / 2
      expect(dots.length).toBeGreaterThan(0)
      expect(dots[0]).toBeGreaterThanOrEqual(half)
      expect(length - dots[dots.length - 1]).toBeGreaterThanOrEqual(half - 0.5)
      // Balanced to the device pixel the origin is snapped to.
      expect(Math.abs(dots[0] - (length - dots[dots.length - 1]))).toBeLessThanOrEqual(1)
    }
    expect(whiteboardDotOffsets(23, 1)).toEqual([])
  })

  it('keeps centred dots on whole device pixels at fractional scale factors', () => {
    // 1707 CSS px at 150% is a 2561px canvas: 71 cells of 36px and a 5px leftover.
    expect(whiteboardGridAxis(2561, 1.5)).toEqual({ origin: 2, count: 71, step: 36 })
    for (const dot of whiteboardDotOffsets(2561, 1.5)) expect(Number.isInteger(dot)).toBe(true)
  })

  it('does not lose a column to the rounding of the canvas size', () => {
    // 1920 CSS px at a 133.334% scale: the canvas rounds to 2560px, 0.01px short of 80 cells.
    const axis = whiteboardGridAxis(2560, 1.33334)
    expect(axis.count).toBe(80)
    expect(axis.origin).toBe(0)
  })

  it('places the live layer on exactly the cells the export paints', () => {
    const fill = whiteboardFill('white', 'dots')
    for (const surface of [
      { width: 2560, height: 1440, dpr: 1 },
      { width: 1366, height: 768, dpr: 1 },
      { width: 2561, height: 1440, dpr: 1.5 },
      { width: 3413, height: 1920, dpr: 1.25 },
    ]) {
      const style = whiteboardGridStyle(fill, surface)!
      const xs = whiteboardDotOffsets(surface.width, surface.dpr)
      const ys = whiteboardDotOffsets(surface.height, surface.dpr)
      // First live dot = layer origin + half a tile, in CSS pixels; scale it to the canvas.
      const half = WHITEBOARD_DOT_SPACING / 2
      expect((parseFloat(style.left) + half) * surface.dpr).toBeCloseTo(xs[0], 2)
      expect((parseFloat(style.top) + half) * surface.dpr).toBeCloseTo(ys[0], 2)
      expect(style.width).toBe(`${xs.length * WHITEBOARD_DOT_SPACING}px`)
      expect(style.height).toBe(`${ys.length * WHITEBOARD_DOT_SPACING}px`)
    }
    expect(whiteboardGridStyle(fill, { width: 2560, height: 1440, dpr: 1 })).toMatchObject({ left: '8px', top: '0px' })
  })

  it('returns no dots for empty or invalid sizes and falls back to 1x for a bad ratio', () => {
    expect(whiteboardDotOffsets(0, 1)).toEqual([])
    expect(whiteboardDotOffsets(-5, 1)).toEqual([])
    expect(whiteboardDotOffsets(Number.NaN, 1)).toEqual([])
    expect(whiteboardDotOffsets(48, 0)).toEqual([12, 36])
    expect(whiteboardDotOffsets(48, Number.NaN)).toEqual([12, 36])
  })

  it('bakes a plain fill as one solid rectangle', () => {
    const { surface, fills } = fakeSurface()
    paintWhiteboardFill(surface, whiteboardFill('black', 'none'), 96, 48, 1)
    expect(surface.fillRect).toHaveBeenCalledWith(0, 0, 96, 48)
    expect(surface.arc).not.toHaveBeenCalled()
    expect(fills).toEqual(['rect:#000000'])
  })

  it('bakes the dot grid over the board color in a single path', () => {
    const { surface, fills } = fakeSurface()
    const fill = whiteboardFill('white', 'dots')
    paintWhiteboardFill(surface, fill, 96, 48, 2)
    // 96x48 device px at 2x = 48x24 CSS px: two columns, one row.
    expect(surface.arc.mock.calls).toEqual([
      [24, 24, WHITEBOARD_DOT_RADIUS * 2, 0, Math.PI * 2],
      [72, 24, WHITEBOARD_DOT_RADIUS * 2, 0, Math.PI * 2],
    ])
    expect(surface.fill).toHaveBeenCalledTimes(1)
    // Board first, dots on top.
    expect(fills).toEqual(['rect:#FFFFFF', `path:${fill.dotColor}`])
  })

  it('centres the grid unless the fill pins its origin', () => {
    expect(whiteboardFill('white', 'dots').dotOrigin).toBeNull()
    expect(whiteboardFill('white', 'dots', { x: 8, y: 0 }).dotOrigin).toEqual({ x: 8, y: 0 })
    expect(whiteboardGridAxis(2560, 1, null)).toEqual(whiteboardGridAxis(2560, 1))
    expect(whiteboardGridAxis(2560, 1, Number.NaN)).toEqual(whiteboardGridAxis(2560, 1))
  })

  it('reports the centred origin of a surface in CSS pixels, which pins the grid in place', () => {
    expect(whiteboardGridOrigin({ width: 2560, height: 1440, dpr: 1 })).toEqual({ x: 8, y: 0 })
    expect(whiteboardGridOrigin({ width: 1920, height: 1080, dpr: 1 })).toEqual({ x: 0, y: 0 })
    // Pinning a surface to its own centred origin changes nothing, at any scale factor.
    for (const surface of [
      { width: 2560, height: 1440, dpr: 1 },
      { width: 2561, height: 1440, dpr: 1.5 },
      { width: 3413, height: 1920, dpr: 1.25 },
    ]) {
      const origin = whiteboardGridOrigin(surface)
      expect(whiteboardGridAxis(surface.width, surface.dpr, origin.x)).toEqual(
        whiteboardGridAxis(surface.width, surface.dpr),
      )
      expect(whiteboardGridAxis(surface.height, surface.dpr, origin.y)).toEqual(
        whiteboardGridAxis(surface.height, surface.dpr),
      )
    }
  })

  it('keeps pinned dots where the ink saw them when the surface changes size', () => {
    // Ink drawn against a 1920px board (origin 0), shown again on a 2560px one.
    const drawnOn = whiteboardDotOffsets(1920, 1)
    const pinned = whiteboardDotOffsets(2560, 1, whiteboardGridOrigin({ width: 1920, height: 1080, dpr: 1 }).x)
    expect(pinned.slice(0, drawnOn.length)).toEqual(drawnOn)
    // Centring the wider board instead would have moved every dot by 8px.
    expect(whiteboardDotOffsets(2560, 1)[0]).toBe(drawnOn[0] + 8)
    // The leftover goes to the far edge; the dots are still whole.
    expect(whiteboardGridAxis(2560, 1, 0)).toEqual({ origin: 0, count: 106, step: 24 })
    expect(whiteboardGridAxis(1920, 1, 8)).toEqual({ origin: 8, count: 79, step: 24 })
  })

  it('scales a pinned origin with the device pixel ratio and wraps it into the first cell', () => {
    expect(whiteboardGridAxis(2880, 1.5, 8)).toEqual({ origin: 12, count: 79, step: 36 })
    expect(whiteboardGridAxis(240, 1, 24)).toEqual({ origin: 0, count: 10, step: 24 })
    expect(whiteboardGridAxis(240, 1, -4)).toEqual({ origin: 20, count: 9, step: 24 })
    expect(whiteboardGridAxis(10, 1, 8).count).toBe(0)
  })

  it('places the live layer and the export on the pinned origin alike', () => {
    const fill = whiteboardFill('white', 'dots', { x: 0, y: 4 })
    const style = whiteboardGridStyle(fill, { width: 2560, height: 1440, dpr: 1 })!
    expect(style).toMatchObject({ left: '0px', top: '4px', width: '2544px', height: '1416px' })

    const { surface } = fakeSurface()
    paintWhiteboardFill(surface, whiteboardFill('white', 'dots', { x: 0, y: 4 }), 64, 30, 1)
    expect(surface.arc.mock.calls.map(([x, y]) => [x, y])).toEqual([
      [12, 16],
      [36, 16],
    ])
  })

  it('bakes the grid centred on a surface that is not a whole number of cells', () => {
    const { surface } = fakeSurface()
    paintWhiteboardFill(surface, whiteboardFill('white', 'dots'), 64, 30, 1)
    // 64px = 2 cells + 16px, 30px = 1 cell + 6px: half of each leftover comes first.
    expect(surface.fillRect).toHaveBeenCalledWith(0, 0, 64, 30)
    expect(surface.arc.mock.calls.map(([x, y]) => [x, y])).toEqual([
      [20, 15],
      [44, 15],
    ])
  })
})
