/**
 * ZoomIt-style static zoom (issue #92): pure geometry, input and IPC helpers.
 *
 * Flow: the zoom shortcut freezes the screen into a source bitmap; the pointer pans and
 * the wheel / arrow keys zoom (phase `pan`); a left click freezes the magnified view so
 * the normal drawing tools work on top of it (phase `draw`). Esc (or the wheel) while
 * drawing bakes the ink into the frozen frame and goes back to panning; Esc while panning
 * leaves zoom and brings back the annotations that were on screen before.
 */

export type ZoomPhase = 'off' | 'pan' | 'draw'

/** Overlay mode before the zoom shortcut; zoom hands the session back to it on exit. */
export type ZoomRestoreMode = 'hidden' | 'drawing' | 'penetration' | 'preserved'

export const ZOOM_MIN = 1
export const ZOOM_MAX = 8
/** Zoom level the entrance animation settles on. */
export const ZOOM_INITIAL = 2
/** Multiplicative change per wheel notch or arrow press. */
export const ZOOM_STEP = 1.25
/** Wheel delta (CSS px) that counts as one notch; trackpads deliver many small deltas. */
export const ZOOM_WHEEL_NOTCH = 100
/** Line-mode wheel events (`deltaMode === 1`) report lines, not pixels. */
const WHEEL_LINE_PX = 33

export interface ZoomPoint {
  x: number
  y: number
}

export interface ZoomSize {
  width: number
  height: number
}

export interface ZoomRect extends ZoomPoint, ZoomSize {}

export function clampZoom(scale: number): number {
  if (!Number.isFinite(scale)) return ZOOM_MIN
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale))
}

/** One zoom step in or out (`direction` +1 = in), clamped to the zoom range. */
export function stepZoom(scale: number, direction: 1 | -1, steps = 1): number {
  return clampZoom(clampZoom(scale) * ZOOM_STEP ** (direction * steps))
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/**
 * Part of the frozen screen (viewport CSS units) shown at `scale`.
 *
 * The focus point keeps its relative position: the pointer at the right edge shows the
 * right edge of the screen, the pointer in the middle shows the middle. Moving the
 * pointer therefore pans across the whole screen without ever revealing empty space.
 */
export function zoomSourceRect(focus: ZoomPoint, viewport: ZoomSize, scale: number): ZoomRect {
  const s = clampZoom(scale)
  const vw = Math.max(0, viewport.width)
  const vh = Math.max(0, viewport.height)
  const width = vw / s
  const height = vh / s
  const fx = clamp(focus.x, 0, vw)
  const fy = clamp(focus.y, 0, vh)
  return {
    x: clamp(fx * (1 - 1 / s), 0, vw - width),
    y: clamp(fy * (1 - 1 / s), 0, vh - height),
    width,
    height,
  }
}

/**
 * Exponential approach of `current` to `target` over `dtMs` (frame-rate independent).
 * Snaps once the remaining gap is invisible, so the animation loop can stop.
 */
export function easeZoomToward(current: number, target: number, dtMs: number, timeConstantMs = 70): number {
  if (!Number.isFinite(current)) return target
  if (!(dtMs > 0) || !(timeConstantMs > 0)) return current
  const next = current + (target - current) * (1 - Math.exp(-dtMs / timeConstantMs))
  return Math.abs(target - next) < 0.002 ? target : next
}

/**
 * Pan smoothing time constant for a zoom level. At high zoom one pointer pixel moves the
 * view by `scale - 1` pixels, which makes small text impossible to aim at; easing the
 * view toward the pointer calms that. At 2x and below the view follows the pointer 1:1.
 */
export function panSmoothingMs(scale: number): number {
  return Math.max(0, clampZoom(scale) - 2) * 12
}

/** Frame-rate independent approach of a point; snaps once within a sub-pixel distance. */
export function easePointToward(
  current: ZoomPoint,
  target: ZoomPoint,
  dtMs: number,
  timeConstantMs: number,
): ZoomPoint {
  if (!(timeConstantMs > 0)) return { ...target }
  if (!(dtMs > 0)) return { ...current }
  const k = 1 - Math.exp(-dtMs / timeConstantMs)
  const x = current.x + (target.x - current.x) * k
  const y = current.y + (target.y - current.y) * k
  return Math.hypot(target.x - x, target.y - y) < 0.05 ? { ...target } : { x, y }
}

/**
 * Accumulate wheel deltas into whole zoom steps.
 *
 * Returns how many steps to apply (positive = zoom in, i.e. wheel up) and the remainder
 * to carry into the next event, so a trackpad swipe zooms as far as a mouse notch does.
 */
export function consumeWheelSteps(carry: number, deltaY: number, deltaMode = 0): { steps: number; carry: number } {
  const pixels = deltaMode === 1 ? deltaY * WHEEL_LINE_PX : deltaMode === 2 ? deltaY * ZOOM_WHEEL_NOTCH : deltaY
  if (!Number.isFinite(pixels)) return { steps: 0, carry }
  const total = carry + pixels
  const notches = Math.trunc(total / ZOOM_WHEEL_NOTCH)
  return { steps: notches === 0 ? 0 : -notches, carry: total - notches * ZOOM_WHEEL_NOTCH }
}

/**
 * Zoom level for a new zoom: the last level used in this run, so a presenter does not
 * re-zoom every time. A last level of 1x (fully zoomed out) would look like nothing
 * happened, so that falls back to the default.
 */
export function initialZoomLevel(lastLevel: number | null | undefined): number {
  if (typeof lastLevel !== 'number' || !Number.isFinite(lastLevel) || lastLevel <= ZOOM_MIN) return ZOOM_INITIAL
  return clampZoom(lastLevel)
}

/** `2`, `2.4`, `8`: one decimal, no trailing `.0` (the caller adds the `×`). */
export function formatZoomLevel(scale: number): string {
  return String(Number(clampZoom(scale).toFixed(1)))
}

/** Which end of the zoom range a step ran into, if any. */
export function zoomLimitHit(before: number, after: number, direction: 1 | -1): 'max' | 'min' | null {
  if (after !== before) return null
  if (direction > 0 && after >= ZOOM_MAX) return 'max'
  if (direction < 0 && after <= ZOOM_MIN) return 'min'
  return null
}

/**
 * Map the visible part of the frozen screen (viewport CSS units, from `zoomSourceRect`)
 * to pixels of the source bitmap. Used to bake ink drawn on a zoomed view back into the
 * frozen frame, so it keeps its place when the view zooms or pans again.
 */
export function viewRectToSourcePixels(rect: ZoomRect, viewport: ZoomSize, source: ZoomSize): ZoomRect {
  const sx = viewport.width > 0 ? source.width / viewport.width : 0
  const sy = viewport.height > 0 ? source.height / viewport.height : 0
  return { x: rect.x * sx, y: rect.y * sy, width: rect.width * sx, height: rect.height * sy }
}

/**
 * `lock`: freeze the view (the key names the tool already in use).
 * `lockAndPass`: freeze the view, then let the drawing shortcuts switch the tool.
 */
export type ZoomKeyIntent =
  | 'exit'
  | 'resumePan'
  | 'zoomIn'
  | 'zoomOut'
  | 'copy'
  | 'lock'
  | 'lockAndPass'
  | 'block'
  | 'pass'

export interface ZoomKeyContext {
  phase: ZoomPhase
  /** A text box, the color panel or a selection owns Esc while drawing on the zoomed view. */
  localEscape?: boolean
  /** The key is a tool shortcut: for the tool in use, or for another tool. */
  toolKey?: 'current' | 'other' | null
}

type ZoomKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'> & { code?: string }

/**
 * What a key press does while zoom is on.
 *
 * Panning swallows every key except Esc, the zoom keys and Space, so tool shortcuts cannot
 * draw onto a view that is still moving. Drawing on the frozen view keeps the normal keys
 * but blocks the ones that would leave the zoomed scene (whiteboard W, click-through X).
 */
export function zoomKeyIntent(e: ZoomKey, ctx: ZoomKeyContext): ZoomKeyIntent {
  if (ctx.phase === 'off') return 'pass'
  // Esc unwinds one level at a time: local UI → back to panning → leave zoom.
  if (e.key === 'Escape') {
    if (ctx.phase === 'pan') return 'exit'
    return ctx.localEscape ? 'pass' : 'resumePan'
  }
  if (ctx.phase === 'pan') {
    // Mod+C copies the magnified view (Ctrl on Windows, ⌘ on macOS).
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'c' || e.key === 'C')) return 'copy'
    if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') return 'zoomIn'
    if (e.key === 'ArrowDown' || e.key === '-' || e.key === '_') return 'zoomOut'
    // Space opens the toolbar over the magnified view on purpose; it draws nothing.
    if (e.key === ' ') return 'pass'
    // A tool key while panning means "draw here with that tool": freeze, then switch.
    // Re-pressing the current tool must not reach the shortcuts (it would cycle its cursor).
    if (!e.ctrlKey && !e.metaKey && !e.altKey && ctx.toolKey) {
      return ctx.toolKey === 'current' ? 'lock' : 'lockAndPass'
    }
    return 'block'
  }
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey
  // W / X (and its ` alias, same single-character rule as the drawing shortcuts) would
  // leave the zoomed scene.
  const backquote = e.code === 'Backquote' && e.key.length === 1
  if (plain && (e.key === 'w' || e.key === 'W' || e.key === 'x' || e.key === 'X' || backquote)) {
    return 'block'
  }
  return 'pass'
}

export function normalizeZoomRestoreMode(value: unknown): ZoomRestoreMode {
  return value === 'hidden' || value === 'penetration' || value === 'preserved' ? value : 'drawing'
}

export interface ZoomFrame {
  width: number
  height: number
  pixels: Uint8ClampedArray<ArrayBuffer>
}

const FRAME_HEADER_LEN = 8

/** Header names for `submit_capture_frame`; must match `src-tauri/src/capture.rs`. */
export const CAPTURE_FRAME_WIDTH_HEADER = 'x-frame-width'
export const CAPTURE_FRAME_HEIGHT_HEADER = 'x-frame-height'

/**
 * Headers for the raw Alt+S zoom frame (Alt+S during zoom). The pixels go as the bare
 * IPC body, so the 4K buffer from `getImageData` is sent as-is instead of being copied
 * behind a size prefix.
 */
export function captureFrameHeaders(width: number, height: number): Record<string, string> {
  return {
    [CAPTURE_FRAME_WIDTH_HEADER]: String(Math.max(0, Math.trunc(width))),
    [CAPTURE_FRAME_HEIGHT_HEADER]: String(Math.max(0, Math.trunc(height))),
  }
}

/**
 * Decode the `zoom_capture` IPC body: `[width u32 LE][height u32 LE][RGBA8 pixels]`.
 * Returns null for a truncated or malformed frame instead of painting garbage.
 */
export function parseZoomFrame(body: ArrayBuffer | ArrayBufferView | number[] | null | undefined): ZoomFrame | null {
  if (!body) return null
  let bytes: Uint8Array
  if (body instanceof ArrayBuffer) bytes = new Uint8Array(body)
  else if (ArrayBuffer.isView(body)) bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  else if (Array.isArray(body)) bytes = Uint8Array.from(body)
  else return null
  if (bytes.byteLength < FRAME_HEADER_LEN) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, FRAME_HEADER_LEN)
  const width = view.getUint32(0, true)
  const height = view.getUint32(4, true)
  if (width === 0 || height === 0) return null
  if (bytes.byteLength - FRAME_HEADER_LEN !== width * height * 4) return null
  return {
    width,
    height,
    // A view, not a copy: a 4K frame is ~33 MB. IPC bodies are never shared buffers.
    pixels: new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset + FRAME_HEADER_LEN, width * height * 4),
  }
}
