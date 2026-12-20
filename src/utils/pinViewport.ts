/**
 * Geometry and wheel math for the pinned-image window.
 *
 * A pin is sized in CSS pixels but backed by a native-resolution bitmap: one
 * bitmap pixel maps to one device pixel, so a 100% pin is `imageWidth / dpr`
 * CSS pixels wide. Keeping this math out of the Vue component makes zoom,
 * opacity and pointer anchoring testable without a Tauri window.
 */

export const PIN_MIN_ZOOM = 0.1
export const PIN_MAX_ZOOM = 4
/** Keep the visible image at least this wide, in CSS pixels. */
export const PIN_MIN_IMAGE_CSS_WIDTH = 40
export const PIN_MIN_OPACITY = 0.1
export const PIN_MAX_OPACITY = 1

const WHEEL_NOTCH = 100
const ZOOM_STEP = 1.12
const OPACITY_STEP = 0.05

export type PinSize = { width: number; height: number }
export type PinPoint = { x: number; y: number }

function safeScale(deviceScale: number): number {
  return Number.isFinite(deviceScale) && deviceScale > 0 ? deviceScale : 1
}

/**
 * Wheel deltas arrive in pixels, lines or pages depending on the device.
 * Clamp so a single coarse notch cannot jump the whole zoom range.
 */
export function normalizeWheelDelta(deltaY: number, deltaMode = 0): number {
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? 100 : 1
  const delta = (Number.isFinite(deltaY) ? deltaY : 0) * unit
  return Math.max(-240, Math.min(240, delta))
}

/** Multiplicative zoom for one wheel event: wheel up zooms in. */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const notches = normalizeWheelDelta(deltaY, deltaMode) / WHEEL_NOTCH
  return Math.pow(ZOOM_STEP, -notches)
}

/** Opacity after one wheel event: wheel up increases opacity. */
export function wheelOpacity(current: number, deltaY: number, deltaMode = 0): number {
  const base = Number.isFinite(current) ? current : PIN_MAX_OPACITY
  const notches = normalizeWheelDelta(deltaY, deltaMode) / WHEEL_NOTCH
  const next = base - notches * OPACITY_STEP
  return Math.round(Math.max(PIN_MIN_OPACITY, Math.min(PIN_MAX_OPACITY, next)) * 100) / 100
}

export function clampPinZoom(zoom: number, min = PIN_MIN_ZOOM, max = PIN_MAX_ZOOM): number {
  if (!Number.isFinite(zoom)) return 1
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  return Math.max(lo, Math.min(hi, zoom))
}

/** Never let the image shrink below a usable size, even for tiny captures. */
export function minPinZoom(imageWidth: number, deviceScale = 1): number {
  const width = Math.max(1, imageWidth)
  return Math.max(PIN_MIN_ZOOM, (PIN_MIN_IMAGE_CSS_WIDTH * safeScale(deviceScale)) / width)
}

/** Window size (image + transparent glow padding) at a given zoom. */
export function pinWindowSizeForZoom(
  imageWidth: number,
  imageHeight: number,
  zoom: number,
  deviceScale = 1,
  pad = 0,
): PinSize {
  const scale = safeScale(deviceScale)
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1
  const width = (Math.max(1, imageWidth) * z) / scale + pad * 2
  const height = (Math.max(1, imageHeight) * z) / scale + pad * 2
  return {
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
  }
}

/** Zoom represented by the current window width (1 = one bitmap pixel per device pixel). */
export function pinZoomFromWindow(windowWidth: number, imageWidth: number, deviceScale = 1, pad = 0): number {
  if (!(imageWidth > 0)) return 1
  const nativeCssWidth = imageWidth / safeScale(deviceScale)
  const imageCssWidth = Math.max(1, windowWidth - pad * 2)
  return imageCssWidth / nativeCssWidth
}

/** Largest zoom that still fits the given work area, capped at 100%. */
export function fitPinZoom(
  imageWidth: number,
  imageHeight: number,
  deviceScale: number,
  pad: number,
  maxWidth: number,
  maxHeight: number,
): number {
  const scale = safeScale(deviceScale)
  const availableWidth = Math.max(1, maxWidth - pad * 2)
  const availableHeight = Math.max(1, maxHeight - pad * 2)
  const byWidth = (availableWidth * scale) / Math.max(1, imageWidth)
  const byHeight = (availableHeight * scale) / Math.max(1, imageHeight)
  return Math.max(0, Math.min(1, byWidth, byHeight))
}

/**
 * Top-left window position that keeps the image point under the pointer fixed
 * while the window changes size (and possibly its transparent margin).
 */
export function anchoredPinPosition(args: {
  windowX: number
  windowY: number
  oldWindowWidth: number
  oldWindowHeight: number
  newWindowWidth: number
  newWindowHeight: number
  cursorX: number
  cursorY: number
  oldPad: number
  newPad: number
}): PinPoint {
  const oldPad = args.oldPad
  const newPad = args.newPad
  const oldImageWidth = Math.max(1, args.oldWindowWidth - oldPad * 2)
  const oldImageHeight = Math.max(1, args.oldWindowHeight - oldPad * 2)
  const newImageWidth = Math.max(1, args.newWindowWidth - newPad * 2)
  const newImageHeight = Math.max(1, args.newWindowHeight - newPad * 2)
  const fractionX = Math.max(0, Math.min(1, (args.cursorX - oldPad) / oldImageWidth))
  const fractionY = Math.max(0, Math.min(1, (args.cursorY - oldPad) / oldImageHeight))
  return {
    x: Math.round(args.windowX + args.cursorX - newPad - fractionX * newImageWidth),
    y: Math.round(args.windowY + args.cursorY - newPad - fractionY * newImageHeight),
  }
}

/**
 * Top-left window position, in physical pixels, for a pin that follows a pen or
 * touch pointer. The pointer travels in CSS screen pixels and the window is placed
 * in physical pixels, so the offset from the press point is scaled once.
 */
export function draggedPinPosition(args: {
  startWindow: PinPoint
  startPointer: PinPoint
  pointer: PinPoint
  deviceScale: number
}): PinPoint {
  const scale = safeScale(args.deviceScale)
  return {
    x: Math.round(args.startWindow.x + (args.pointer.x - args.startPointer.x) * scale),
    y: Math.round(args.startWindow.y + (args.pointer.y - args.startPointer.y) * scale),
  }
}

/**
 * Symmetric transparent margin needed so the native window is at least as
 * large as a toolbar box even when the image is smaller than the toolbar.
 * The toolbar is clamped against the window edge in CSS, so it may overlap
 * the transparent margin (or a tiny image) instead of forcing a large
 * invisible hit area around the pin. Returns a whole CSS pixel count.
 */
export function pinLayoutPad(
  contentWidth: number,
  contentHeight: number,
  toolbar: { width: number; height: number; offset: number },
): number {
  const need = Math.max(
    (toolbar.width - Math.max(0, contentWidth)) / 2,
    (toolbar.height - Math.max(0, contentHeight)) / 2,
  )
  return need > 0.01 ? Math.ceil(need) : 0
}
