import { describe, expect, it } from 'vitest'
import { resolveSelectionMode } from './selectionMode'

describe('selectionMode', () => {
  it('defaults to the rectangle marquee', () => {
    expect(resolveSelectionMode()).toBe('rect')
    expect(resolveSelectionMode({})).toBe('rect')
  })

  it('reads a persisted lasso mode', () => {
    expect(resolveSelectionMode({ selectionMode: 'lasso' })).toBe('lasso')
  })

  it('ignores an unknown persisted value', () => {
    expect(resolveSelectionMode({ selectionMode: 'bogus' as never })).toBe('rect')
  })
})
