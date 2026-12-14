<script setup lang="ts">
/**
 * Static zoom view (issue #92): paints a magnified part of the frozen screen.
 *
 * `pan`: on top of the drawing canvases; the pointer pans, the wheel zooms, a left click
 * asks the parent to freeze the view (`lock`). `draw`: behind the drawing canvases as a
 * still backdrop, ignoring pointer input so the normal tools work on top of it.
 */
import { onMounted, onUnmounted, ref, watch } from 'vue'
import {
  ZOOM_MIN,
  clampZoom,
  consumeWheelSteps,
  easePointToward,
  easeZoomToward,
  panSmoothingMs,
  stepZoom,
  zoomLimitHit,
  zoomSourceRect,
  type ZoomPhase,
  type ZoomPoint,
  type ZoomRect,
} from '../utils/staticZoom'

const props = defineProps<{
  /** Frozen screen (desktop + ink) in device pixels. */
  source: HTMLCanvasElement
  phase: Exclude<ZoomPhase, 'off'>
  /** Pointer position when zoom started (viewport CSS px). */
  initialFocus: ZoomPoint
  /** Level the entrance animation settles on. */
  initialScale: number
}>()

const emit = defineEmits<{
  lock: [point: ZoomPoint]
  /** A zoom step changed the target level, or ran into one end of the range. */
  zoomChange: [change: { scale: number; limit: 'max' | 'min' | null }]
}>()

const canvasRef = ref<HTMLCanvasElement | null>(null)
/** Rendered scale (animates) and the scale it is heading for. */
let scale = ZOOM_MIN
let targetScale = clampZoom(props.initialScale)
/** Pointer position (raw) and the point the view is centred on (eased toward the pointer). */
let pointer: ZoomPoint = { ...props.initialFocus }
let focus: ZoomPoint = { ...props.initialFocus }
let wheelCarry = 0
let rafId: number | null = null
let lastFrameAt = 0
/** Set while the exit animation runs; resolves once the view is back at 1x. */
let exitDone: (() => void) | null = null
let exitTimer: ReturnType<typeof setTimeout> | null = null
/** Normal zoom easing, and the quicker one used on the way out. */
const ZOOM_EASE_MS = 70
const EXIT_EASE_MS = 40
/** Upper bound for the exit animation so Esc never feels stuck. */
const EXIT_MAX_MS = 320

function viewportSize() {
  return { width: window.innerWidth, height: window.innerHeight }
}

function syncCanvasSize(canvas: HTMLCanvasElement) {
  const dpr = window.devicePixelRatio || 1
  const { width, height } = viewportSize()
  const w = Math.max(1, Math.round(width * dpr))
  const h = Math.max(1, Math.round(height * dpr))
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
}

function render(quality: ImageSmoothingQuality = 'high') {
  const canvas = canvasRef.value
  const source = props.source
  if (!canvas || source.width === 0 || source.height === 0) return
  syncCanvasSize(canvas)
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const viewport = viewportSize()
  if (viewport.width <= 0 || viewport.height <= 0) return
  const rect = zoomSourceRect(focus, viewport, scale)
  // Source pixels per viewport CSS px (the frame may be a device-pixel bitmap).
  const sx = source.width / viewport.width
  const sy = source.height / viewport.height
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = quality
  ctx.drawImage(source, rect.x * sx, rect.y * sy, rect.width * sx, rect.height * sy, 0, 0, canvas.width, canvas.height)
}

function settled() {
  return scale === targetScale && focus.x === pointer.x && focus.y === pointer.y
}

function finishExit() {
  if (exitTimer !== null) clearTimeout(exitTimer)
  exitTimer = null
  const done = exitDone
  exitDone = null
  done?.()
}

function tick(now: number) {
  rafId = null
  const dt = lastFrameAt === 0 ? 16 : Math.min(64, now - lastFrameAt)
  lastFrameAt = now
  scale = easeZoomToward(scale, targetScale, dt, exitDone ? EXIT_EASE_MS : ZOOM_EASE_MS)
  // While drawing the view is frozen; only panning eases toward the pointer.
  if (props.phase === 'pan') focus = easePointToward(focus, pointer, dt, panSmoothingMs(scale))
  // Use faster bilinear filtering while animating; finish every settled or locked frame at high quality.
  const willContinue = !settled() && props.phase === 'pan'
  render(willContinue ? 'medium' : 'high')
  if (exitDone && scale === targetScale) finishExit()
  if (willContinue) {
    rafId = requestAnimationFrame(tick)
  } else {
    lastFrameAt = 0
  }
}

function scheduleRender() {
  if (rafId !== null) return
  rafId = requestAnimationFrame(tick)
}

/** Stop every animation on what is displayed right now (what the user aimed at). */
function freezeView() {
  if (rafId !== null) cancelAnimationFrame(rafId)
  rafId = null
  lastFrameAt = 0
  targetScale = scale
  pointer = { ...focus }
  render()
}

/** Zoom in (+1) or out (-1) by whole steps; used by the arrow keys and the wheel. */
function zoomBy(direction: 1 | -1, steps = 1) {
  if (exitDone) return
  const before = targetScale
  targetScale = stepZoom(targetScale, direction, steps)
  emit('zoomChange', { scale: targetScale, limit: zoomLimitHit(before, targetScale, direction) })
  scheduleRender()
}

/** Feed a wheel event (also used when the parent hands a draw-phase wheel back to pan). */
function zoomByWheel(e: WheelEvent) {
  const result = consumeWheelSteps(wheelCarry, e.deltaY, e.deltaMode)
  wheelCarry = result.carry
  if (result.steps !== 0) zoomBy(result.steps > 0 ? 1 : -1, Math.abs(result.steps))
}

function onPointerMove(e: PointerEvent) {
  if (props.phase !== 'pan' || exitDone) return
  pointer = { x: e.clientX, y: e.clientY }
  scheduleRender()
}

function onPointerDown(e: PointerEvent) {
  if (props.phase !== 'pan' || e.button !== 0 || exitDone) return
  e.preventDefault()
  freezeView()
  emit('lock', { x: e.clientX, y: e.clientY })
}

/** Freeze from the keyboard (a tool key while panning). */
function lockAtPointer() {
  if (props.phase !== 'pan' || exitDone) return
  const at = { ...pointer }
  freezeView()
  emit('lock', at)
}

/** Zoom back out to 1x before the layer goes away, so leaving zoom is not a jump cut. */
function animateOut(): Promise<void> {
  if (exitDone) return Promise.resolve()
  return new Promise<void>((resolve) => {
    exitDone = resolve
    targetScale = ZOOM_MIN
    pointer = { ...focus }
    exitTimer = setTimeout(finishExit, EXIT_MAX_MS)
    scheduleRender()
  })
}

function onWheel(e: WheelEvent) {
  if (props.phase !== 'pan') return
  e.preventDefault()
  zoomByWheel(e)
}

function onResize() {
  render()
}

/** Part of the frozen screen on display (viewport CSS units). */
function viewRect(): ZoomRect {
  return zoomSourceRect(focus, viewportSize(), scale)
}

/** Repaint after the parent changed the source pixels (baked ink). */
function refresh() {
  render()
}

/** The magnified view as currently painted (for copying the zoomed view). */
function viewCanvas(): HTMLCanvasElement | null {
  // If capture/copy triggers mid-animation while the last painted frame used medium quality,
  // repaint one crisp high-quality frame before handing the canvas to the caller.
  if (rafId !== null) render('high')
  return canvasRef.value
}

watch(
  () => props.phase,
  (phase) => {
    // Back to panning: continue from the frozen view, not from a stale pointer.
    if (phase === 'pan') {
      pointer = { ...focus }
      scheduleRender()
    }
  },
)

watch(
  () => props.source,
  () => {
    targetScale = clampZoom(targetScale)
    scheduleRender()
  },
)

onMounted(() => {
  window.addEventListener('resize', onResize)
  render()
  scheduleRender()
})

onUnmounted(() => {
  window.removeEventListener('resize', onResize)
  if (rafId !== null) cancelAnimationFrame(rafId)
  rafId = null
  finishExit()
})

defineExpose({ zoomBy, zoomByWheel, viewCanvas, viewRect, refresh, lockAtPointer, animateOut })
</script>

<template>
  <canvas
    ref="canvasRef"
    class="zoom-layer absolute top-0 left-0 w-full h-full"
    :class="phase === 'pan' ? 'zoom-layer--pan' : 'zoom-layer--draw'"
    style="contain: strict"
    @pointermove="onPointerMove"
    @pointerdown="onPointerDown"
    @wheel="onWheel"
    @contextmenu.prevent
  />
</template>

<style scoped>
.zoom-layer--pan {
  /* Above the drawing canvases, below the toast (100003) and the custom cursor
     (100010): the pan hint / zoom level / "copied" feedback must stay readable. */
  z-index: 100002;
  cursor: zoom-in;
  pointer-events: auto;
  touch-action: none;
}

.zoom-layer--draw {
  pointer-events: none;
}
</style>
