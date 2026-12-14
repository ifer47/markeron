import type { Component } from 'vue'
import { ArrowUpRight, Circle, Grid3x3, Highlighter, ListOrdered, MousePointer2, Pen, Square, Type } from '@lucide/vue'
import type { Tool } from '../composables/drawingTypes'
import { WIDTH_PRESETS } from '../constants/tools'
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

/** Whether the floating secondary property bar (width + color) should be visible. */
export function shouldShowCaptureSubBar(tool: CaptureAnnotationTool | null, hasSelectedObjects = false): boolean {
  if (!tool) return false
  if (tool === 'select') return hasSelectedObjects
  if (tool === 'mosaic') return false
  return true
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

export interface CaptureKeyContext {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
  isMac: boolean
  hasSelection: boolean
  isTextEditing: boolean
  activeTool: CaptureAnnotationTool | null
  hasSelectedObjects: boolean
}

export type CaptureKeyAction =
  | { type: 'cancelText' }
  | { type: 'clearSelectedObjects' }
  | { type: 'cancelCapture' }
  | { type: 'copy' }
  | { type: 'save' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'deleteSelected' }
  | { type: 'selectTool'; tool: CaptureAnnotationTool }
  | { type: 'stepColor'; direction: 1 | -1 }
  | { type: 'cycleFill'; direction: 1 | -1 }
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
    if (ctx.hasSelectedObjects) return { type: 'clearSelectedObjects' }
    return { type: 'cancelCapture' }
  }

  // While typing in TextBox, keep printable keys, Backspace/Delete, and Enter inside the editor.
  if (ctx.isTextEditing) {
    return { type: 'none' }
  }

  if (mod && !ctx.altKey) {
    if (lower === 'c' && ctx.hasSelection) return { type: 'copy' }
    if (lower === 's' && ctx.hasSelection) return { type: 'save' }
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

  if (!ctx.shiftKey && lower in TOOL_KEY_MAP) {
    return { type: 'selectTool', tool: TOOL_KEY_MAP[lower] }
  }

  if (ctx.activeTool) {
    if (!ctx.shiftKey && lower === 'q') return { type: 'stepColor', direction: -1 }
    if (!ctx.shiftKey && lower === 'e') return { type: 'stepColor', direction: 1 }
    if (lower === 'f' && (ctx.activeTool === 'rect' || ctx.activeTool === 'ellipse' || ctx.hasSelectedObjects)) {
      return { type: 'cycleFill', direction: ctx.shiftKey ? -1 : 1 }
    }
    if (lower === 'd') {
      return { type: 'cycleDash', direction: ctx.shiftKey ? -1 : 1 }
    }
  }

  return { type: 'none' }
}
