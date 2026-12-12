import type { SelectionMode } from '../composables/drawingTypes'

/** Persisted select-tool shape; missing or unknown values fall back to the rectangle marquee. */
export function resolveSelectionMode(general?: { selectionMode?: SelectionMode }): SelectionMode {
  return general?.selectionMode === 'lasso' ? 'lasso' : 'rect'
}
