import type { Component } from 'vue'
import {
  MousePointer2,
  Pen,
  Highlighter,
  Crosshair,
  ArrowUpRight,
  Square,
  Circle,
  Minus,
  Eraser,
  Type,
  ListOrdered,
} from '@lucide/vue'
import type { StrokeDashStyle, Tool } from '../composables/drawingTypes'

export type { StrokeDashStyle }

export interface ToolDef {
  id: Tool
  icon: Component
  key: string
}

/** Select lives in the top action row; drawing tools use the grid below.
 *  Select uses the plain pointer; the dashed-pointer glyph belongs to the
 *  click-through (penetration) mode toggle in `ToolToolbar.vue`. */
export const SELECT_TOOL_DEF: ToolDef = { id: 'select', icon: MousePointer2, key: 'V' }

export const TOOL_DEFS: ToolDef[] = [
  SELECT_TOOL_DEF,
  { id: 'pen', icon: Pen, key: '1' },
  { id: 'highlighter', icon: Highlighter, key: '2' },
  { id: 'arrow', icon: ArrowUpRight, key: '3' },
  { id: 'rect', icon: Square, key: '4' },
  { id: 'ellipse', icon: Circle, key: '5' },
  { id: 'line', icon: Minus, key: '6' },
  { id: 'eraser', icon: Eraser, key: '7' },
  { id: 'laser', icon: Crosshair, key: '8' },
  { id: 'text', icon: Type, key: 'T' },
  { id: 'stamp', icon: ListOrdered, key: 'N' },
]

/** Tools shown in the toolbar grid (excludes select). */
export const DRAWING_TOOL_DEFS: ToolDef[] = TOOL_DEFS.filter((d) => d.id !== 'select')

export const TOOL_ICON_MAP: Record<Tool, Component> = Object.fromEntries(
  TOOL_DEFS.map((d) => [d.id, d.icon]),
) as Record<Tool, Component>

/**
 * Nine stroke-width presets in CSS pixels: geometric steps (×2^(3/8) ≈ 1.3) between the same
 * 1.15–9.2 bounds, so each step is a similar perceived change instead of a linear jump.
 */
export const WIDTH_PRESETS: number[] = [1.15, 1.49, 1.93, 2.51, 3.25, 4.22, 5.47, 7.09, 9.2]

/** Persisted line widths are hundredths of a CSS pixel (115 = 1.15px). */
export const WIDTH_PRESET_STORAGE: number[] = [115, 149, 193, 251, 325, 422, 547, 709, 920]
export const WIDTH_STORAGE_SCALE = 100

/** Stable i18n label keys for the nine width presets (no decimal path segments). */
export const WIDTH_LABEL_KEYS = ['xxs', 'xs', 's', 'sm', 'm', 'ml', 'l', 'xl', 'xxl'] as const

/**
 * Nine text / stamp font sizes in CSS pixels, index-aligned with WIDTH_PRESETS: geometric steps
 * (~1.17 per step) centred on the middle preset, so the default (middle) text / stamp size is
 * 16px — the smallest size of the previous ladder — and the other eight steps grow / shrink
 * from it (8.6–29.7px). Every width preset still owns its own font size.
 */
export const TEXT_SIZE_PRESETS: number[] = [8.6, 10.1, 11.7, 13.7, 16, 18.7, 21.8, 25.5, 29.7]

/**
 * Toolbar preview bar heights (CSS px) for the nine width presets.
 *
 * Linear, not proportional, on purpose: at 1.2 x width the first steps differ by ~0.3px,
 * which the browser snaps onto the same device pixel, so two presets looked identical. A
 * constant 1.1px step keeps all nine dots distinguishable.
 */
export const WIDTH_PREVIEW_HEIGHTS: number[] = [2, 3.1, 4.2, 5.3, 6.4, 7.5, 8.6, 9.7, 10.8]

/** Index of the middle preset — the default line width for every width group. */
const MIDDLE_PRESET_INDEX = Math.floor(WIDTH_PRESETS.length / 2)

/** Default line width for every width group (middle preset). */
export const DEFAULT_LINE_WIDTH = WIDTH_PRESETS[MIDDLE_PRESET_INDEX]

/** i18n label key for a width preset index; out-of-range indexes read as the middle preset. */
export function widthPresetLabelKey(index: number): string {
  return WIDTH_LABEL_KEYS[index] ?? WIDTH_LABEL_KEYS[MIDDLE_PRESET_INDEX]
}

/**
 * Closest preset to a CSS-pixel width.
 *
 * Widths picked before the ladder changed (e.g. the old seven-step 1.63 / 4.6 / 6.5 values)
 * are snapped instead of being reset, so an upgrade never silently changes the user's stroke
 * width.
 */
function nearestWidthPreset(pixels: number): number {
  let best = WIDTH_PRESETS[0]
  for (const preset of WIDTH_PRESETS) {
    if (Math.abs(preset - pixels) < Math.abs(best - pixels)) best = preset
  }
  return best
}

/**
 * Text / stamp font size for a line width (CSS pixels).
 *
 * The width snaps to the nearest preset exactly like the toolbar, so text and stamps stay
 * index-aligned with the width ladder and no two presets share a font size. The middle preset
 * (the default for every width group) maps to 16px.
 */
export function textSizeForLineWidth(lineWidth: number): number {
  if (typeof lineWidth !== 'number' || !Number.isFinite(lineWidth) || lineWidth <= 0) {
    return TEXT_SIZE_PRESETS[MIDDLE_PRESET_INDEX]
  }
  return TEXT_SIZE_PRESETS[WIDTH_PRESETS.indexOf(nearestWidthPreset(lineWidth))]
}

/** Pen + shapes share one preset; highlighter / eraser / text are separate. */
export type LineWidthGroup = 'stroke' | 'highlighter' | 'eraser' | 'text'

export interface ToolLineWidths {
  stroke: number
  highlighter: number
  eraser: number
  text: number
}

const STROKE_TOOLS = new Set<Tool>(['pen', 'laser', 'arrow', 'rect', 'ellipse', 'line'])

/** Tools that honor the session stroke dash style (D / Shift+D). */
const DASHABLE_TOOLS = new Set<Tool>(['pen', 'line', 'arrow', 'rect', 'ellipse'])

/** Closed shapes that can have an interior fill (F / Shift+F). */
const FILLABLE_TOOLS = new Set<Tool>(['rect', 'ellipse'])

/** Solid → dashed → dotted → solid (D); Shift+D reverses. */
export const STROKE_DASH_STYLES: readonly StrokeDashStyle[] = ['solid', 'dashed', 'dotted']

export function toolLineWidthGroup(tool: Tool): LineWidthGroup {
  if (tool === 'highlighter') return 'highlighter'
  if (tool === 'eraser') return 'eraser'
  if (tool === 'text' || tool === 'stamp') return 'text'
  // select shares stroke group (width UI unused while select is active)
  return 'stroke'
}

export function isStrokeTool(tool: Tool): boolean {
  return STROKE_TOOLS.has(tool)
}

export function isDashableTool(tool: Tool): boolean {
  return DASHABLE_TOOLS.has(tool)
}

export function isFillableTool(tool: Tool): boolean {
  return FILLABLE_TOOLS.has(tool)
}

/**
 * Fill opacity steps for rect / ellipse: outline → 25% → 50% → 75% → solid (F);
 * Shift+F reverses. `0` = outline only.
 */
export const SHAPE_FILL_LEVELS: readonly number[] = [0, 0.25, 0.5, 0.75, 1]
/**
 * Snap a stored fill to the nearest step. Legacy `true` = solid; anything else
 * that is not a positive finite number = outline only.
 */
export function normalizeShapeFill(value: unknown): number {
  if (value === true) return 1
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 0
  let best = SHAPE_FILL_LEVELS[0]
  for (const level of SHAPE_FILL_LEVELS) {
    if (Math.abs(level - value) < Math.abs(best - value)) best = level
  }
  return best
}
/** `direction` +1 = F (more opaque), -1 = Shift+F. Wraps at both ends. */
export function nextShapeFill(current: number, direction: 1 | -1 = 1): number {
  const i = SHAPE_FILL_LEVELS.indexOf(normalizeShapeFill(current))
  const len = SHAPE_FILL_LEVELS.length
  return SHAPE_FILL_LEVELS[(i + direction + len) % len]
}
/** Fill opacity (relative to the action's own opacity) to paint; 0 when the tool cannot be filled. */
export function shapeFillAlpha(action: { tool: Tool; fill?: number }): number {
  return FILLABLE_TOOLS.has(action.tool) ? normalizeShapeFill(action.fill) : 0
}
/** True when the action is a closed shape with any interior fill (hit-testable from inside). */
export function isFilledShape(action: { tool: Tool; fill?: number }): boolean {
  return shapeFillAlpha(action) > 0
}
/**
 * False only for a filled rect / ellipse switched to borderless (B). Every other
 * action keeps its stroke, so an unfilled shape can never become invisible.
 */
export function hasShapeBorder(action: { tool: Tool; fill?: number; borderless?: boolean }): boolean {
  return !(action.borderless === true && isFilledShape(action))
}

export function normalizeStrokeDashStyle(value: unknown): StrokeDashStyle {
  return value === 'dashed' || value === 'dotted' ? value : 'solid'
}

export function isNonSolidDashStyle(style: StrokeDashStyle | undefined | null): style is 'dashed' | 'dotted' {
  return style === 'dashed' || style === 'dotted'
}

/** `direction` +1 = D, -1 = Shift+D. */
export function nextStrokeDashStyle(current: StrokeDashStyle, direction: 1 | -1 = 1): StrokeDashStyle {
  const i = STROKE_DASH_STYLES.indexOf(normalizeStrokeDashStyle(current))
  const len = STROKE_DASH_STYLES.length
  return STROKE_DASH_STYLES[(i + direction + len) % len]
}

/** Canvas `setLineDash` pattern scaled to stroke width. */
export function shapeDashPattern(lineWidth: number, style: 'dashed' | 'dotted' = 'dashed'): number[] {
  const w = Math.max(1, lineWidth)
  if (style === 'dotted') {
    // Near-zero dash + gap with round lineCap ≈ dots.
    return [0.01, Math.max(2, w * 2.2)]
  }
  return [w * 4, w * 3]
}

export function createDefaultLineWidths(): ToolLineWidths {
  const w = DEFAULT_LINE_WIDTH
  return {
    stroke: w,
    highlighter: w,
    eraser: w,
    text: w,
  }
}

export function normalizeLineWidth(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return DEFAULT_LINE_WIDTH
  // Persisted values are hundredths of a pixel; older builds stored 1/2/3/5/8 px directly.
  const pixels = value < WIDTH_STORAGE_SCALE ? value : value / WIDTH_STORAGE_SCALE
  return nearestWidthPreset(pixels)
}

/** Convert in-memory CSS-pixel widths to the persisted hundredths-of-a-pixel form. */
export function toStoredLineWidths(widths: ToolLineWidths): ToolLineWidths {
  const store = (value: number): number => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return WIDTH_PRESET_STORAGE[MIDDLE_PRESET_INDEX]
    }
    return WIDTH_PRESET_STORAGE[WIDTH_PRESETS.indexOf(nearestWidthPreset(value))]
  }
  return {
    stroke: store(widths.stroke),
    highlighter: store(widths.highlighter),
    eraser: store(widths.eraser),
    text: store(widths.text),
  }
}

/** Resolve persisted line widths; missing/invalid values fall back to defaults. */
export function resolveLineWidths(partial?: Partial<ToolLineWidths> | null): ToolLineWidths {
  const defaults = createDefaultLineWidths()
  if (!partial) return defaults
  return {
    stroke: normalizeLineWidth(partial.stroke ?? defaults.stroke),
    highlighter: normalizeLineWidth(partial.highlighter ?? defaults.highlighter),
    eraser: normalizeLineWidth(partial.eraser ?? defaults.eraser),
    text: normalizeLineWidth(partial.text ?? defaults.text),
  }
}

/** Highlighter stroke width = lineWidth × scale (default 3 → 21px). */
export const HIGHLIGHTER_WIDTH_SCALE = 7

export function highlighterLineWidth(lineWidth: number): number {
  return lineWidth * HIGHLIGHTER_WIDTH_SCALE
}

/** Eraser stroke width = lineWidth × scale (default 3.25 → 26px, close to legacy 25px). */
export const ERASER_WIDTH_SCALE = 8

export function eraserLineWidth(lineWidth: number): number {
  return lineWidth * ERASER_WIDTH_SCALE
}

/** Smallest eraser glyph that still reads as an eraser; below this the icon is a speck. */
export const ERASER_CURSOR_MIN_SIZE = 16

/** Cap on the eraser glyph so a huge eraser does not swallow the screen. */
export const ERASER_CURSOR_MAX_SIZE = 80

/**
 * Rendered size of the eraser glyph (CSS px) for a drawn eraser band.
 *
 * The object eraser erases exactly where this glyph's body is, so the cursor and the
 * footprint must be built from the same number — otherwise the icon would cover ink
 * before erasing it (or erase ink it never covered).
 */
export function eraserGlyphSize(eraserWidth: number): number {
  const width = Number.isFinite(eraserWidth) ? eraserWidth : ERASER_CURSOR_MIN_SIZE
  return Math.max(ERASER_CURSOR_MIN_SIZE, Math.min(ERASER_CURSOR_MAX_SIZE, width))
}

/** Eraser line-width preset → rendered glyph size. */
export function eraserCursorDiameter(lineWidth: number): number {
  return eraserGlyphSize(eraserLineWidth(lineWidth))
}
