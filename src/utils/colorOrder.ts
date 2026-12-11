import { COLOR_PALETTE } from '../constants/colors'

/**
 * User-defined order of the preset swatches (issue #113).
 *
 * The order only permutes `COLOR_PALETTE`: unknown or duplicate entries are
 * dropped and presets missing from the saved list are appended after the saved
 * entries, so an old or hand-edited config always yields the full palette.
 */
export function normalizeColorOrder(order?: readonly unknown[] | null): string[] {
  const result: string[] = []
  if (Array.isArray(order)) {
    for (const entry of order) {
      if (typeof entry !== 'string') continue
      const color = entry.trim().toUpperCase()
      if (COLOR_PALETTE.includes(color) && !result.includes(color)) result.push(color)
    }
  }
  for (const color of COLOR_PALETTE) {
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
