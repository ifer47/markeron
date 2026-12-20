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
    expect(whiteboardFill('white', 'none')).toEqual({ color: '#FFFFFF', dotColor: null })
    expect(whiteboardFill('black', 'none')).toEqual({ color: '#000000', dotColor: null })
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

  it('has no grid layer style for a plain board', () => {
    expect(whiteboardGridStyle(whiteboardFill('white', 'none'))).toBeNull()
    expect(whiteboardGridStyle(whiteboardFill('black', 'none'))).toBeNull()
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
    const style = whiteboardGridStyle(fill)!
    expect(style.backgroundColor).toBeUndefined()
    expect(style.backgroundSize).toBe(`${WHITEBOARD_DOT_SPACING}px ${WHITEBOARD_DOT_SPACING}px`)
    expect(style.backgroundPosition).toBe('0 0')
    expect(style.backgroundRepeat).toBe('repeat')
  })

  it('embeds the tile as an escaped data URL that decodes back to the SVG', () => {
    const fill = whiteboardFill('white', 'dots')
    const image = whiteboardGridStyle(fill)!.backgroundImage
    const match = /^url\("data:image\/svg\+xml,([^"]*)"\)$/.exec(image)
    expect(match).not.toBeNull()
    // A raw `#` would end the URL at the color, and a raw quote would end the `url()`.
    expect(match![1]).not.toMatch(/[#"<> ]/)
    expect(decodeURIComponent(match![1])).toBe(whiteboardDotTileSvg(fill.dotColor!))
  })

  it('centres dots in each tile and scales the lattice with the device pixel ratio', () => {
    expect(whiteboardDotOffsets(WHITEBOARD_DOT_SPACING * 3, 1)).toEqual([12, 36, 60])
    expect(whiteboardDotOffsets(WHITEBOARD_DOT_SPACING * 3, 2)).toEqual([24, 72])
    expect(whiteboardDotOffsets(WHITEBOARD_DOT_SPACING * 2 * 1.5, 1.5)).toEqual([18, 54])
  })

  it('paints a dot that is only partly inside the surface', () => {
    // Centre at 12, radius 1.25: an 11px surface still shows its left edge.
    expect(whiteboardDotOffsets(11, 1)).toEqual([12])
    expect(whiteboardDotOffsets(12 - WHITEBOARD_DOT_RADIUS, 1)).toEqual([])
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
})
