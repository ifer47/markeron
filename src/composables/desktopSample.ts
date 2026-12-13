import { invoke } from '@tauri-apps/api/core'
import { parseZoomFrame } from '../utils/staticZoom'
import type { MosaicRect } from '../utils/mosaic'

/** A preview read must never hide the overlay (it runs while the pointer is down). */
export interface DesktopSampleOptions {
  requireExclusion?: boolean
}

/**
 * Read the desktop pixels under `rect` for a mosaic fill (M).
 *
 * `rect` is in overlay CSS pixels; the backend maps it onto the frame it reads, so no DPI
 * or monitor math happens here. Returns null when the read is unavailable — a screenshot
 * is in progress, the session is not drawing, or the platform refuses the capture — and
 * the caller paints a flat block instead of leaving a hole in the annotation.
 */
export async function sampleDesktopRegion(
  rect: MosaicRect,
  options: DesktopSampleOptions = {},
): Promise<HTMLCanvasElement | null> {
  let frame
  try {
    const body = await invoke<ArrayBuffer | Uint8Array | number[]>('sample_region', {
      request: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        allowHide: options.requireExclusion !== true,
      },
    })
    frame = parseZoomFrame(body)
  } catch {
    return null
  }
  if (!frame) return null

  const canvas = document.createElement('canvas')
  canvas.width = frame.width
  canvas.height = frame.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0)
  return shrinkSample(canvas)
}

/**
 * Longest side kept for a mosaic crop.
 *
 * Cells target ~16 across the short side and are capped at 18 CSS px, so even a
 * 4K-resolution crop paints a small tile grid instead of tens of MB of pixels.
 */
const SAMPLE_MAX_SIDE_PX = 512

function shrinkSample(source: HTMLCanvasElement): HTMLCanvasElement {
  const longest = Math.max(source.width, source.height)
  if (longest <= SAMPLE_MAX_SIDE_PX) return source
  const scale = SAMPLE_MAX_SIDE_PX / longest
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return source
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}
