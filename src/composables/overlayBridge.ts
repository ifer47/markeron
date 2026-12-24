import type { SelectionMode, TextOutlineStyle, Tool } from './drawingTypes'

export type OverlaySessionMode = 'hidden' | 'drawing' | 'penetration' | 'preserved'

export interface ModeSnapshot {
  mode: OverlaySessionMode
  revision: number
  zoomFrom: OverlaySessionMode | null
}

export const OVERLAY_STATE_EVENT = 'overlay-state-sync'
export const TOOLBAR_ACTION_EVENT = 'toolbar-action'
export const OVERLAY_STATE_REQUEST_EVENT = 'overlay-state-request'
export const TOOLBAR_WINDOW_CLOSED_EVENT = 'toolbar-window-closed'
export const TOOLBAR_PANEL_HOVER_EVENT = 'toolbar-panel-hover'
export const PIN_HOVER_EVENT = 'pin-pointer-hover'
export interface PinHover {
  label: string
  hovered: boolean
}
export const TOOLBAR_DRAGGING_EVENT = 'toolbar-dragging'
/** Raised when the pointer is released over the toolbar window (overlay may miss pointerup). */
export const TOOLBAR_POINTER_UP_EVENT = 'toolbar-pointer-up'
/** Measured standalone panel height — toolbar webview → overlay (separate JS heaps). */
export const TOOLBAR_PANEL_HEIGHT_EVENT = 'toolbar-panel-height'

export type ColorTarget = 'stroke' | 'fill'

export interface OverlayStateSync {
  currentTool: Tool
  currentColor: string
  lineWidth: number
  textOutline: TextOutlineStyle
  whiteboardMode: boolean
  penetrationMode: boolean
  canUndo: boolean
  canRedo: boolean
  canClear: boolean
  /** Static zoom is on (toolbar shows the zoom button as active). Optional for old payloads. */
  zoomActive?: boolean
  /** Select tool shape so the toolbar can show a lasso icon. Optional for old payloads. */
  selectionMode?: SelectionMode
  /** Independent fill color for rect / ellipse; null/omitted means follow `currentColor`. */
  shapeFillColor?: string | null
  /** True when the active selection contains at least one fillable shape (rect / ellipse). */
  hasFillableSelection?: boolean
  /** Includes explicit fills beyond the first selected shape shown in the palette. */
  selectionHasFillColor?: boolean
  /** Active color editing target for rect / ellipse (stroke outline vs interior fill). */
  colorTarget?: ColorTarget
}

export type ToolbarAction =
  | { type: 'selectTool'; tool: Tool }
  | { type: 'selectAll' }
  | { type: 'selectColor'; color: string }
  | { type: 'selectFillColor'; color: string | null }
  | { type: 'selectColorTarget'; target: ColorTarget }
  | { type: 'startEyedropper'; target: ColorTarget }
  | { type: 'updateLineWidth'; width: number }
  | { type: 'updateTextOutline'; textOutline: TextOutlineStyle }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'clearAll' }
  | { type: 'toggleWhiteboard' }
  | { type: 'copy' }
  | { type: 'copyShortcut' }
  | { type: 'paste' }
  | { type: 'togglePenetration' }
  | { type: 'togglePin' }
  | { type: 'exitDrawing' }

export function emitToolbarAction(action: ToolbarAction): void {
  void import('@tauri-apps/api/event').then(({ emit }) => emit(TOOLBAR_ACTION_EVENT, action))
}

export function emitOverlayState(state: OverlayStateSync): void {
  void import('@tauri-apps/api/event').then(({ emit }) => emit(OVERLAY_STATE_EVENT, state))
}

export function emitToolbarPanelHeight(height: number): void {
  void import('@tauri-apps/api/event').then(({ emit }) => emit(TOOLBAR_PANEL_HEIGHT_EVENT, Math.ceil(height)))
}
