import { describe, expect, it } from 'vitest'
import {
  cursorDropShadowFilter,
  cursorGlyph,
  cursorGlyphSize,
  cursorHotspot,
  normalizeCursorScale,
  resolveCursorScale,
} from './cursorScale'

describe('cursorScale', () => {
  it('defaults to 100% when the setting is missing or not a number', () => {
    expect(resolveCursorScale()).toBe(100)
    expect(resolveCursorScale({})).toBe(100)
    expect(normalizeCursorScale('150')).toBe(100)
    expect(normalizeCursorScale(Number.NaN)).toBe(100)
    expect(normalizeCursorScale(Number.POSITIVE_INFINITY)).toBe(100)
  })

  it('keeps presets and snaps other values to the nearest preset', () => {
    expect(resolveCursorScale({ cursorScale: 150 })).toBe(150)
    expect(normalizeCursorScale(130)).toBe(125)
    expect(normalizeCursorScale(180)).toBe(200)
    expect(normalizeCursorScale(10)).toBe(100)
    expect(normalizeCursorScale(900)).toBe(200)
  })

  it('picks the glyph the overlay renders for each tool', () => {
    expect(cursorGlyph('select', 'pen', 'crosshair')).toBe('select')
    expect(cursorGlyph('select', 'dot', 'dot')).toBe('select')
    expect(cursorGlyph('pen', 'pen', 'crosshair')).toBe('pen')
    expect(cursorGlyph('pen', 'dot', 'crosshair')).toBe('dot')
    expect(cursorGlyph('highlighter', 'dot', 'dot')).toBe('highlighter')
    expect(cursorGlyph('eraser', 'pen', 'crosshair')).toBe('eraser')
    expect(cursorGlyph('rect', 'pen', 'crosshair')).toBe('crosshair')
    expect(cursorGlyph('laser', 'pen', 'dot')).toBe('dot')
  })

  it('leaves glyph size and hotspot unchanged at 100%', () => {
    expect(cursorGlyphSize('pen', 100)).toBe(32)
    expect(cursorHotspot('pen', 100)).toEqual({ x: 12, y: 26 })
    expect(cursorHotspot('crosshair', 100)).toEqual({ x: 14, y: 14 })
    expect(cursorGlyphSize('select', 100)).toBe(28)
    expect(cursorHotspot('select', 100)).toEqual({ x: 3, y: 2 })
  })

  it('scales the hotspot with the glyph so the tip stays on the drawing point', () => {
    expect(cursorGlyphSize('pen', 200)).toBe(64)
    expect(cursorHotspot('pen', 200)).toEqual({ x: 24, y: 52 })
    expect(cursorGlyphSize('dot', 150)).toBe(24)
    expect(cursorHotspot('dot', 150)).toEqual({ x: 12, y: 12 })
    expect(cursorHotspot('highlighter', 125)).toEqual({ x: 6.25, y: 33.75 })
    expect(cursorGlyphSize('select', 150)).toBe(42)
    expect(cursorHotspot('select', 150)).toEqual({ x: 4.5, y: 3 })
  })

  it('keeps the original glyph shadows at 100%', () => {
    expect(cursorDropShadowFilter('pen', 100)).toBe('drop-shadow(2px 4px 6px rgba(0, 0, 0, 0.3))')
    expect(cursorDropShadowFilter('highlighter', 100)).toBe('drop-shadow(1px 2px 3px rgba(0, 0, 0, 0.3))')
    expect(cursorDropShadowFilter('select', 100)).toBe('drop-shadow(1px 2px 3px rgba(0, 0, 0, 0.3))')
  })

  it('scales shadow offset and blur with the glyph', () => {
    expect(cursorDropShadowFilter('pen', 200)).toBe('drop-shadow(4px 8px 12px rgba(0, 0, 0, 0.3))')
    expect(cursorDropShadowFilter('highlighter', 150)).toBe('drop-shadow(1.5px 3px 4.5px rgba(0, 0, 0, 0.3))')
    expect(cursorDropShadowFilter('select', 200)).toBe('drop-shadow(2px 4px 6px rgba(0, 0, 0, 0.3))')
  })

  it('adds no glyph shadow to the crosshair and dot cursors', () => {
    expect(cursorDropShadowFilter('crosshair', 200)).toBeUndefined()
    expect(cursorDropShadowFilter('dot', 200)).toBeUndefined()
  })
})
