import { describe, expect, it } from 'vitest'
import { clampRgbChannel, hexToRgb, hsvToHex, hsvToRgb, parseHexInput, rgbToHex, rgbToHsv } from './colorMath'

describe('colorMath', () => {
  it('clamps RGB channels into 0..255 integers', () => {
    expect(clampRgbChannel(-10)).toBe(0)
    expect(clampRgbChannel(300)).toBe(255)
    expect(clampRgbChannel(127.6)).toBe(128)
    expect(clampRgbChannel(Number.NaN)).toBe(0)
  })

  it('parses hex input with or without leading hash', () => {
    expect(parseHexInput('ff3b30')).toBe('#FF3B30')
    expect(parseHexInput(' #007aff ')).toBe('#007AFF')
    expect(parseHexInput('#12345')).toBeNull()
    expect(parseHexInput('#ZZZZZZ')).toBeNull()
  })

  it('converts between hex and rgb cleanly', () => {
    expect(hexToRgb('#FF3B30')).toEqual({ r: 255, g: 59, b: 48 })
    expect(rgbToHex({ r: 255, g: 59, b: 48 })).toBe('#FF3B30')
    expect(rgbToHex({ r: 0, g: 0, b: 0 })).toBe('#000000')
    expect(rgbToHex({ r: 255, g: 255, b: 255 })).toBe('#FFFFFF')
    expect(hexToRgb('nope')).toBeNull()
  })

  it('round-trips representative colors between RGB and HSV', () => {
    const samples = ['#FF3B30', '#FF6B35', '#FFCC02', '#34C759', '#007AFF', '#5856D6', '#FFFFFF', '#000000', '#1A8C7E']
    for (const hex of samples) {
      const rgb = hexToRgb(hex)!
      const hsv = rgbToHsv(rgb)
      const back = hsvToRgb(hsv)
      expect(Math.abs(back.r - rgb.r)).toBeLessThanOrEqual(1)
      expect(Math.abs(back.g - rgb.g)).toBeLessThanOrEqual(1)
      expect(Math.abs(back.b - rgb.b)).toBeLessThanOrEqual(1)
    }
  })

  it('converts primary HSV hues to expected hex', () => {
    expect(hsvToHex({ h: 0, s: 100, v: 100 })).toBe('#FF0000')
    expect(hsvToHex({ h: 120, s: 100, v: 100 })).toBe('#00FF00')
    expect(hsvToHex({ h: 240, s: 100, v: 100 })).toBe('#0000FF')
    expect(hsvToHex({ h: 360, s: 100, v: 100 })).toBe('#FF0000')
  })
})
