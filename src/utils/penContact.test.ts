import { describe, expect, it } from 'vitest'
import { isAirPenSample } from './penContact'

describe('isAirPenSample', () => {
  it('treats a hovering pen as in the air', () => {
    expect(isAirPenSample({ pointerType: 'pen', buttons: 0, pressure: 0 })).toBe(true)
    expect(isAirPenSample({ pointerType: 'pen', buttons: 0 })).toBe(true)
  })

  it('treats tip contact as touching, including a light press', () => {
    expect(isAirPenSample({ pointerType: 'pen', buttons: 1, pressure: 0 })).toBe(false)
    expect(isAirPenSample({ pointerType: 'pen', buttons: 1, pressure: 0.4 })).toBe(false)
    expect(isAirPenSample({ pointerType: 'pen', buttons: 1 | 2, pressure: 0.4 })).toBe(false)
  })

  it('keeps a sample that reports pressure but no button bit', () => {
    expect(isAirPenSample({ pointerType: 'pen', buttons: 0, pressure: 0.5 })).toBe(false)
  })

  it('keeps a barrel or eraser chord so a held button can still drag', () => {
    expect(isAirPenSample({ pointerType: 'pen', buttons: 2, pressure: 0 })).toBe(false)
    expect(isAirPenSample({ pointerType: 'pen', buttons: 32, pressure: 0 })).toBe(false)
  })

  it('leaves mouse and touch to the button-up event', () => {
    expect(isAirPenSample({ pointerType: 'mouse', buttons: 0, pressure: 0 })).toBe(false)
    expect(isAirPenSample({ pointerType: 'touch', buttons: 0, pressure: 0 })).toBe(false)
    expect(isAirPenSample({ buttons: 0, pressure: 0 })).toBe(false)
  })
})
