import { describe, expect, it } from 'vitest'
import {
  MOSAIC_PREVIEW_MAX_STRETCH,
  MOSAIC_TILE_MAX_PX,
  MOSAIC_TILE_MIN_PX,
  mosaicGrid,
  mosaicPreviewCovers,
  mosaicTileSize,
  shapeSampleRect,
} from './mosaic'
import type { DrawAction } from '../composables/drawingTypes'

function shape(overrides: Partial<DrawAction> = {}): DrawAction {
  return {
    tool: 'rect',
    color: '#FF0000',
    lineWidth: 2,
    opacity: 1,
    points: [
      { x: 10, y: 20 },
      { x: 110, y: 60 },
    ],
    ...overrides,
  }
}

describe('mosaicTileSize', () => {
  it('follows the short side so the grain grows with the block', () => {
    // 120 / 16 = 7.5px, just above the floor.
    expect(mosaicTileSize(480, 120)).toBe(7.5)
    // 480 / 16 = 30px, above the ceiling.
    expect(mosaicTileSize(480, 480)).toBe(MOSAIC_TILE_MAX_PX)
    // 1200 / 16 = 75px, far above the ceiling.
    expect(mosaicTileSize(2400, 1200)).toBe(MOSAIC_TILE_MAX_PX)
  })

  it('keeps a small mask fine enough to still read as a mosaic', () => {
    const tile = mosaicTileSize(200, 40)
    // A 40px-tall strip falls back to the 6px floor: 33x7 cells, not a few fat rows.
    expect(tile).toBe(MOSAIC_TILE_MIN_PX)
    expect(mosaicGrid(200, 40, tile)).toEqual({ cols: 33, rows: 7 })
  })

  it('picks the short side regardless of dragging direction', () => {
    expect(mosaicTileSize(-480, 240)).toBe(mosaicTileSize(480, -240))
  })

  it('falls back to the floor for a degenerate shape', () => {
    expect(mosaicTileSize(0, 300)).toBe(MOSAIC_TILE_MIN_PX)
    expect(mosaicTileSize(Number.NaN, 300)).toBe(MOSAIC_TILE_MIN_PX)
  })

  it('scales tile size across fine, medium, and coarse grain presets', () => {
    const fine = mosaicTileSize(240, 200, 'fine')
    const medium = mosaicTileSize(240, 200, 'medium')
    const coarse = mosaicTileSize(240, 200, 'coarse')
    expect(fine).toBeLessThan(medium)
    expect(medium).toBeLessThan(coarse)
  })
})

describe('mosaicGrid', () => {
  it('counts one cell per tile', () => {
    expect(mosaicGrid(240, 120, 12)).toEqual({ cols: 20, rows: 10 })
  })

  it('keeps at least one cell and survives a zero tile', () => {
    expect(mosaicGrid(3, 3, 24)).toEqual({ cols: 1, rows: 1 })
    // A zero / invalid tile falls back to the floor.
    expect(mosaicGrid(240, 120, 0)).toEqual({
      cols: Math.round(240 / MOSAIC_TILE_MIN_PX),
      rows: Math.round(120 / MOSAIC_TILE_MIN_PX),
    })
  })
})

describe('mosaicPreviewCovers', () => {
  it('rejects a sample taken from a much smaller box', () => {
    expect(mosaicPreviewCovers({ x: 0, y: 0, width: 6, height: 6 }, 100, 100)).toBe(false)
  })

  it('accepts a sample within the stretch tolerance', () => {
    const limit = MOSAIC_PREVIEW_MAX_STRETCH
    expect(mosaicPreviewCovers({ x: 0, y: 0, width: 100, height: 100 }, 100 * limit, 100)).toBe(true)
    expect(mosaicPreviewCovers({ x: 0, y: 0, width: 100, height: 100 }, 100 * limit + 1, 100)).toBe(false)
  })

  it('rejects a degenerate patch', () => {
    expect(mosaicPreviewCovers({ x: 0, y: 0, width: 0, height: 50 }, 10, 10)).toBe(false)
  })
})

describe('shapeSampleRect', () => {
  it('normalizes a drag in any direction to a positive box', () => {
    expect(
      shapeSampleRect(
        shape({
          points: [
            { x: 110, y: 60 },
            { x: 10, y: 20 },
          ],
        }),
      ),
    ).toEqual({
      x: 10,
      y: 20,
      width: 100,
      height: 40,
    })
  })

  it('samples ellipses the same way', () => {
    expect(shapeSampleRect(shape({ tool: 'ellipse' }))).toEqual({ x: 10, y: 20, width: 100, height: 40 })
  })

  it('returns null for shapes without a fillable interior or without area', () => {
    expect(shapeSampleRect(shape({ tool: 'pen' }))).toBeNull()
    expect(
      shapeSampleRect(
        shape({
          points: [
            { x: 10, y: 10 },
            { x: 10, y: 40 },
          ],
        }),
      ),
    ).toBeNull()
    expect(shapeSampleRect(shape({ points: [{ x: 10, y: 10 }] }))).toBeNull()
  })
})
