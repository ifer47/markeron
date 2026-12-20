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

/** What the board paints under the ink: a solid color, optionally with a dot grid. */
export interface WhiteboardFill {
  color: string
  /** Dot grid color; null = plain board. */
  dotColor: string | null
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

export function whiteboardFill(background: WhiteboardBackground, pattern: WhiteboardPattern): WhiteboardFill {
  return {
    color: WHITEBOARD_BACKGROUND_COLORS[background],
    dotColor: pattern === 'dots' ? WHITEBOARD_DOT_COLORS[background] : null,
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

/**
 * Inline style of the live grid layer, or null for a plain board (no layer at all).
 * Tiles start at the layer's top-left corner: the lattice `paintWhiteboardFill` bakes.
 */
export function whiteboardGridStyle(fill: WhiteboardFill): Record<string, string> | null {
  if (!fill.dotColor) return null
  return {
    // Percent-encoded so `#` in the color and the quotes survive inside `url()`.
    backgroundImage: `url("data:image/svg+xml,${encodeURIComponent(whiteboardDotTileSvg(fill.dotColor))}")`,
    backgroundSize: `${WHITEBOARD_DOT_SPACING}px ${WHITEBOARD_DOT_SPACING}px`,
    backgroundPosition: '0 0',
    backgroundRepeat: 'repeat',
  }
}

/**
 * Dot centres along one axis, in device pixels, for a surface `length` device pixels long.
 * Includes a dot whose centre is just past the edge so partially visible dots are painted.
 */
export function whiteboardDotOffsets(length: number, dpr: number): number[] {
  const scale = Number.isFinite(dpr) && dpr > 0 ? dpr : 1
  if (!Number.isFinite(length) || length <= 0) return []
  const step = WHITEBOARD_DOT_SPACING * scale
  const reach = WHITEBOARD_DOT_RADIUS * scale
  const offsets: number[] = []
  for (let i = 0; ; i++) {
    const center = (i + 0.5) * step
    if (center - reach >= length) break
    offsets.push(center)
  }
  return offsets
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

  const xs = whiteboardDotOffsets(width, dpr)
  const ys = whiteboardDotOffsets(height, dpr)
  if (xs.length === 0 || ys.length === 0) return
  const radius = WHITEBOARD_DOT_RADIUS * (Number.isFinite(dpr) && dpr > 0 ? dpr : 1)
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
