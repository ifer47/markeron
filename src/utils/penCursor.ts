export type PenCursorStyle = 'pen' | 'dot'

export function resolvePenCursorStyle(general?: { penCursorStyle?: PenCursorStyle }): PenCursorStyle {
  return general?.penCursorStyle === 'dot' ? 'dot' : 'pen'
}

/** Toggle pen ↔ dot (session shortcut: press 1 again while pen is selected). */
export function nextPenCursorStyle(style: PenCursorStyle): PenCursorStyle {
  return style === 'pen' ? 'dot' : 'pen'
}

/**
 * Clockwise rotation of the upright pen glyph around its tip, in degrees (0–359).
 * The pen SVG paths are pre-rotated so their axis is exactly vertical at 0°,
 * and the setting maps directly to SVG `rotate(angle 388 846)`.
 */
export const PEN_CURSOR_ROTATION_MIN = 0
export const PEN_CURSOR_ROTATION_MAX = 359
export const PEN_CURSOR_ROTATION_STEP = 1
export const DEFAULT_PEN_CURSOR_ROTATION = 32

/** Round to whole degrees and wrap into 0–359; invalid values fall back to the default. */
export function normalizePenCursorRotation(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_PEN_CURSOR_ROTATION
  return ((Math.round(value) % 360) + 360) % 360
}

export function resolvePenCursorRotation(general?: { penCursorRotation?: number }): number {
  return normalizePenCursorRotation(general?.penCursorRotation)
}
