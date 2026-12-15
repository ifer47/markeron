import type { DrawAction } from '../composables/drawingTypes'

/**
 * Mosaic fill (M) geometry.
 *
 * The desktop crop captured under a shape is down-sampled to one cell per tile and blown
 * back up with smoothing off, so the grain stays visible instead of melting into a flat
 * block once the shape gets large. Tile size follows the short side of the shape, which
 * is what keeps a big block readable as a mosaic.
 */
export const MOSAIC_TILE_MIN_PX = 6
export const MOSAIC_TILE_MAX_PX = 18
/** Cells across the short side of the shape. */
export const MOSAIC_TILES_PER_SHORT_SIDE = 16

export type MosaicGrain = 'fine' | 'medium' | 'coarse'

export const MOSAIC_GRAIN_PRESETS: readonly MosaicGrain[] = ['fine', 'medium', 'coarse']

const MOSAIC_GRAIN_PARAMS: Record<MosaicGrain, { min: number; max: number; perShortSide: number }> = {
  fine: { min: 4, max: 11, perShortSide: 26 },
  medium: { min: MOSAIC_TILE_MIN_PX, max: MOSAIC_TILE_MAX_PX, perShortSide: MOSAIC_TILES_PER_SHORT_SIDE },
  coarse: { min: 10, max: 28, perShortSide: 10 },
}

export interface MosaicRect {
  x: number
  y: number
  width: number
  height: number
}

/** Tile size in CSS px for a shape of `width` × `height` at `grain`. */
export function mosaicTileSize(width: number, height: number, grain: MosaicGrain = 'medium'): number {
  const params = MOSAIC_GRAIN_PARAMS[grain] ?? MOSAIC_GRAIN_PARAMS.medium
  const shortSide = Math.min(Math.abs(width), Math.abs(height))
  if (!Number.isFinite(shortSide) || shortSide <= 0) return params.min
  const tile = shortSide / params.perShortSide
  return Math.min(params.max, Math.max(params.min, tile))
}

/** Cell counts for a shape of `width` × `height` at `tile`; always at least 1×1. */
export function mosaicGrid(width: number, height: number, tile: number): { cols: number; rows: number } {
  const safeTile = Number.isFinite(tile) && tile > 0 ? tile : MOSAIC_TILE_MIN_PX
  const cols = Math.max(1, Math.round(Math.abs(width) / safeTile))
  const rows = Math.max(1, Math.round(Math.abs(height) / safeTile))
  return { cols, rows }
}

/**
 * How much a live preview sample may be stretched before it is not painted at all.
 *
 * A sample taken at the very first pointer move covers a few pixels; stretching that across
 * a grown rectangle turns it into one flat colour, which reads exactly like the solid fill
 * this feature replaces. Above this factor the shape keeps its outline until a sample that
 * matches the box arrives (committed patches always paint).
 */
export const MOSAIC_PREVIEW_MAX_STRETCH = 2

/** Whether a preview patch sampled from `patchRect` may paint a `width` × `height` box. */
export function mosaicPreviewCovers(patchRect: MosaicRect, width: number, height: number): boolean {
  const limit = MOSAIC_PREVIEW_MAX_STRETCH
  if (!(patchRect.width > 0 && patchRect.height > 0)) return false
  return width <= patchRect.width * limit && height <= patchRect.height * limit
}

/**
 * Axis-aligned box a rect / ellipse occupies on the canvas, or null when it has no area.
 *
 * Rotation is ignored on purpose: the shape rotates around this box's center, so sampling
 * the unrotated box still covers the content the user is masking, and the patch rotates
 * with the shape afterwards.
 */
export function shapeSampleRect(action: DrawAction): MosaicRect | null {
  if (action.tool !== 'rect' && action.tool !== 'ellipse') return null
  const start = action.points[0]
  const end = action.points[1]
  if (!start || !end) return null
  const x = Math.min(start.x, end.x)
  const y = Math.min(start.y, end.y)
  const width = Math.abs(end.x - start.x)
  const height = Math.abs(end.y - start.y)
  if (!(width >= 1 && height >= 1)) return null
  return { x, y, width, height }
}
