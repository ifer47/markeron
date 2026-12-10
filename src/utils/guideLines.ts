import type { ReshapeHandleId } from '../composables/drawingReshape'
import type { Tool } from '../composables/drawingTypes'

/**
 * Tools that place something at an exact point, so a full-screen guide through
 * the pointer helps line it up with content elsewhere on screen:
 * - line / arrow / rect / ellipse: both ends (or corners) are picked by the pointer;
 * - stamp: the badge lands centred on the click;
 * - text: the text box opens where you double-click.
 *
 * Freehand ink, the laser, the eraser and plain selecting are left out: they
 * follow the hand rather than a target point.
 */
export const GUIDE_LINE_TOOLS: readonly Tool[] = ['line', 'arrow', 'rect', 'ellipse', 'stamp', 'text']

export type GuideLineState = {
  /** The user turned guide lines on in settings. */
  enabled: boolean
  /** Active tool, including a modifier-held temporary tool. */
  tool: Tool
  /** Handle being dragged on a selection (line endpoint, bend, shape corner, rotate), or null. */
  reshapeHandle: ReshapeHandleId | null
  /** A text box is being edited. */
  textBoxOpen: boolean
  /**
   * Anything that hides the drawing cursor: capture, zoom panning, click-through,
   * toolbar hover, quick colours, a pin under the pointer, or dragging a whole
   * element (the pointer is not the point being placed then).
   */
  suppressed: boolean
}

export function shouldShowGuideLines(state: GuideLineState): boolean {
  if (!state.enabled || state.suppressed) return false
  // Moving an endpoint or corner is the same "put this point there" task as drawing it.
  // Rotating turns the shape around its centre; the pointer is not a point being placed.
  if (state.reshapeHandle !== null) return state.reshapeHandle !== 'rotate'
  if (state.textBoxOpen) return false
  return (GUIDE_LINE_TOOLS as readonly string[]).includes(state.tool)
}

/**
 * Snap a CSS coordinate to the device-pixel grid, so a 1px guide covers whole
 * device pixels instead of blurring across two at fractional positions.
 */
export function snapToDevicePixel(value: number, dpr: number): number {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1
  return Math.floor(value * ratio) / ratio
}
