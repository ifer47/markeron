export type Point = { x: number; y: number }
export type Rect = { x: number; y: number; width: number; height: number }
export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export const RESIZE_HANDLES: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

export function normalizeRect(start: Point, current: Point): Rect {
  return {
    x: Math.min(start.x, current.x),
    y: Math.min(start.y, current.y),
    width: Math.abs(current.x - start.x),
    height: Math.abs(current.y - start.y),
  }
}

export function clampRect(rect: Rect, viewportWidth: number, viewportHeight: number): Rect {
  const left = Math.max(0, Math.min(rect.x, viewportWidth))
  const top = Math.max(0, Math.min(rect.y, viewportHeight))
  const right = Math.max(left, Math.min(rect.x + rect.width, viewportWidth))
  const bottom = Math.max(top, Math.min(rect.y + rect.height, viewportHeight))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export function moveRect(rect: Rect, dx: number, dy: number, viewportWidth: number, viewportHeight: number): Rect {
  const x = Math.max(0, Math.min(rect.x + dx, viewportWidth - rect.width))
  const y = Math.max(0, Math.min(rect.y + dy, viewportHeight - rect.height))
  return { ...rect, x, y }
}

export function resizeRect(
  rect: Rect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  viewportWidth: number,
  viewportHeight: number,
): Rect {
  let left = rect.x
  let top = rect.y
  let right = rect.x + rect.width
  let bottom = rect.y + rect.height

  if (handle.includes('w')) left += dx
  if (handle.includes('e')) right += dx
  if (handle.includes('n')) top += dy
  if (handle.includes('s')) bottom += dy

  left = Math.max(0, Math.min(left, viewportWidth))
  top = Math.max(0, Math.min(top, viewportHeight))
  right = Math.max(0, Math.min(right, viewportWidth))
  bottom = Math.max(0, Math.min(bottom, viewportHeight))

  return {
    x: Math.min(left, right),
    y: Math.min(top, bottom),
    width: Math.abs(right - left),
    height: Math.abs(bottom - top),
  }
}

export function pointInRect(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
}

export function hitTestHandle(rect: Rect, x: number, y: number, tolerance = 8): ResizeHandle | null {
  const left = rect.x
  const right = rect.x + rect.width
  const top = rect.y
  const bottom = rect.y + rect.height
  const nearLeft = Math.abs(x - left) <= tolerance
  const nearRight = Math.abs(x - right) <= tolerance
  const nearTop = Math.abs(y - top) <= tolerance
  const nearBottom = Math.abs(y - bottom) <= tolerance
  const insideX = x >= left - tolerance && x <= right + tolerance
  const insideY = y >= top - tolerance && y <= bottom + tolerance

  if (nearLeft && nearTop) return 'nw'
  if (nearRight && nearTop) return 'ne'
  if (nearLeft && nearBottom) return 'sw'
  if (nearRight && nearBottom) return 'se'
  if (nearTop && insideX) return 'n'
  if (nearBottom && insideX) return 's'
  if (nearLeft && insideY) return 'w'
  if (nearRight && insideY) return 'e'
  return null
}

/** Pointer travel (CSS px per axis) a press may jitter before moving or resizing the selection. */
export const DRAG_SLOP = 3
/** Whether the pointer has left the click dead zone around the press point. */
export function exceedsDragSlop(start: Point, p: Point, slop = DRAG_SLOP): boolean {
  return Math.abs(p.x - start.x) > slop || Math.abs(p.y - start.y) > slop
}
/**
 * Whether a double-click should pin the selection.
 *
 * `clickStreak` counts consecutive presses that released without reshaping the
 * selection; the browser also reports a drag followed by a quick click as a
 * double-click, which must not pin. Handles stay reserved for resizing.
 */
export function isPinDoubleClick(rect: Rect | null, p: Point, clickStreak: number): boolean {
  if (clickStreak < 2 || !rect || rect.width < 2 || rect.height < 2) return false
  if (hitTestHandle(rect, p.x, p.y)) return false
  return pointInRect(rect, p.x, p.y)
}
export function physicalSize(rect: Rect, scaleX: number, scaleY: number): { width: number; height: number } {
  return {
    width: Math.max(0, Math.round(rect.width * scaleX)),
    height: Math.max(0, Math.round(rect.height * scaleY)),
  }
}

/** Render size for a native-resolution preview: one image pixel per device pixel. */
export function previewCssSize(
  pixelWidth: number,
  pixelHeight: number,
  deviceScale: number,
): { width: number; height: number } {
  const scale = deviceScale > 0 ? deviceScale : 1
  return {
    width: pixelWidth / scale,
    height: pixelHeight / scale,
  }
}
