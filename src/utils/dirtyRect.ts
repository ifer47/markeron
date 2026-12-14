/** Device-pixel rectangle aligned to integer bitmap coordinates. */
export interface PixelRect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Convert CSS-space bounds plus padding into an integer device-pixel rectangle
 * clamped to `[0, canvasW] × [0, canvasH]`. Returns `null` when empty or invalid.
 */
export function cssBoundsToPixelRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  padCss: number,
  dpr: number,
  canvasW: number,
  canvasH: number,
): PixelRect | null {
  if (!(canvasW > 0) || !(canvasH > 0) || !(dpr > 0)) return null
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2) ||
    !Number.isFinite(padCss)
  ) {
    return null
  }
  const pad = Math.max(0, padCss)
  const minX = Math.min(x1, x2) - pad
  const minY = Math.min(y1, y2) - pad
  const maxX = Math.max(x1, x2) + pad
  const maxY = Math.max(y1, y2) + pad
  const x = Math.max(0, Math.floor(minX * dpr))
  const y = Math.max(0, Math.floor(minY * dpr))
  const right = Math.min(canvasW, Math.ceil(maxX * dpr))
  const bottom = Math.min(canvasH, Math.ceil(maxY * dpr))
  const w = right - x
  const h = bottom - y
  if (w <= 0 || h <= 0) return null
  return { x, y, w, h }
}

/** Tight device-pixel bounds covering a list of stylus nodes (with per-node radius). */
export function stylusNodesPixelRect(
  nodes: readonly { x: number; y: number; r: number }[],
  dpr: number,
  canvasW: number,
  canvasH: number,
  aaPadCss = 4,
): PixelRect | null {
  if (nodes.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    const r = Math.max(0, n.r)
    if (n.x - r < minX) minX = n.x - r
    if (n.y - r < minY) minY = n.y - r
    if (n.x + r > maxX) maxX = n.x + r
    if (n.y + r > maxY) maxY = n.y + r
  }
  return cssBoundsToPixelRect(minX, minY, maxX, maxY, aaPadCss, dpr, canvasW, canvasH)
}

/** Smallest device-pixel rectangle covering both `a` and `b`. */
export function unionPixelRect(a: PixelRect | null, b: PixelRect | null): PixelRect | null {
  if (!a) return b
  if (!b) return a
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  const right = Math.max(a.x + a.w, b.x + b.w)
  const bottom = Math.max(a.y + a.h, b.y + b.h)
  return { x, y, w: right - x, h: bottom - y }
}
