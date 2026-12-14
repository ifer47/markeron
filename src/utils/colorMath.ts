export interface RgbColor {
  r: number
  g: number
  b: number
}

export interface HsvColor {
  /** Hue in [0, 360). */
  h: number
  /** Saturation in [0, 100]. */
  s: number
  /** Value (brightness) in [0, 100]. */
  v: number
}

export function clampRgbChannel(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(255, Math.round(value)))
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, value))
}

export function normalizeHue(h: number): number {
  if (!Number.isFinite(h)) return 0
  const mod = h % 360
  return mod < 0 ? mod + 360 : mod
}

/** Parse a 6-digit hex string with or without a leading `#` into uppercase `#RRGGBB`. */
export function parseHexInput(raw: string): string | null {
  const trimmed = raw.trim().replace(/^#/, '')
  if (!/^[0-9a-fA-F]{6}$/.test(trimmed)) return null
  return `#${trimmed.toUpperCase()}`
}

export function hexToRgb(hex: string): RgbColor | null {
  const normalized = parseHexInput(hex)
  if (!normalized) return null
  const num = Number.parseInt(normalized.slice(1), 16)
  return {
    r: (num >> 16) & 0xff,
    g: (num >> 8) & 0xff,
    b: num & 0xff,
  }
}

export function rgbToHex(rgb: RgbColor): string {
  const toByte = (n: number) => clampRgbChannel(n).toString(16).padStart(2, '0').toUpperCase()
  return `#${toByte(rgb.r)}${toByte(rgb.g)}${toByte(rgb.b)}`
}

export function rgbToHsv(rgb: RgbColor): HsvColor {
  const r = clampRgbChannel(rgb.r) / 255
  const g = clampRgbChannel(rgb.g) / 255
  const b = clampRgbChannel(rgb.b) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const delta = max - min

  let h = 0
  if (delta > 0) {
    if (max === r) {
      h = 60 * (((g - b) / delta) % 6)
    } else if (max === g) {
      h = 60 * ((b - r) / delta + 2)
    } else {
      h = 60 * ((r - g) / delta + 4)
    }
  }
  if (h < 0) h += 360

  const s = max === 0 ? 0 : (delta / max) * 100
  const v = max * 100
  return { h, s, v }
}

export function hsvToRgb(hsv: HsvColor): RgbColor {
  const h = normalizeHue(hsv.h)
  const s = clampPercent(hsv.s) / 100
  const v = clampPercent(hsv.v) / 100

  const c = v * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = v - c

  let r1 = 0
  let g1 = 0
  let b1 = 0
  if (h < 60) {
    r1 = c
    g1 = x
  } else if (h < 120) {
    r1 = x
    g1 = c
  } else if (h < 180) {
    g1 = c
    b1 = x
  } else if (h < 240) {
    g1 = x
    b1 = c
  } else if (h < 300) {
    r1 = x
    b1 = c
  } else {
    r1 = c
    b1 = x
  }

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  }
}

export function hsvToHex(hsv: HsvColor): string {
  return rgbToHex(hsvToRgb(hsv))
}
