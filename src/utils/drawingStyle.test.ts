import { describe, expect, it } from 'vitest'
import { resolveDrawingStyle } from './drawingStyle'

describe('drawingStyle', () => {
  it('returns defaults when general config is missing or empty', () => {
    expect(resolveDrawingStyle()).toEqual({
      drawingColor: null,
      shapeFillColor: null,
      shapeFill: 0,
    })
    expect(resolveDrawingStyle({})).toEqual({
      drawingColor: null,
      shapeFillColor: null,
      shapeFill: 0,
    })
  })

  it('normalizes valid hex colors and snaps fill opacity to nearest preset', () => {
    expect(
      resolveDrawingStyle({
        drawingColor: ' #007aff ',
        shapeFillColor: '#34c759',
        shapeFill: 0.3,
      }),
    ).toEqual({
      drawingColor: '#007AFF',
      shapeFillColor: '#34C759',
      shapeFill: 0.25,
    })
  })

  it('ignores invalid colors and malformed fill values', () => {
    expect(
      resolveDrawingStyle({
        drawingColor: 'invalid',
        shapeFillColor: 42,
        shapeFill: '50%',
      }),
    ).toEqual({
      drawingColor: null,
      shapeFillColor: null,
      shapeFill: 0,
    })

    expect(resolveDrawingStyle({ shapeFill: true })).toEqual({
      drawingColor: null,
      shapeFillColor: null,
      shapeFill: 1,
    })

    expect(resolveDrawingStyle({ shapeFill: -0.5 })).toEqual({
      drawingColor: null,
      shapeFillColor: null,
      shapeFill: 0,
    })
  })
})
