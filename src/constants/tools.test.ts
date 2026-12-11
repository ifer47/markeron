import { describe, it, expect } from 'vitest'
import {
  createDefaultLineWidths,
  DEFAULT_LINE_WIDTH,
  eraserLineWidth,
  ERASER_WIDTH_SCALE,
  highlighterLineWidth,
  HIGHLIGHTER_WIDTH_SCALE,
  isDashableTool,
  hasShapeBorder,
  isFilledShape,
  nextShapeFill,
  nextStrokeDashStyle,
  normalizeLineWidth,
  normalizeShapeFill,
  resolveLineWidths,
  shapeDashPattern,
  shapeFillAlpha,
  SHAPE_FILL_LEVELS,
  toolLineWidthGroup,
  textSizeForLineWidth,
  TEXT_SIZE_PRESETS,
  toStoredLineWidths,
  WIDTH_PRESET_STORAGE,
  WIDTH_PRESETS,
  WIDTH_PREVIEW_HEIGHTS,
} from './tools'

describe('line width helpers', () => {
  it('defaults every width group to the middle preset', () => {
    const widths = createDefaultLineWidths()
    for (const value of Object.values(widths)) {
      expect(value).toBe(DEFAULT_LINE_WIDTH)
    }
    expect(DEFAULT_LINE_WIDTH).toBe(3.25)
    expect(WIDTH_PRESETS).toEqual([1.15, 1.49, 1.93, 2.51, 3.25, 4.22, 5.47, 7.09, 9.2])
    expect(WIDTH_PRESET_STORAGE).toEqual([115, 149, 193, 251, 325, 422, 547, 709, 920])
  })

  it('maps stroke tools to shared group; others are separate', () => {
    expect(toolLineWidthGroup('select')).toBe('stroke')
    expect(toolLineWidthGroup('pen')).toBe('stroke')
    expect(toolLineWidthGroup('laser')).toBe('stroke')
    expect(toolLineWidthGroup('arrow')).toBe('stroke')
    expect(toolLineWidthGroup('rect')).toBe('stroke')
    expect(toolLineWidthGroup('highlighter')).toBe('highlighter')
    expect(toolLineWidthGroup('eraser')).toBe('eraser')
    expect(toolLineWidthGroup('text')).toBe('text')
    expect(toolLineWidthGroup('stamp')).toBe('text')
  })

  it('maps every width preset to its own text / stamp font size', () => {
    // Same ~1.17 geometric step as before, recentred so the middle (default) step is 16px.
    expect(TEXT_SIZE_PRESETS).toEqual([8.6, 10.1, 11.7, 13.7, 16, 18.7, 21.8, 25.5, 29.7])
    expect(TEXT_SIZE_PRESETS).toHaveLength(WIDTH_PRESETS.length)
    expect(WIDTH_PRESETS.map(textSizeForLineWidth)).toEqual(TEXT_SIZE_PRESETS)
    expect(new Set(TEXT_SIZE_PRESETS).size).toBe(TEXT_SIZE_PRESETS.length)
    expect(TEXT_SIZE_PRESETS[0]).toBe(8.6)
    expect(TEXT_SIZE_PRESETS[TEXT_SIZE_PRESETS.length - 1]).toBe(29.7)
    // The default (middle) line width maps to the previous smallest text size.
    expect(textSizeForLineWidth(DEFAULT_LINE_WIDTH)).toBe(16)
    // Non-preset / invalid widths snap to the nearest step instead of throwing.
    expect(textSizeForLineWidth(4)).toBe(18.7)
    expect(textSizeForLineWidth(0)).toBe(16)
    expect(textSizeForLineWidth(Number.NaN)).toBe(16)
  })

  it('spaces toolbar preview bars evenly so every step reads apart', () => {
    expect(WIDTH_PREVIEW_HEIGHTS).toHaveLength(WIDTH_PRESETS.length)
    expect(WIDTH_PREVIEW_HEIGHTS[0]).toBe(2)
    expect(WIDTH_PREVIEW_HEIGHTS[WIDTH_PREVIEW_HEIGHTS.length - 1]).toBe(10.8)
    const steps = WIDTH_PREVIEW_HEIGHTS.slice(1).map((h, i) => Number((h - WIDTH_PREVIEW_HEIGHTS[i]).toFixed(2)))
    // Constant 1.1px step: at 1.2x width the first two bars snapped to the same device pixel.
    expect(new Set(steps)).toEqual(new Set([1.1]))
    expect(WIDTH_PREVIEW_HEIGHTS.every((h, i) => i === 0 || h > WIDTH_PREVIEW_HEIGHTS[i - 1])).toBe(true)
  })

  it('scales lineWidth for eraser and highlighter', () => {
    expect(ERASER_WIDTH_SCALE).toBe(8)
    expect(HIGHLIGHTER_WIDTH_SCALE).toBe(7)
    expect(eraserLineWidth(3)).toBe(24)
    expect(highlighterLineWidth(3)).toBe(21)
  })

  it('normalizes line width to the nearest preset and migrates legacy/storage values', () => {
    expect([1, 2, 3, 5, 8].map(normalizeLineWidth)).toEqual([1.15, 1.93, 3.25, 5.47, 7.09])
    expect(WIDTH_PRESET_STORAGE.map(normalizeLineWidth)).toEqual(WIDTH_PRESETS)
    // The previous ladders (345/575 and 163/460/650) snap to the nearest new step.
    expect([345, 575].map(normalizeLineWidth)).toEqual([3.25, 5.47])
    expect([163, 230, 460, 650].map(normalizeLineWidth)).toEqual([1.49, 2.51, 4.22, 7.09])
    expect(normalizeLineWidth(2.5100000000000002)).toBe(2.51)
    expect(normalizeLineWidth(4)).toBe(4.22)
    expect(normalizeLineWidth('3')).toBe(DEFAULT_LINE_WIDTH)
    expect(normalizeLineWidth(0)).toBe(DEFAULT_LINE_WIDTH)
    expect(normalizeLineWidth(Number.NaN)).toBe(DEFAULT_LINE_WIDTH)
  })

  it('converts CSS-pixel widths to integer storage', () => {
    expect(toStoredLineWidths({ stroke: 1.15, highlighter: 2.51, eraser: 3.25, text: 5.47 })).toEqual({
      stroke: 115,
      highlighter: 251,
      eraser: 325,
      text: 547,
    })
    expect(toStoredLineWidths({ stroke: 9.2, highlighter: 8, eraser: 3, text: 1 })).toEqual({
      stroke: 920,
      highlighter: 709,
      eraser: 325,
      text: 115,
    })
    // Invalid widths fall back to the middle preset; valid ones snap to the nearest step.
    expect(toStoredLineWidths({ stroke: 4, highlighter: Number.NaN, eraser: 0, text: 99 })).toEqual({
      stroke: 422,
      highlighter: 325,
      eraser: 325,
      text: 920,
    })
  })

  it('resolves persisted line widths with fallbacks', () => {
    expect(resolveLineWidths()).toEqual(createDefaultLineWidths())
    expect(resolveLineWidths({ stroke: 8, eraser: 4 })).toEqual({
      stroke: 7.09,
      highlighter: DEFAULT_LINE_WIDTH,
      eraser: 4.22,
      text: DEFAULT_LINE_WIDTH,
    })
    expect(resolveLineWidths({ stroke: 575, eraser: 345 })).toEqual({
      stroke: 5.47,
      highlighter: DEFAULT_LINE_WIDTH,
      eraser: 3.25,
      text: DEFAULT_LINE_WIDTH,
    })
  })

  it('marks pen and geometric shapes as dashable', () => {
    expect(isDashableTool('pen')).toBe(true)
    expect(isDashableTool('line')).toBe(true)
    expect(isDashableTool('arrow')).toBe(true)
    expect(isDashableTool('rect')).toBe(true)
    expect(isDashableTool('ellipse')).toBe(true)
    expect(isDashableTool('highlighter')).toBe(false)
    expect(isDashableTool('laser')).toBe(false)
  })

  it('scales dash pattern with stroke width', () => {
    expect(shapeDashPattern(3)).toEqual([12, 9])
    expect(shapeDashPattern(0)).toEqual([4, 3])
    expect(shapeDashPattern(3, 'dotted')[0]).toBe(0.01)
    expect(shapeDashPattern(3, 'dotted')[1]).toBeGreaterThan(shapeDashPattern(3, 'dotted')[0])
  })

  it('cycles stroke dash styles forward and backward', () => {
    expect(nextStrokeDashStyle('solid', 1)).toBe('dashed')
    expect(nextStrokeDashStyle('dashed', 1)).toBe('dotted')
    expect(nextStrokeDashStyle('dotted', 1)).toBe('solid')
    expect(nextStrokeDashStyle('solid', -1)).toBe('dotted')
    expect(nextStrokeDashStyle('dotted', -1)).toBe('dashed')
    expect(nextStrokeDashStyle('dashed', -1)).toBe('solid')
  })
})

describe('shape fill levels', () => {
  it('has five steps from outline to solid', () => {
    expect(SHAPE_FILL_LEVELS).toEqual([0, 0.25, 0.5, 0.75, 1])
  })

  it('steps fill forward through every level and wraps back to outline', () => {
    const seen = [0]
    for (let i = 0; i < 5; i++) seen.push(nextShapeFill(seen[seen.length - 1], 1))
    expect(seen).toEqual([0, 0.25, 0.5, 0.75, 1, 0])
  })

  it('steps fill backward and wraps from outline to solid', () => {
    expect(nextShapeFill(0, -1)).toBe(1)
    expect(nextShapeFill(1, -1)).toBe(0.75)
    expect(nextShapeFill(0.25, -1)).toBe(0)
  })

  it('normalizes legacy and off-grid fills', () => {
    expect(normalizeShapeFill(true)).toBe(1)
    expect(normalizeShapeFill(undefined)).toBe(0)
    expect(normalizeShapeFill(false)).toBe(0)
    expect(normalizeShapeFill(-0.5)).toBe(0)
    expect(normalizeShapeFill(Number.NaN)).toBe(0)
    expect(normalizeShapeFill(0.3)).toBe(0.25)
    expect(normalizeShapeFill(5)).toBe(1)
    // An off-grid value still steps from its nearest level.
    expect(nextShapeFill(0.7, 1)).toBe(1)
  })

  it('only fills rect and ellipse', () => {
    expect(shapeFillAlpha({ tool: 'rect', fill: 0.5 })).toBe(0.5)
    expect(shapeFillAlpha({ tool: 'ellipse', fill: 1 })).toBe(1)
    expect(shapeFillAlpha({ tool: 'rect' })).toBe(0)
    expect(shapeFillAlpha({ tool: 'line', fill: 1 })).toBe(0)
    expect(isFilledShape({ tool: 'rect', fill: 0.25 })).toBe(true)
    expect(isFilledShape({ tool: 'rect' })).toBe(false)
    expect(isFilledShape({ tool: 'pen', fill: 1 })).toBe(false)
  })

  it('drops the border only on filled rect / ellipse', () => {
    expect(hasShapeBorder({ tool: 'rect', fill: 0.25, borderless: true })).toBe(false)
    expect(hasShapeBorder({ tool: 'ellipse', fill: 1, borderless: true })).toBe(false)
    expect(hasShapeBorder({ tool: 'rect', fill: 0.25 })).toBe(true)
    // An unfilled shape keeps its border, or it would be invisible.
    expect(hasShapeBorder({ tool: 'rect', borderless: true })).toBe(true)
    expect(hasShapeBorder({ tool: 'line', fill: 1, borderless: true })).toBe(true)
  })
})
