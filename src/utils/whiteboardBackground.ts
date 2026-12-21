export type WhiteboardBackground = 'white' | 'black'
export type WhiteboardPattern = 'none' | 'dots'

export const WHITEBOARD_BACKGROUND_OPTIONS: WhiteboardBackground[] = ['white', 'black']
export const WHITEBOARD_PATTERN_OPTIONS: WhiteboardPattern[] = ['none', 'dots']

/** Distance between neighbouring dots, in CSS pixels. */
export const WHITEBOARD_DOT_SPACING = 24
/** Dot radius, in CSS pixels. */
export const WHITEBOARD_DOT_RADIUS = 1.25

const WHITEBOARD_BACKGROUND_COLORS: Record<WhiteboardBackground, string> = {
  white: '#FFFFFF',
  black: '#000000',
}

/** Quiet enough to sit behind ink, visible enough to align against. */
const WHITEBOARD_DOT_COLORS: Record<WhiteboardBackground, string> = {
  white: '#C4C9D2',
  black: '#4B5059',
}

/** A board surface in device pixels, with the scale that maps CSS pixels onto it. */
export interface WhiteboardSurface {
  width: number
  height: number
  dpr: number
}

/** Where the grid's first cell starts, in CSS pixels from the surface's top-left corner. */
export interface WhiteboardGridOrigin {
  x: number
  y: number
}

/** What the board paints under the ink: a solid color, optionally with a dot grid. */
export interface WhiteboardFill {
  color: string
  /** Dot grid color; null = plain board. */
  dotColor: string | null
  /**
   * Pinned start of the grid; unset = centre the grid on the surface. Ink is anchored to the
   * top-left corner, so a board that holds ink pins the grid to keep the dots under it.
   */
  dotOrigin?: WhiteboardGridOrigin | null
}

export function resolveWhiteboardBackground(general?: {
  whiteboardBackground?: WhiteboardBackground
}): WhiteboardBackground {
  return general?.whiteboardBackground === 'black' ? 'black' : 'white'
}

export function resolveWhiteboardPattern(general?: { whiteboardPattern?: WhiteboardPattern }): WhiteboardPattern {
  return general?.whiteboardPattern === 'dots' ? 'dots' : 'none'
}

export function whiteboardBackgroundColor(background: WhiteboardBackground): string {
  return WHITEBOARD_BACKGROUND_COLORS[background]
}

export function whiteboardFill(
  background: WhiteboardBackground,
  pattern: WhiteboardPattern,
  dotOrigin: WhiteboardGridOrigin | null = null,
): WhiteboardFill {
  return {
    color: WHITEBOARD_BACKGROUND_COLORS[background],
    dotColor: pattern === 'dots' ? WHITEBOARD_DOT_COLORS[background] : null,
    dotOrigin,
  }
}

/**
 * One grid tile as an SVG image: a real circle of `WHITEBOARD_DOT_RADIUS` in the tile's
 * centre. The live board and `paintWhiteboardFill` then draw the same shape, where a CSS
 * gradient would only approximate the disc the exports paint.
 */
export function whiteboardDotTileSvg(dotColor: string): string {
  const size = WHITEBOARD_DOT_SPACING
  const centre = size / 2
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<circle cx="${centre}" cy="${centre}" r="${WHITEBOARD_DOT_RADIUS}" fill="${dotColor}"/></svg>`
  )
}

function surfaceScale(dpr: number): number {
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1
}

/**
 * The grid along one axis of a surface `length` device pixels long: as many whole cells as
 * fit, centred, so the leftover is split between both edges instead of piling up on the
 * right / bottom. Every dot is whole and the outer ones sit at least half a cell from the edge.
 *
 * `origin` is where the first cell starts. It is snapped down to a whole device pixel, so
 * centring never moves the dots off the pixel grid they sat on with no leftover.
 *
 * `pinned` (CSS pixels) fixes the origin instead of centring: the cells that fit after it
 * are drawn, and the leftover goes to the far edge.
 */
export function whiteboardGridAxis(
  length: number,
  dpr: number,
  pinned?: number | null,
): { origin: number; count: number; step: number } {
  const scale = surfaceScale(dpr)
  const step = WHITEBOARD_DOT_SPACING * scale
  if (!Number.isFinite(length) || length <= 0) return { origin: 0, count: 0, step }
  if (pinned != null && Number.isFinite(pinned)) {
    // Wrapped into the first cell, so a pinned origin never leaves a whole column empty.
    const wrapped = ((pinned % WHITEBOARD_DOT_SPACING) + WHITEBOARD_DOT_SPACING) % WHITEBOARD_DOT_SPACING
    const origin = Math.round(wrapped * scale)
    return { origin, count: Math.max(0, Math.floor((length + 0.5 - origin) / step)), step }
  }
  // Canvas sizes are rounded from CSS size x dpr, so a cell may be up to half a pixel short.
  const count = Math.floor((length + 0.5) / step)
  const origin = Math.max(0, Math.floor((length - count * step) / 2))
  return { origin, count, step }
}

/** Dot centres along one axis, in device pixels: the centre of each cell of `whiteboardGridAxis`. */
export function whiteboardDotOffsets(length: number, dpr: number, pinned?: number | null): number[] {
  const { origin, count, step } = whiteboardGridAxis(length, dpr, pinned)
  return Array.from({ length: count }, (_, i) => origin + (i + 0.5) * step)
}

/** The origin a centred grid has on `surface`, in CSS pixels: what a board pins once it holds ink. */
export function whiteboardGridOrigin(surface: WhiteboardSurface): WhiteboardGridOrigin {
  const scale = surfaceScale(surface.dpr)
  return {
    x: whiteboardGridAxis(surface.width, scale).origin / scale,
    y: whiteboardGridAxis(surface.height, scale).origin / scale,
  }
}

/** Device pixels as a CSS length; four decimals keep it on the device pixel it names. */
function cssLength(devicePixels: number, scale: number): string {
  return `${Number((devicePixels / scale).toFixed(4))}px`
}

/**
 * Inline style of the live grid layer, or null when there is nothing to draw: a plain
 * board, an unmeasured surface, or one smaller than a cell. The layer covers exactly the
 * whole cells `paintWhiteboardFill` bakes for the same surface, so the board on screen and
 * its exports share one lattice.
 */
export function whiteboardGridStyle(
  fill: WhiteboardFill,
  surface: WhiteboardSurface | null,
): Record<string, string> | null {
  if (!fill.dotColor || !surface) return null
  const scale = surfaceScale(surface.dpr)
  const x = whiteboardGridAxis(surface.width, scale, fill.dotOrigin?.x)
  const y = whiteboardGridAxis(surface.height, scale, fill.dotOrigin?.y)
  if (x.count === 0 || y.count === 0) return null
  return {
    left: cssLength(x.origin, scale),
    top: cssLength(y.origin, scale),
    width: `${x.count * WHITEBOARD_DOT_SPACING}px`,
    height: `${y.count * WHITEBOARD_DOT_SPACING}px`,
    // Percent-encoded so `#` in the color and the quotes survive inside `url()`.
    backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(whiteboardDotTileSvg(fill.dotColor))}")`,
    backgroundSize: `${WHITEBOARD_DOT_SPACING}px ${WHITEBOARD_DOT_SPACING}px`,
    backgroundPosition: '0 0',
    backgroundRepeat: 'repeat',
  }
}

/** Minimal 2D surface the fill needs; a real canvas context satisfies it. */
type FillSurface = Pick<CanvasRenderingContext2D, 'fillStyle' | 'fillRect' | 'beginPath' | 'moveTo' | 'arc' | 'fill'>

/**
 * Bake the board fill into an export canvas whose origin is the screen's top-left corner.
 * `width` / `height` are device pixels; `dpr` scales the dot grid to match the live board.
 */
export function paintWhiteboardFill(
  ctx: FillSurface,
  fill: WhiteboardFill,
  width: number,
  height: number,
  dpr: number,
) {
  ctx.fillStyle = fill.color
  ctx.fillRect(0, 0, width, height)
  if (!fill.dotColor) return

  const xs = whiteboardDotOffsets(width, dpr, fill.dotOrigin?.x)
  const ys = whiteboardDotOffsets(height, dpr, fill.dotOrigin?.y)
  if (xs.length === 0 || ys.length === 0) return
  const radius = WHITEBOARD_DOT_RADIUS * surfaceScale(dpr)
  // One path for the whole grid: a single fill instead of thousands.
  ctx.beginPath()
  for (const y of ys) {
    for (const x of xs) {
      ctx.moveTo(x + radius, y)
      ctx.arc(x, y, radius, 0, Math.PI * 2)
    }
  }
  ctx.fillStyle = fill.dotColor
  ctx.fill()
}
