import { shallowRef } from 'vue'

/**
 * Freeze frame the overlay webview already holds for the current Alt+S (static zoom,
 * issue #92): the magnified view with its ink, as a GPU canvas.
 *
 * `DrawingOverlay` and `CaptureOverlay` live in the same webview. Painting this canvas
 * lets the capture UI appear as soon as it mounts, instead of waiting for Rust to bake
 * the frame and round-trip a full-screen preview PNG. Rust still receives the pixels
 * for copy / pin / save; the preview PNG simply replaces this stand-in when it lands.
 */
export const localCaptureFrame = shallowRef<HTMLCanvasElement | null>(null)

export function setLocalCaptureFrame(canvas: HTMLCanvasElement | null) {
  localCaptureFrame.value = canvas && canvas.width > 0 && canvas.height > 0 ? canvas : null
}

export function clearLocalCaptureFrame() {
  localCaptureFrame.value = null
}
