import type { MosaicGrain, MosaicRect } from '../utils/mosaic'

export type Tool =
  | 'select'
  | 'pen'
  | 'highlighter'
  | 'laser'
  | 'arrow'
  | 'rect'
  | 'ellipse'
  | 'line'
  | 'eraser'
  | 'text'
  | 'stamp'

/** Solid → dashed → dotted (D / Shift+D). Omitted on actions means solid. */
export type StrokeDashStyle = 'solid' | 'dashed' | 'dotted'

/** Select tool shape: rectangular marquee or free-form (lasso) outline. */
export type SelectionMode = 'rect' | 'lasso'

/**
 * How a rect / ellipse paints its interior: a flat color (default) or mosaic tiles of the
 * desktop under it (M).
 */
export type ShapeFillMode = 'color' | 'mosaic'

/**
 * Desktop pixels sampled once for a mosaic fill, plus the down-sampled tile surface cached
 * for painting. Lives only in memory with the action; `source` is shared by pasted clones.
 */
export interface MosaicPatch {
  /** Desktop crop under the shape at sample time, at capture resolution. */
  source: HTMLCanvasElement
  /** Canvas box this crop was sampled from, in CSS px; a live preview compares against it. */
  rect: MosaicRect
  /**
   * True for a mid-drag sample. A preview taken from a much smaller box is not painted
   * (it would smear into one colour); committed patches always paint.
   */
  preview?: true
  /** Cached down-sample used to draw the tiles; rebuilt when the cell grid changes. */
  tiles?: { canvas: HTMLCanvasElement; cols: number; rows: number }
}

export interface Point {
  x: number
  y: number
  /** Pointer pressure 0–1 when available (pen / freehand ink). */
  pressure?: number
  /** Event timestamp in ms — laser trail decay and 毛笔字 width both read it. */
  t?: number
  /**
   * Pointer that started the gesture (`mouse` | `pen` | `touch`).
   * Only needed on the first sample passed to startDraw; copied onto DrawAction.
   */
  pointerType?: string
}

export interface InputPointLike {
  x?: number
  y?: number
  clientX?: number
  clientY?: number
  pressure?: number
  /** DOMHighResTimeStamp of the pointer event — drives the 毛笔字 width from speed. */
  timeStamp?: number
  /** `mouse` | `pen` | `touch`; kept on sampled points so callers can re-derive it. */
  pointerType?: string
}

export type TextOutlineColorMode = 'auto' | 'fixed'

export interface TextOutlineStyle {
  enabled: boolean
  colorMode: TextOutlineColorMode
  color: string
  width: number
}

export interface DrawAction {
  tool: Tool
  color: string
  lineWidth: number
  opacity: number
  points: Point[]
  /**
   * Input device for this stroke. Pen/touch use pressure-sensitive ink width;
   * mouse (and missing) stay uniform. Persisted with the action for redraw.
   */
  pointerType?: string
  /**
   * Stroke dash for pen / line / arrow / rect / ellipse.
   * Omitted or `solid` = solid; `dashed` / `dotted` use centerline stroke for pen.
   */
  dashStyle?: StrokeDashStyle
  /**
   * Rect / ellipse interior fill opacity in `color`, one of `SHAPE_FILL_LEVELS`
   * (0.25 / 0.5 / 0.75 highlight an area, 1 covers content). Multiplied by
   * `opacity`. Omitted = outline only.
   */
  fill?: number
  /**
   * Independent interior fill color for rect / ellipse (G / Shift+G or toolbar
   * fill target). Omitted means the fill follows `color`.
   */
  fillColor?: string
  /**
   * Fill rendering (M): mosaic tiles the desktop under the shape instead of a flat color.
   * `fill` still controls the paint: F steps color fills through their opacity levels, while
   * a mosaic only has outline / solid so F just toggles those. Omitted = color.
   */
  fillMode?: ShapeFillMode
  /**
   * Desktop crop for `fillMode: 'mosaic'`, sampled live while dragging and re-read for the
   * final box on commit (and again after a move). While missing, the shape paints only its
   * outline instead of a flat block; a commit that cannot read the screen drops `fillMode`
   * and falls back to the normal color fill, so a mask never ends up invisible.
   */
  mosaic?: MosaicPatch
  /** Tile grain size for `fillMode: 'mosaic'` (`fine` / `medium` / `coarse`). Omitted = `medium`. */
  mosaicGrain?: MosaicGrain
  /**
   * Filled rect / ellipse painted without its outline (B), e.g. a clean highlight block.
   * Only honored while `fill` is set: an unfilled shape always keeps its border so it
   * never turns invisible. Omitted = border drawn.
   */
  borderless?: boolean
  /**
   * Pen / highlighter stroke locked to a straight line by holding still.
   * A bent locked stroke stores `[start, control, end]` like a curved line.
   */
  lockedLine?: boolean
  attachedErasers?: DrawAction[]
  text?: string
  fontSize?: number
  textWidth?: number
  /**
   * Horizontal stretch for text / stamps (1 = natural). Corner handles resize the box
   * freely; the glyphs / disc are stretched to fill it.
   */
  stretchX?: number
  textOutline?: TextOutlineStyle
  bbox?: { x1: number; y1: number; x2: number; y2: number }
  rectHit?: { x0: number; y0: number; x1: number; y1: number }
  ellipseHit?: { cx: number; cy: number; rx: number; ry: number }
  /**
   * Rotation in radians around the shape center.
   * Used by rect / ellipse (axis-aligned diagonal points stay in local space).
   * Omitted or 0 = upright.
   */
  rotation?: number
}
