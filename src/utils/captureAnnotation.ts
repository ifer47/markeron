import type { Component } from 'vue'
import { ArrowUpRight, Circle, Grid3x3, Highlighter, ListOrdered, MousePointer2, Pen, Square, Type } from '@lucide/vue'
import type { StrokeDashStyle, TextOutlineColorMode, Tool } from '../composables/drawingTypes'
import type { StampKind } from '../constants/stamp'
import { WIDTH_PRESETS, type ToolLineWidths } from '../constants/tools'
import { MAX_RECENT_COLORS } from './colorOrder'
import type { MosaicGrain } from './mosaic'
import type { Rect } from './captureGeometry'

/**
 * Annotation tools exposed directly on the Alt+S capture toolbar.
 *
 * `mosaic` maps onto `useDrawing`'s rectangle/ellipse mosaic fill mode so the
 * user gets one-click privacy pixelation without remembering `4` + `M`.
 */
export type CaptureAnnotationTool =
  | 'select'
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'pen'
  | 'highlighter'
  | 'mosaic'
  | 'text'
  | 'stamp'

export interface CaptureToolDef {
  id: CaptureAnnotationTool
  icon: Component
  /** Shortcut badge rendered on the button; matches MarkerOn's drawing keys. */
  key: string
  /** Underlying `useDrawing` tool activated when this button is picked. */
  drawingTool: Tool
}

/** Primary drawing tools grouped by screenshot frequency & semantics (shapes -> ink -> text/callout -> privacy). */
export const CAPTURE_DRAW_TOOL_DEFS: readonly CaptureToolDef[] = [
  { id: 'rect', icon: Square, key: '4', drawingTool: 'rect' },
  { id: 'ellipse', icon: Circle, key: '5', drawingTool: 'ellipse' },
  { id: 'arrow', icon: ArrowUpRight, key: '3', drawingTool: 'arrow' },
  { id: 'pen', icon: Pen, key: '1', drawingTool: 'pen' },
  { id: 'highlighter', icon: Highlighter, key: '2', drawingTool: 'highlighter' },
  { id: 'text', icon: Type, key: 'T', drawingTool: 'text' },
  { id: 'stamp', icon: ListOrdered, key: 'N', drawingTool: 'stamp' },
  { id: 'mosaic', icon: Grid3x3, key: 'M', drawingTool: 'rect' },
]

/** Object selection/move tool sits with Undo/Clear in the edit group rather than competing with draw-first tools. */
export const CAPTURE_SELECT_TOOL_DEF: CaptureToolDef = {
  id: 'select',
  icon: MousePointer2,
  key: 'V',
  drawingTool: 'select',
}

export const CAPTURE_TOOL_DEFS: readonly CaptureToolDef[] = [...CAPTURE_DRAW_TOOL_DEFS, CAPTURE_SELECT_TOOL_DEF]

/** Three compact width/size steps snapped onto MarkerOn's `WIDTH_PRESETS` ladder (s / m / l). */
export const CAPTURE_WIDTH_PRESETS: readonly { value: number; dotSize: number; labelKey: string }[] = [
  { value: WIDTH_PRESETS[2], dotSize: 5, labelKey: 's' },
  { value: WIDTH_PRESETS[4], dotSize: 8, labelKey: 'm' },
  { value: WIDTH_PRESETS[6], dotSize: 12, labelKey: 'l' },
]

/** Nearest compact width preset index so wheel-adjusted widths still highlight cleanly. */
export function nearestCaptureWidthIndex(width: number): number {
  let best = 0
  let bestDiff = Math.abs(CAPTURE_WIDTH_PRESETS[0].value - width)
  for (let i = 1; i < CAPTURE_WIDTH_PRESETS.length; i++) {
    const diff = Math.abs(CAPTURE_WIDTH_PRESETS[i].value - width)
    if (diff < bestDiff) {
      best = i
      bestDiff = diff
    }
  }
  return best
}

/** Whether the floating secondary property bar (width/grain + style + color) should be visible. */
export function shouldShowCaptureSubBar(tool: CaptureAnnotationTool | null, hasSelectedObjects = false): boolean {
  if (!tool) return false
  if (tool === 'select') return hasSelectedObjects
  return true
}

/**
 * In-memory capture tool preferences shared across consecutive Alt+S sessions
 * during the app lifetime, completely isolated from Ctrl+Shift+D and config.json.
 */
export interface CaptureToolMemory {
  color: string | null
  recentColors: string[]
  lineWidths: ToolLineWidths | null
  shapeFill: number
  shapeBorderless: boolean
  shapeDashStyle: StrokeDashStyle
  mosaicGrain: MosaicGrain
  textOutlineEnabled: boolean
  textOutlineColorMode: TextOutlineColorMode
  textOutlineColor: string
  stampKind: StampKind
}

function createDefaultCaptureToolMemory(): CaptureToolMemory {
  return {
    color: null,
    recentColors: [],
    lineWidths: null,
    shapeFill: 0,
    shapeBorderless: false,
    shapeDashStyle: 'solid',
    mosaicGrain: 'medium',
    textOutlineEnabled: true,
    textOutlineColorMode: 'auto',
    textOutlineColor: '#FFFFFF',
    stampKind: 'number',
  }
}

let captureToolMemory: CaptureToolMemory = createDefaultCaptureToolMemory()

export function getCaptureToolMemory(): Readonly<CaptureToolMemory> {
  return captureToolMemory
}

export function updateCaptureToolMemory(patch: Partial<CaptureToolMemory>): void {
  captureToolMemory = {
    ...captureToolMemory,
    ...patch,
    ...(patch.lineWidths ? { lineWidths: { ...patch.lineWidths } } : {}),
    ...(patch.recentColors ? { recentColors: patch.recentColors.slice(0, MAX_RECENT_COLORS) } : {}),
  }
}

export function recordCaptureRecentColor(color: string): string[] {
  const upper = color.trim().toUpperCase()
  const next = [upper, ...captureToolMemory.recentColors.filter((c) => c.toUpperCase() !== upper)].slice(
    0,
    MAX_RECENT_COLORS,
  )
  captureToolMemory = { ...captureToolMemory, recentColors: next }
  return next
}

export function resetCaptureToolMemory(): void {
  captureToolMemory = createDefaultCaptureToolMemory()
}

/** Default save-dialog filename for a capture: `MarkerOn-YYYYMMDD-HHmmss.png`. */
export function captureFileName(date: Date = new Date()): string {
  const pad = (value: number, width = 2) => String(value).padStart(width, '0')
  const stamp =
    `${pad(date.getFullYear(), 4)}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `MarkerOn-${stamp}.png`
}

export interface CaptureBarLayoutOptions {
  selection: Rect
  viewportWidth: number
  viewportHeight: number
  mainWidth: number
  mainHeight?: number
  subHeight?: number
  hasSubBar: boolean
  gap?: number
  subGap?: number
}

export interface CaptureBarLayout {
  top: number
  offsetX: number
  /** True when the secondary bar should stack above the main bar (flipped above or tucked inside). */
  subBarAbove: boolean
}

/**
 * Position the capture toolbar (and optional secondary property bar) around `selection`
 * without overflowing the viewport horizontally or vertically.
 */
export function computeCaptureBarLayout(opts: CaptureBarLayoutOptions): CaptureBarLayout {
  const gap = opts.gap ?? 8
  const subGap = opts.subGap ?? 6
  const mainHeight = opts.mainHeight ?? 46
  const subHeight = opts.subHeight ?? 40
  const totalHeight = opts.hasSubBar ? mainHeight + subGap + subHeight : mainHeight
  const { selection, viewportWidth, viewportHeight } = opts

  let top = selection.y + selection.height + gap
  let subBarAbove = false

  if (top + totalHeight > viewportHeight - gap) {
    const aboveTop = selection.y - gap - totalHeight
    if (aboveTop >= gap) {
      top = aboveTop
      subBarAbove = opts.hasSubBar
    } else {
      top = Math.max(
        gap,
        Math.min(selection.y + selection.height - totalHeight - gap, viewportHeight - totalHeight - gap),
      )
      subBarAbove = opts.hasSubBar
    }
  }

  const maxCenter = Math.max(viewportWidth / 2, viewportWidth - opts.mainWidth / 2 - gap)
  const minCenter = Math.min(viewportWidth / 2, opts.mainWidth / 2 + gap)
  const desiredCenter = selection.x + selection.width / 2
  const clampedCenter =
    opts.mainWidth + gap * 2 >= viewportWidth
      ? viewportWidth / 2
      : Math.min(Math.max(desiredCenter, minCenter), maxCenter)

  return {
    top: Math.round(top),
    offsetX: Math.round(clampedCenter - viewportWidth / 2),
    subBarAbove,
  }
}

export interface CaptureColorPickerPositionOptions {
  anchorRect: Rect
  panelWidth: number
  panelHeight: number
  viewportWidth: number
  viewportHeight: number
  gap?: number
}

/**
 * Place the floating color picker popover near `anchorRect` without clipping
 * past any viewport edge (prefers below, flips above when tight, clamps inside).
 */
export function computeColorPickerPosition(opts: CaptureColorPickerPositionOptions): { left: number; top: number } {
  const gap = opts.gap ?? 8
  const { anchorRect, panelWidth, panelHeight, viewportWidth, viewportHeight } = opts

  let top = anchorRect.y + anchorRect.height + gap
  if (top + panelHeight > viewportHeight - gap) {
    const aboveTop = anchorRect.y - gap - panelHeight
    if (aboveTop >= gap) {
      top = aboveTop
    } else {
      top = Math.max(gap, viewportHeight - panelHeight - gap)
    }
  }

  const desiredLeft = anchorRect.x + anchorRect.width - panelWidth
  const maxLeft = Math.max(gap, viewportWidth - panelWidth - gap)
  const left = Math.min(Math.max(desiredLeft, gap), maxLeft)

  return { left: Math.round(left), top: Math.round(top) }
}

/** Clamp a manually dragged capture toolbar inside the viewport. */
export function clampToolbarPosition(opts: {
  x: number
  y: number
  width: number
  height: number
  viewportWidth: number
  viewportHeight: number
  gap?: number
}): { x: number; y: number } {
  const gap = opts.gap ?? 8
  const maxX = Math.max(gap, opts.viewportWidth - opts.width - gap)
  const maxY = Math.max(gap, opts.viewportHeight - opts.height - gap)
  return {
    x: Math.round(Math.min(Math.max(opts.x, gap), maxX)),
    y: Math.round(Math.min(Math.max(opts.y, gap), maxY)),
  }
}

export interface CaptureKeyContext {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  isMac: boolean
  hasSelection: boolean
  isTextEditing: boolean
  isColorPickerOpen?: boolean
  eyedropperActive?: boolean
  activeTool: CaptureAnnotationTool | null
  hasSelectedObjects: boolean
}

export type CaptureKeyAction =
  | { type: 'cancelText' }
  | { type: 'cancelColorPicker' }
  | { type: 'cancelEyedropper' }
  | { type: 'copyEyedropperColor' }
  | { type: 'clearSelectedObjects' }
  | { type: 'cancelCapture' }
  | { type: 'copy' }
  | { type: 'save' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'deleteSelected' }
  | { type: 'duplicateSelected' }
  | { type: 'nudgeSelected'; dx: number; dy: number }
  | { type: 'selectTool'; tool: CaptureAnnotationTool }
  | { type: 'resetStamp' }
  | { type: 'toggleEyedropper' }
  | { type: 'stepColor'; direction: 1 | -1 }
  | { type: 'cycleFill'; direction: 1 | -1 }
  | { type: 'toggleBorderless' }
  | { type: 'cycleDash'; direction: 1 | -1 }
  | { type: 'none' }

const TOOL_KEY_MAP: Record<string, CaptureAnnotationTool> = {
  v: 'select',
  '1': 'pen',
  '2': 'highlighter',
  '3': 'arrow',
  '4': 'rect',
  '5': 'ellipse',
  m: 'mosaic',
  t: 'text',
  n: 'stamp',
}

/**
 * Pure keyboard dispatcher for the capture overlay.
 *
 * Text editing owns Enter and typing keys; Esc peels back one layer at a time
 * (text editor -> selected objects -> capture session).
 */
export function resolveCaptureKeyAction(ctx: CaptureKeyContext): CaptureKeyAction {
  const lower = ctx.key.toLowerCase()
  const mod = ctx.ctrlKey || (ctx.isMac && ctx.metaKey)

  if (ctx.key === 'Escape') {
    if (ctx.isTextEditing) return { type: 'cancelText' }
    if (ctx.isColorPickerOpen) return { type: 'cancelColorPicker' }
    if (ctx.eyedropperActive) return { type: 'cancelEyedropper' }
    if (ctx.hasSelectedObjects) return { type: 'clearSelectedObjects' }
    return { type: 'cancelCapture' }
  }

  // While typing in TextBox or editing custom color inputs, keep keys inside the editor.
  if (ctx.isTextEditing || ctx.isColorPickerOpen) {
    return { type: 'none' }
  }

  if (ctx.eyedropperActive) {
    if (!mod && !ctx.altKey && !ctx.shiftKey && lower === 'i') {
      return { type: 'cancelEyedropper' }
    }
    if (!mod && !ctx.altKey && !ctx.shiftKey && lower === 'c') {
      return { type: 'copyEyedropperColor' }
    }
    return { type: 'none' }
  }

  if (mod && !ctx.altKey) {
    if (lower === 'c' && ctx.hasSelection) return { type: 'copy' }
    if (lower === 's' && ctx.hasSelection) return { type: 'save' }
    if (lower === 'd' && !ctx.shiftKey && ctx.hasSelectedObjects) return { type: 'duplicateSelected' }
    if (lower === 'z') return ctx.shiftKey ? { type: 'redo' } : { type: 'undo' }
    if (lower === 'y' && !ctx.shiftKey) return { type: 'redo' }
    return { type: 'none' }
  }

  if (ctx.altKey) return { type: 'none' }

  if (ctx.key === 'Enter' && ctx.hasSelection) {
    return { type: 'copy' }
  }

  if ((ctx.key === 'Delete' || ctx.key === 'Backspace') && ctx.hasSelectedObjects) {
    return { type: 'deleteSelected' }
  }

  if (ctx.hasSelectedObjects) {
    const step = ctx.shiftKey ? 10 : 1
    if (ctx.key === 'ArrowUp') return { type: 'nudgeSelected', dx: 0, dy: -step }
    if (ctx.key === 'ArrowDown') return { type: 'nudgeSelected', dx: 0, dy: step }
    if (ctx.key === 'ArrowLeft') return { type: 'nudgeSelected', dx: -step, dy: 0 }
    if (ctx.key === 'ArrowRight') return { type: 'nudgeSelected', dx: step, dy: 0 }
  }

  if (ctx.shiftKey && lower === 'n' && ctx.hasSelection) {
    return { type: 'resetStamp' }
  }

  if (!ctx.shiftKey && lower in TOOL_KEY_MAP) {
    return { type: 'selectTool', tool: TOOL_KEY_MAP[lower] }
  }

  if (ctx.activeTool) {
    if (!ctx.shiftKey && lower === 'i' && ctx.activeTool !== 'mosaic' && ctx.hasSelection) {
      return { type: 'toggleEyedropper' }
    }
    if (!ctx.shiftKey && lower === 'q') return { type: 'stepColor', direction: -1 }
    if (!ctx.shiftKey && lower === 'e') return { type: 'stepColor', direction: 1 }
    if (lower === 'f' && (ctx.activeTool === 'rect' || ctx.activeTool === 'ellipse' || ctx.hasSelectedObjects)) {
      return { type: 'cycleFill', direction: ctx.shiftKey ? -1 : 1 }
    }
    if (
      !ctx.shiftKey &&
      lower === 'b' &&
      (ctx.activeTool === 'rect' || ctx.activeTool === 'ellipse' || ctx.hasSelectedObjects)
    ) {
      return { type: 'toggleBorderless' }
    }
    if (lower === 'd') {
      return { type: 'cycleDash', direction: ctx.shiftKey ? -1 : 1 }
    }
  }

  return { type: 'none' }
}
