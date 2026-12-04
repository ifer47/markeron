import { describe, expect, it } from 'vitest'
import { pinFileName } from './pinFileName'

describe('pinFileName', () => {
  it('formats local date and time as a sortable PNG name', () => {
    // Local-time constructor keeps getters in the same zone as the user.
    expect(pinFileName(new Date(2026, 11, 4, 15, 30, 12))).toBe('MarkerOn-pin-20261204-153012.png')
  })

  it('zero-pads every component', () => {
    expect(pinFileName(new Date(2026, 0, 2, 3, 4, 5))).toBe('MarkerOn-pin-20260102-030405.png')
  })
})
