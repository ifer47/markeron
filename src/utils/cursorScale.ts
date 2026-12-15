import type { Tool } from '../composables/drawingTypes'
import type { CrosshairCursorStyle } from './crosshairCursor'
import type { PenCursorStyle } from './penCursor'

/** Size presets for the custom drawing cursor, in percent of the built-in glyph size. */
export const CURSOR_SCALE_OPTIONS = [100, 125, 150, 200] as const
export type CursorScalePercent = (typeof CURSOR_SCALE_OPTIONS)[number]
export const DEFAULT_CURSOR_SCALE: CursorScalePercent = 100

/** Snap any stored value to the nearest preset; non-numbers fall back to 100%. */
export function normalizeCursorScale(value: unknown): CursorScalePercent {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_CURSOR_SCALE
  let best: CursorScalePercent = DEFAULT_CURSOR_SCALE
  for (const option of CURSOR_SCALE_OPTIONS) {
    if (Math.abs(option - value) < Math.abs(best - value)) best = option
  }
  return best
}

export function resolveCursorScale(general?: { cursorScale?: number }): CursorScalePercent {
  return normalizeCursorScale(general?.cursorScale)
}

/** Glyph box at 100%, in CSS pixels. */
export const CURSOR_GLYPH_SIZE = {
  pen: 32,
  highlighter: 32,
  crosshair: 28,
  dot: 16,
  select: 28,
} as const

export type CursorGlyph = keyof typeof CURSOR_GLYPH_SIZE

/** Which custom glyph a tool shows. The eraser is sized by its erase diameter instead. */
export function cursorGlyph(
  tool: Tool,
  penStyle: PenCursorStyle,
  crosshairStyle: CrosshairCursorStyle,
): CursorGlyph | 'eraser' {
  if (tool === 'select') return 'select'
  if (tool === 'pen') return penStyle === 'dot' ? 'dot' : 'pen'
  if (tool === 'highlighter') return 'highlighter'
  if (tool === 'eraser') return 'eraser'
  return crosshairStyle === 'dot' ? 'dot' : 'crosshair'
}

/** Pointer hotspot inside each glyph at 100%, in CSS pixels. */
const BASE_HOTSPOT: Record<CursorGlyph, { x: number; y: number }> = {
  // SVG viewBox 0 0 1024 1024, pen tip at ~(388, 846) → 32px box: (12, 26).
  pen: { x: 12, y: 26 },
  // Highlighter tip at ~(150, 850) in 1024 space.
  highlighter: { x: 5, y: 27 },
  crosshair: { x: 14, y: 14 },
  dot: { x: 8, y: 8 },
  // Select arrow tip at (3, 2) in 28×28 viewBox.
  select: { x: 3, y: 2 },
}

export function cursorGlyphSize(glyph: CursorGlyph, scale: CursorScalePercent): number {
  return (CURSOR_GLYPH_SIZE[glyph] * scale) / 100
}

/** Drop shadow of the pen / highlighter / select glyphs at 100%: offset x, offset y, blur, in CSS pixels. */
const BASE_DROP_SHADOW: Partial<Record<CursorGlyph, [number, number, number]>> = {
  pen: [2, 4, 6],
  highlighter: [1, 2, 3],
  select: [1, 2, 3],
}

/** CSS `filter` for the glyph, with the shadow offset and blur scaled like the glyph. */
export function cursorDropShadowFilter(glyph: CursorGlyph, scale: CursorScalePercent): string | undefined {
  const base = BASE_DROP_SHADOW[glyph]
  if (!base) return undefined
  const [x, y, blur] = base.map((v) => (v * scale) / 100)
  return `drop-shadow(${x}px ${y}px ${blur}px rgba(0, 0, 0, 0.3))`
}

/** Hotspot scaled with the glyph so the drawn point stays under the visible tip. */
export function cursorHotspot(glyph: CursorGlyph, scale: CursorScalePercent): { x: number; y: number } {
  const base = BASE_HOTSPOT[glyph]
  return { x: (base.x * scale) / 100, y: (base.y * scale) / 100 }
}
