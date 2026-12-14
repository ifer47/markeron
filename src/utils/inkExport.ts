import type { DrawAction } from '../composables/drawingTypes'
import { cssBoundsToPixelRect, unionPixelRect, type PixelRect } from './dirtyRect'

export interface AlphaBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * Find the tight pixel bounding box of all non-transparent pixels in an RGBA buffer.
 * Returns null when every pixel has alpha === 0.
 */
export function findAlphaBounds(data: Uint8ClampedArray, width: number, height: number): AlphaBounds | null {
  if (width < 1 || height < 1 || data.length < width * height * 4) return null
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  const rowStride = width * 4
  for (let y = 0; y < height; y++) {
    const row = y * rowStride
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3]! === 0) continue
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
  }
  if (maxX < 0 || maxY < 0) return null
  return { minX, minY, maxX, maxY }
}

/**
 * Copy a sub-rectangle out of an RGBA buffer without issuing a second `getImageData`.
 * Returns the original buffer when the requested rect covers the entire image.
 */
export function cropRgbaSubrect(
  data: Uint8ClampedArray,
  srcWidth: number,
  x: number,
  y: number,
  w: number,
  h: number,
): Uint8ClampedArray {
  if (x === 0 && y === 0 && w === srcWidth && h * srcWidth * 4 === data.length) {
    return data
  }
  const out = new Uint8ClampedArray(w * h * 4)
  const srcStride = srcWidth * 4
  const dstStride = w * 4
  const xBytes = x * 4
  for (let row = 0; row < h; row++) {
    const srcStart = (y + row) * srcStride + xBytes
    out.set(data.subarray(srcStart, srcStart + dstStride), row * dstStride)
  }
  return out
}

/**
 * Generous CSS-pixel safety pad added around an action's bbox when scoping
 * `exportCaptureInkLayer` readback, covering arrowheads, brush pressure swells,
 * drop shadows, text descenders/outlines, and antialiasing.
 */
export function exportActionExtraPad(action: Pick<DrawAction, 'tool' | 'lineWidth' | 'fontSize'>): number {
  switch (action.tool) {
    case 'arrow':
      return Math.max(24, action.lineWidth * 3)
    case 'text':
      return Math.max(24, (action.fontSize ?? 24) * 0.6)
    case 'stamp':
      return Math.max(24, (action.fontSize ?? 24) * 0.5)
    default:
      return Math.max(16, action.lineWidth * 1.5)
  }
}

/**
 * Compute the minimal pixel rect on `historyCanvas` that safely contains all
 * committed actions. Returns:
 * - `'full'` if any action lacks a bbox (must read the full canvas),
 * - `null` if all actions lie completely outside the canvas bounds,
 * - a clamped `PixelRect` otherwise.
 */
export function computeHistoryExportRect(
  history: readonly DrawAction[],
  resolveBbox: (action: DrawAction) => DrawAction['bbox'],
  dpr: number,
  canvasWidth: number,
  canvasHeight: number,
): PixelRect | null | 'full' {
  if (history.length === 0 || canvasWidth < 1 || canvasHeight < 1 || !(dpr > 0)) return null
  let union: PixelRect | null = null
  for (let i = 0; i < history.length; i++) {
    const action = history[i]
    // Unmeasured text falls back to a 200px placeholder width in computeTextBbox; read full canvas.
    if (action.tool === 'text' && action.textWidth == null) return 'full'
    const bbox = resolveBbox(action)
    if (!bbox) return 'full'
    const rect = cssBoundsToPixelRect(
      bbox.x1,
      bbox.y1,
      bbox.x2,
      bbox.y2,
      exportActionExtraPad(action),
      dpr,
      canvasWidth,
      canvasHeight,
    )
    union = unionPixelRect(union, rect)
  }
  return union
}
