import type { DragMode } from './dragMode'

export interface ElementDragGateOptions {
  dragMode: DragMode
  hasHoveredElement: boolean
  modifierDown: boolean
}

/**
 * Whether the interior of a filled rect / ellipse counts as "over the element" for
 * hover and drag. The select tool and Ctrl/Command drag grab the whole block, since a
 * plain drag never moves anything there. Hover drag keeps the outline only, so a plain
 * drag inside a block still draws on top of it instead of moving it.
 */
export function elementHoverGrabsFill(opts: { isSelectTool: boolean; dragMode: DragMode }): boolean {
  return opts.isSelectTool || opts.dragMode === 'modifier'
}

/** Whether a pointer down should start dragging an existing element (scheme A). */
export function canStartElementDrag(opts: ElementDragGateOptions): boolean {
  if (opts.dragMode === 'off' || !opts.hasHoveredElement) return false
  if (opts.dragMode === 'hover') return true
  return opts.modifierDown
}
