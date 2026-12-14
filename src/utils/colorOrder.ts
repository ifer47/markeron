import { COLOR_PALETTE } from '../constants/colors'

export const MAX_RECENT_COLORS = 8

const HEX_COLOR_RE = /^#[0-9A-F]{6}$/

/** Normalize a 6-digit hex color string to uppercase `#RRGGBB`, or null when invalid. */
export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const color = value.trim().toUpperCase()
  return HEX_COLOR_RE.test(color) ? color : null
}

/**
 * User-defined 8-swatch palette for the toolbar and Q / E cycling (issues #113, #117).
 *
 * Accepts any valid unique `#RRGGBB` colors (up to `COLOR_PALETTE.length`). Invalid or
 * duplicate entries are dropped, and missing slots are filled with unused built-in presets
 * so an old or hand-edited config always yields a full 8-swatch palette.
 */
export function normalizeColorOrder(order?: readonly unknown[] | null): string[] {
  const result: string[] = []
  if (Array.isArray(order)) {
    for (const entry of order) {
      const color = normalizeHexColor(entry)
      if (color && !result.includes(color)) {
        result.push(color)
        if (result.length === COLOR_PALETTE.length) break
      }
    }
  }
  for (const color of COLOR_PALETTE) {
    if (result.length >= COLOR_PALETTE.length) break
    if (!result.includes(color)) result.push(color)
  }
  return result
}

/** Ordered swatches for the toolbar and Q / E cycling. */
export function resolveColorPalette(general?: { colorOrder?: readonly unknown[] | null }): string[] {
  return normalizeColorOrder(general?.colorOrder)
}

export function isDefaultColorOrder(order: readonly string[]): boolean {
  const normalized = normalizeColorOrder(order)
  return normalized.every((color, index) => color === COLOR_PALETTE[index])
}

/** Move the swatch at `from` to `to`; out-of-range indices return an unchanged copy. */
export function moveColor(order: readonly string[], from: number, to: number): string[] {
  const next = [...order]
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next
  const [color] = next.splice(from, 1)
  next.splice(to, 0, color)
  return next
}

/**
 * Replace the swatch at `slotIndex` with `color`, keeping all 8 swatches unique.
 * If `color` already lives in another slot, swap the two slots instead of duplicating.
 */
export function replacePaletteColor(palette: readonly string[], slotIndex: number, color: string): string[] {
  const next = normalizeColorOrder(palette)
  const normalized = normalizeHexColor(color)
  if (!normalized || slotIndex < 0 || slotIndex >= next.length) return next
  if (next[slotIndex] === normalized) return next
  const existingIndex = next.indexOf(normalized)
  if (existingIndex !== -1) {
    const previous = next[slotIndex]
    next[slotIndex] = normalized
    next[existingIndex] = previous
    return next
  }
  next[slotIndex] = normalized
  return next
}

/** Most recently confirmed custom colors (unique uppercase `#RRGGBB`, newest first, max 8). */
export function normalizeRecentColors(recent?: readonly unknown[] | null): string[] {
  const result: string[] = []
  if (Array.isArray(recent)) {
    for (const entry of recent) {
      const color = normalizeHexColor(entry)
      if (color && !result.includes(color)) {
        result.push(color)
        if (result.length === MAX_RECENT_COLORS) break
      }
    }
  }
  return result
}

export function resolveRecentColors(general?: { recentColors?: readonly unknown[] | null }): string[] {
  return normalizeRecentColors(general?.recentColors)
}

/** Insert or move `color` to the front of the recent custom color history (deduped, max 8). */
export function pushRecentColor(recent: readonly string[], color: string): string[] {
  const normalized = normalizeHexColor(color)
  const base = normalizeRecentColors(recent)
  if (!normalized) return base
  return [normalized, ...base.filter((entry) => entry !== normalized)].slice(0, MAX_RECENT_COLORS)
}

/** Index of the slot whose center is closest to `x` (drag-to-reorder drop target). */
export function nearestSlotIndex(centers: readonly number[], x: number): number {
  let best = -1
  let bestDistance = Infinity
  centers.forEach((center, index) => {
    const distance = Math.abs(center - x)
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  })
  return best
}

/**
 * Next swatch for Q (-1) / E (+1), wrapping at both ends.
 * A color outside the palette (custom picker) restarts at the first swatch.
 */
export function stepPaletteColor(palette: readonly string[], current: string, direction: number): string {
  if (palette.length === 0) return current
  const idx = palette.indexOf(current.toUpperCase())
  if (idx === -1) return palette[0]
  const step = direction < 0 ? -1 : 1
  return palette[(idx + step + palette.length) % palette.length]
}
