import { normalizeHexColor } from './colorOrder'
import { normalizeShapeFill } from '../constants/tools'

export interface DrawingStyleConfig {
  drawingColor?: unknown
  shapeFillColor?: unknown
  shapeFill?: unknown
}

export interface ResolvedDrawingStyle {
  /** Normalized `#RRGGBB`, or `null` when unset / invalid (keep built-in default). */
  drawingColor: string | null
  /** Normalized `#RRGGBB`, or `null` to follow the outline color. */
  shapeFillColor: string | null
  /** One of `SHAPE_FILL_LEVELS` (`0` / `0.25` / `0.5` / `0.75` / `1`). */
  shapeFill: number
}

export function resolveDrawingStyle(general?: DrawingStyleConfig | null): ResolvedDrawingStyle {
  return {
    drawingColor: normalizeHexColor(general?.drawingColor),
    shapeFillColor: normalizeHexColor(general?.shapeFillColor),
    shapeFill: normalizeShapeFill(general?.shapeFill),
  }
}
