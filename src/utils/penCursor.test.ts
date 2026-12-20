import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PEN_CURSOR_ROTATION,
  nextPenCursorStyle,
  normalizePenCursorRotation,
  resolvePenCursorRotation,
  resolvePenCursorStyle,
} from './penCursor'

describe('penCursor', () => {
  it('defaults to pen icon', () => {
    expect(resolvePenCursorStyle()).toBe('pen')
  })

  it('reads explicit penCursorStyle', () => {
    expect(resolvePenCursorStyle({ penCursorStyle: 'dot' })).toBe('dot')
    expect(resolvePenCursorStyle({ penCursorStyle: 'pen' })).toBe('pen')
  })

  it('cycles pen ↔ dot', () => {
    expect(nextPenCursorStyle('pen')).toBe('dot')
    expect(nextPenCursorStyle('dot')).toBe('pen')
  })
})

describe('penCursorRotation', () => {
  it('defaults to the original tilted look', () => {
    expect(DEFAULT_PEN_CURSOR_ROTATION).toBe(32)
    expect(resolvePenCursorRotation()).toBe(32)
    expect(resolvePenCursorRotation({})).toBe(32)
  })

  it('reads an explicit angle', () => {
    expect(resolvePenCursorRotation({ penCursorRotation: 0 })).toBe(0)
    expect(resolvePenCursorRotation({ penCursorRotation: 90 })).toBe(90)
    expect(resolvePenCursorRotation({ penCursorRotation: 105 })).toBe(105)
    expect(resolvePenCursorRotation({ penCursorRotation: 359 })).toBe(359)
  })

  it('rounds, wraps and rejects invalid values', () => {
    expect(normalizePenCursorRotation(104.6)).toBe(105)
    expect(normalizePenCursorRotation(360)).toBe(0)
    expect(normalizePenCursorRotation(400)).toBe(40)
    expect(normalizePenCursorRotation(-15)).toBe(345)
    expect(normalizePenCursorRotation('90')).toBe(32)
    expect(normalizePenCursorRotation(Number.NaN)).toBe(32)
    expect(normalizePenCursorRotation(Number.POSITIVE_INFINITY)).toBe(32)
  })
})
