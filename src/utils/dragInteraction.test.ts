import { describe, expect, it } from 'vitest'
import { canStartElementDrag, elementHoverGrabsFill } from './dragInteraction'

describe('elementHoverGrabsFill', () => {
  it('lets the select tool grab a filled block anywhere inside', () => {
    expect(elementHoverGrabsFill({ isSelectTool: true, dragMode: 'off' })).toBe(true)
    expect(elementHoverGrabsFill({ isSelectTool: true, dragMode: 'hover' })).toBe(true)
  })

  it('lets Ctrl/Command drag grab a filled block anywhere inside', () => {
    expect(elementHoverGrabsFill({ isSelectTool: false, dragMode: 'modifier' })).toBe(true)
  })

  it('keeps hover drag on the outline so plain strokes can be drawn inside a block', () => {
    expect(elementHoverGrabsFill({ isSelectTool: false, dragMode: 'hover' })).toBe(false)
    expect(elementHoverGrabsFill({ isSelectTool: false, dragMode: 'off' })).toBe(false)
  })
})

describe('canStartElementDrag', () => {
  const base = {
    dragMode: 'hover' as const,
    hasHoveredElement: true,
    modifierDown: false,
  }

  it('returns false when drag mode is off', () => {
    expect(canStartElementDrag({ ...base, dragMode: 'off' })).toBe(false)
  })

  it('returns false when not over an element', () => {
    expect(canStartElementDrag({ ...base, hasHoveredElement: false })).toBe(false)
  })

  it('allows hover drag in hover mode', () => {
    expect(canStartElementDrag({ ...base, modifierDown: false })).toBe(true)
  })

  it('requires modifier in modifier mode', () => {
    expect(canStartElementDrag({ ...base, dragMode: 'modifier', modifierDown: false })).toBe(false)
    expect(canStartElementDrag({ ...base, dragMode: 'modifier', modifierDown: true })).toBe(true)
  })
})
