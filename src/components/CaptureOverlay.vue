<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useI18n } from '../i18n'
import {
  clampRect,
  exceedsDragSlop,
  hitTestHandle,
  isPinDoubleClick,
  moveRect,
  normalizeRect,
  pointInRect,
  previewCssSize,
  resizeRect,
  type Point,
  type Rect,
  type ResizeHandle,
} from '../utils/captureGeometry'
import { noteStableViewportSample } from '../utils/overlayViewport'
import { localCaptureFrame } from '../composables/captureLocalFrame'
import { isMacOS } from '../utils/platform'

const props = withDefaults(
  defineProps<{
    generation?: number
    /** When true, keep the drawing hold until a freeze frame actually paints. */
    expectFreeze?: boolean
  }>(),
  { expectFreeze: false },
)

const emit = defineEmits<{
  frameReady: []
}>()

type DragAction =
  | { type: 'new'; start: Point; keepIfUnmoved: boolean; moved: boolean }
  | { type: 'move'; start: Point; origin: Rect; moved: boolean }
  | { type: 'resize'; start: Point; origin: Rect; handle: ResizeHandle; moved: boolean }

const { t } = useI18n()

const viewportWidth = ref(window.innerWidth)
const viewportHeight = ref(window.innerHeight)
const deviceScale = ref(window.devicePixelRatio || 1)

const selection = ref<Rect | null>(null)
const drag = ref<DragAction | null>(null)
/** Consecutive presses released without reshaping the selection (double-click to pin). */
let clickStreak = 0
const hoverHandle = ref<ResizeHandle | null>(null)
const lastPointer = ref<Point | null>(null)
const ready = ref(false)
const busy = ref(false)
const error = ref('')
/** Resting selection follows the window under the pointer until the first press. */
const hoverResting = ref(false)
const defaultRect = ref<Rect | null>(null)
/** Frozen top-level window bounds (front to back) for local hover hit testing. */
const frozenWindows = ref<Rect[]>([])
const frozenWindowsLoaded = ref(false)
/** Paints the zoom frame the overlay already holds until the preview <img> takes over. */
const localFrameCanvas = ref<HTMLCanvasElement | null>(null)
const previewUrl = ref('')
/** Token guards load/error events from a previous freeze preview. */
const previewToken = ref(0)
/** Intrinsic pixel size of the freeze PNG (native monitor resolution). */
const previewPixels = ref<{ width: number; height: number } | null>(null)
/** Hide the freeze `<img>` until it decodes, so a bad src cannot paint a broken icon. */
const previewVisible = ref(false)
/** CaptureResult published (ink baked) — Alt+D can proceed before preview encodes. */
const bufferReady = ref(false)
/** Configured pin shortcut shown on the toolbar (Alt+D by default). */
const pinShortcut = ref('Alt+D')

const hasSelection = computed(() => {
  const rect = selection.value
  return !!rect && rect.width >= 2 && rect.height >= 2
})

/** Empty-state chrome is only for a cleared selection. Startup keeps
 * `selection` null until the work-area rect arrives; painting it then flashes
 * the hint and hides it again once that rect is applied. */
const showEmptyState = computed(() => ready.value && !selection.value)

const displaySize = computed(() => {
  const rect = selection.value
  if (!rect) return { width: 0, height: 0 }
  return {
    width: Math.max(0, Math.round(rect.width * deviceScale.value)),
    height: Math.max(0, Math.round(rect.height * deviceScale.value)),
  }
})

/** Draw the native-resolution freeze at exactly one image pixel per device pixel.
 * Stretching it to 100% of a rounded CSS viewport reintroduces the softness the
 * preview downscale used to cause on 125% / 150% / Retina displays. */
const previewFrameStyle = computed(() => {
  const pixels = previewPixels.value
  if (!pixels) return undefined
  const { width, height } = previewCssSize(pixels.width, pixels.height, deviceScale.value)
  return { width: `${width}px`, height: `${height}px` }
})

function defaultSelectionRect(): Rect {
  const base = defaultRect.value
  if (base && base.width >= 2 && base.height >= 2) {
    return clampRect(base, viewportWidth.value, viewportHeight.value)
  }
  return {
    x: 0,
    y: 0,
    width: viewportWidth.value,
    height: viewportHeight.value,
  }
}

function rectsDiffer(a: Rect, b: Rect) {
  return (
    Math.abs(a.x - b.x) > 0.5 ||
    Math.abs(a.y - b.y) > 0.5 ||
    Math.abs(a.width - b.width) > 0.5 ||
    Math.abs(a.height - b.height) > 0.5
  )
}

/** Replace the resting selection only when its geometry actually changed. */
function applyRestingSelection() {
  const next = defaultSelectionRect()
  const current = selection.value
  if (!current || rectsDiffer(current, next)) selection.value = next
  hoverResting.value = true
}

watch([viewportWidth, viewportHeight], () => {
  if (!hoverResting.value) return
  if (lastPointer.value) scheduleHover(lastPointer.value)
  else applyRestingSelection()
})

const cursor = computed(() => {
  if (drag.value?.type === 'resize') return handleCursor(drag.value.handle)
  if (hoverHandle.value) return handleCursor(hoverHandle.value)
  if (hoverResting.value) return 'crosshair'
  const rect = selection.value
  const p = lastPointer.value
  if (rect && p && pointInRect(rect, p.x, p.y)) return 'move'
  return 'crosshair'
})

const toolbarTop = computed(() => {
  const rect = selection.value
  const gap = 8
  const toolbarHeight = 46
  if (!rect) return '0px'
  let top = rect.y + rect.height + gap
  if (top + toolbarHeight > viewportHeight.value) {
    top = rect.y - toolbarHeight - gap
  }
  if (top < gap) {
    top = Math.max(gap, rect.y + rect.height - toolbarHeight - gap)
  }
  return `${Math.round(top)}px`
})

const toolbarOffset = computed(() => {
  const rect = selection.value
  if (!rect) return 0
  const half = 210
  const center = Math.min(Math.max(rect.x + rect.width / 2, half), Math.max(half, viewportWidth.value - half))
  return center - viewportWidth.value / 2
})

const sizeHintStyle = computed(() => {
  const rect = selection.value
  if (!rect) return {}
  const top = rect.y > 30 ? rect.y - 26 : rect.y + 8
  const left = Math.min(Math.max(0, rect.x), Math.max(0, viewportWidth.value - 160))
  return { top: `${Math.round(top)}px`, left: `${Math.round(left)}px` }
})

function handleCursor(handle: ResizeHandle): string {
  switch (handle) {
    case 'n':
    case 's':
      return 'ns-resize'
    case 'e':
    case 'w':
      return 'ew-resize'
    case 'nw':
    case 'se':
      return 'nwse-resize'
    case 'ne':
    case 'sw':
      return 'nesw-resize'
  }
}

function pointOf(event: PointerEvent): Point {
  return { x: event.clientX, y: event.clientY }
}

/** First frozen window (front to back) containing the point, clamped to the viewport. */
function frozenWindowAt(p: Point): Rect | null {
  for (const rect of frozenWindows.value) {
    if (p.x >= rect.x && p.x < rect.x + rect.width && p.y >= rect.y && p.y < rect.y + rect.height) {
      return clampRect(rect, viewportWidth.value, viewportHeight.value)
    }
  }
  return null
}

/** Final hover hit test for a press: the frozen snapshot is synchronous, so a
 * fast move A→B cannot lock the throttled query's stale A. */
function hoverRectAt(p: Point): Rect | null {
  const hit = frozenWindowAt(p)
  if (hit) return hit
  // A miss means desktop/taskbar, or a snapshot that failed to load.
  return frozenWindowsLoaded.value ? defaultSelectionRect() : null
}

function updateViewport() {
  viewportWidth.value = window.innerWidth
  viewportHeight.value = window.innerHeight
  deviceScale.value = window.devicePixelRatio || 1
}

function onPointerDown(event: PointerEvent) {
  if (!ready.value || busy.value || event.button !== 0) return
  const p = pointOf(event)
  lastPointer.value = p
  error.value = ''

  const rect = selection.value
  if (hoverResting.value) {
    // The hover selection is a preview, not a movable object: a click locks it
    // in place, while a drag starts a fresh region from the press point.
    // Re-hit synchronously at the actual press point so a fast move to another
    // window cannot keep the previous throttled hover rect.
    const locked = hoverRectAt(p)
    if (locked) selection.value = locked
    hoverResting.value = false
    drag.value = { type: 'new', start: p, keepIfUnmoved: true, moved: false }
  } else if (rect) {
    const handle = hitTestHandle(rect, p.x, p.y)
    if (handle) {
      drag.value = { type: 'resize', start: p, origin: { ...rect }, handle, moved: false }
    } else if (pointInRect(rect, p.x, p.y)) {
      drag.value = { type: 'move', start: p, origin: { ...rect }, moved: false }
    } else {
      drag.value = { type: 'new', start: p, keepIfUnmoved: false, moved: false }
    }
  } else {
    drag.value = { type: 'new', start: p, keepIfUnmoved: false, moved: false }
  }

  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  event.preventDefault()
}

function onPointerMove(event: PointerEvent) {
  if (!ready.value) return
  const p = pointOf(event)
  lastPointer.value = p

  if (!drag.value) {
    if (hoverResting.value) {
      hoverHandle.value = null
      scheduleHover(p)
    } else {
      hoverHandle.value = selection.value ? hitTestHandle(selection.value, p.x, p.y) : null
    }
    return
  }

  const action = drag.value
  if (action.type === 'new') {
    const next = clampRect(normalizeRect(action.start, p), viewportWidth.value, viewportHeight.value)
    if (next.width < 2 && next.height < 2) return
    if (!action.moved) {
      drag.value = { ...action, moved: true }
    }
    selection.value = next
    hoverHandle.value = null
    return
  }
  // A click on the selection must not nudge it, or a double-click to pin would
  // read as a move and the pinned region would shift by the jitter.
  if (!action.moved) {
    if (!exceedsDragSlop(action.start, p)) return
    drag.value = { ...action, moved: true }
  }
  if (action.type === 'move') {
    selection.value = moveRect(
      action.origin,
      p.x - action.start.x,
      p.y - action.start.y,
      viewportWidth.value,
      viewportHeight.value,
    )
  } else {
    selection.value = resizeRect(
      action.origin,
      action.handle,
      p.x - action.start.x,
      p.y - action.start.y,
      viewportWidth.value,
      viewportHeight.value,
    )
  }
  hoverHandle.value = null
}

function finishDrag(event?: PointerEvent) {
  if (event) {
    try {
      ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
    } catch {
      /* pointer already released */
    }
  }
  if (!drag.value) return
  const action = drag.value
  drag.value = null
  clickStreak = action.moved ? 0 : clickStreak + 1
  if (action.type === 'new' && !action.moved) {
    // A click (rather than a drag) keeps the hovered window locked in place.
    if (!action.keepIfUnmoved) selection.value = null
    return
  }
  const rect = selection.value
  if (!rect || rect.width < 2 || rect.height < 2) {
    if (action.type === 'new' && action.keepIfUnmoved) {
      applyRestingSelection()
    } else {
      selection.value = null
    }
  }
}

function onPointerUp(event: PointerEvent) {
  finishDrag(event)
}

function onPointerCancel(event: PointerEvent) {
  finishDrag(event)
  clickStreak = 0
}

/** A toolbar press never reaches finishDrag; it must still break a selection click run. */
function onToolbarPointerDown() {
  clickStreak = 0
}

/** Double-clicking inside the selection pins it, same as the toolbar Pin button. */
function onDoubleClick(event: MouseEvent) {
  if (!ready.value || busy.value || hoverResting.value || event.button !== 0) return
  if (!isPinDoubleClick(selection.value, { x: event.clientX, y: event.clientY }, clickStreak)) return
  clickStreak = 0
  event.preventDefault()
  void runAction('pin')
}

const HOVER_INTERVAL_MS = 50
let hoverTimer: ReturnType<typeof setTimeout> | null = null
let hoverPending: Point | null = null
let hoverSeq = 0
let lastHoverAt = 0

/** Ask the backend which window is under the pointer, at most every 50ms. */
function scheduleHover(p: Point) {
  if (!ready.value || !hoverResting.value || drag.value || busy.value) return
  hoverPending = p
  if (hoverTimer) return
  const wait = Math.max(0, HOVER_INTERVAL_MS - (performance.now() - lastHoverAt))
  hoverTimer = setTimeout(() => {
    hoverTimer = null
    void runHover()
  }, wait)
}

async function runHover() {
  const p = hoverPending
  hoverPending = null
  if (!p || !hoverResting.value || drag.value || busy.value) return
  const epoch = captureUiEpoch
  const seq = ++hoverSeq
  lastHoverAt = performance.now()
  let rect: Rect | null = null
  if (frozenWindowsLoaded.value) {
    rect = frozenWindowAt(p)
  } else {
    try {
      rect = await invoke<Rect | null>('capture_hover_rect', { x: p.x, y: p.y })
    } catch {
      rect = null
    }
  }
  if (seq !== hoverSeq || epoch !== captureUiEpoch || !hoverResting.value || drag.value || busy.value) return
  // A miss (desktop, taskbar, bake-ink) falls back to the work area.
  const next =
    rect && rect.width >= 2 && rect.height >= 2
      ? clampRect(rect, viewportWidth.value, viewportHeight.value)
      : defaultSelectionRect()
  if (!selection.value || rectsDiffer(selection.value, next)) selection.value = next
}

/** Right-click returns a locked/dragged selection to the moving hover preview. */
function resetHover() {
  if (!ready.value || busy.value) return
  clickStreak = 0
  hoverSeq += 1
  hoverPending = null
  if (hoverTimer) {
    clearTimeout(hoverTimer)
    hoverTimer = null
  }
  applyRestingSelection()
  if (lastPointer.value) scheduleHover(lastPointer.value)
}

/** Bake-ink: pin as soon as the composited CaptureResult exists. Preview BMP is
 * display-only and must not gate Alt+D. */
function freezeReadyForOutput() {
  return !props.expectFreeze || bufferReady.value || !!previewUrl.value
}

let pendingOutput: 'copy' | 'pin' | null = null
/** Separate from `busy` so queuing Alt+D can show「处理中」without blocking the real invoke. */
let actionInFlight = false

async function runAction(action: 'copy' | 'pin') {
  if (!ready.value || busy.value || actionInFlight || !hasSelection.value || !selection.value) return
  if (!freezeReadyForOutput()) {
    // Show processing immediately while the freeze/ink buffer catches up.
    pendingOutput = action
    busy.value = true
    error.value = ''
    return
  }
  actionInFlight = true
  pendingOutput = null
  busy.value = true
  error.value = ''
  updateViewport()
  // Let Vue paint「处理中…」before the heavy capture_pin IPC runs.
  await nextTick()
  try {
    const payload = {
      generation: captureUiGeneration,
      selection: selection.value,
      viewportWidth: viewportWidth.value,
      viewportHeight: viewportHeight.value,
    }
    if (action === 'copy') {
      await invoke('capture_copy', payload)
      busy.value = false
    } else {
      // The pin webview normally releases this overlay after its image loads.
      // A backend watchdog also releases it; this timer is a last-resort UI
      // unlock if IPC is still responsive. Esc remains available while busy.
      if (pinReleaseTimer) clearTimeout(pinReleaseTimer)
      pinReleaseTimer = setTimeout(() => {
        pinReleaseTimer = null
        busy.value = false
        void invoke('hide_capture_window', { generation: payload.generation }).catch(() => {})
      }, 5000)
      // The pin webview hides this overlay only after its image has decoded,
      // so the pinned image appears without a white flash or empty gap.
      await invoke('capture_pin', payload)
    }
  } catch (err) {
    console.error('Screenshot action failed:', err)
    if (pinReleaseTimer) {
      clearTimeout(pinReleaseTimer)
      pinReleaseTimer = null
    }
    error.value = t('capture.failed')
    busy.value = false
  } finally {
    actionInFlight = false
  }
}

function flushPendingOutput() {
  if (!pendingOutput || !freezeReadyForOutput() || actionInFlight) return
  const action = pendingOutput
  pendingOutput = null
  busy.value = false
  void runAction(action)
}

async function cancelCapture() {
  const generation = captureUiGeneration >= 0 ? captureUiGeneration : props.generation
  if (generation === undefined) return
  // Pin/copy can block the overlay IPC while "processing"; always allow Esc to
  // dismiss, even if the in-flight command has not returned yet.
  pendingOutput = null
  actionInFlight = false
  if (pinReleaseTimer) {
    clearTimeout(pinReleaseTimer)
    pinReleaseTimer = null
  }
  busy.value = false
  await invoke('capture_cancel', { generation }).catch(() => {})
}

function onKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    // The drawing surface stays mounted underneath capture. It must not
    // interpret the same Esc as an instruction to exit drawing too.
    event.stopImmediatePropagation()
    void cancelCapture()
    return
  }
  if (!ready.value) return
  const mod = event.ctrlKey || event.metaKey
  if (event.key === 'Enter' || (mod && event.key.toLowerCase() === 'c')) {
    if (!hasSelection.value) return
    event.preventDefault()
    event.stopImmediatePropagation()
    void runAction('copy')
    return
  }
}

let disposed = false
const cleanups: (() => void)[] = []

// listen() is asynchronous. A quick cancel/remount must not leave the old
// component listening with its own (often work-area-sized) selection.
function keepListener(stop: () => void) {
  if (disposed) stop()
  else cleanups.push(stop)
  return !disposed
}
let pinReleaseTimer: ReturnType<typeof setTimeout> | null = null
/** Bumped on each start/unmount so a stalled show_capture_window cannot block later captures. */
let captureUiEpoch = 0
/** Generation already applied. A second delivery must not tear the selection down. */
let captureUiGeneration = -1

let previewRequest = 0
let previewPath = ''
let previewInDataUrl = false

function showPreview(path: string, generation?: number) {
  if (!path) return
  if (generation !== undefined && generation !== captureUiGeneration) return
  // The start query and the event often deliver the same path. Re-arming the
  // <img> would hide the already-painted freeze for a frame.
  if (path === previewPath && previewUrl.value) return
  previewVisible.value = false
  previewPixels.value = null
  previewPath = path
  previewInDataUrl = false
  ++previewRequest
  previewToken.value += 1
  // Stream the full-resolution PNG through the temp-file protocol instead of
  // base64-ing it over IPC. At native resolution that string can be tens of MB
  // on a 4K/5K display. `onPreviewError` falls back to a data URL once.
  previewUrl.value = convertFileSrc(path, 'markeron')
  flushPendingOutput()
}

function markBufferReady() {
  bufferReady.value = true
  flushPendingOutput()
}

function notifyFrameReady() {
  emit('frameReady')
}

/**
 * Static zoom: the frame is already in this webview, so paint it now and release the
 * drawing hold, instead of waiting for Rust to bake it and send a 4K preview PNG back.
 * It is not the desktop, so there are no windows to hover-select either.
 */
function paintLocalFrame() {
  const source = localCaptureFrame.value
  const target = localFrameCanvas.value
  if (!source || !target) return
  target.width = source.width
  target.height = source.height
  target.getContext('2d')?.drawImage(source, 0, 0)
  frozenWindows.value = []
  frozenWindowsLoaded.value = true
  notifyFrameReady()
}

watch([localCaptureFrame, localFrameCanvas], paintLocalFrame, { flush: 'post' })

function onPreviewSettled(event: Event) {
  const image = event.target as HTMLImageElement
  if (Number(image.dataset.previewToken) !== previewToken.value) return
  if (image.naturalWidth > 0 && image.naturalHeight > 0) {
    previewPixels.value = { width: image.naturalWidth, height: image.naturalHeight }
  }
  previewVisible.value = true
  notifyFrameReady()
}

async function onPreviewError(event: Event) {
  const image = event.target as HTMLImageElement
  if (Number(image.dataset.previewToken) !== previewToken.value) return
  // Protocol load failed (older WebView2 builds had trouble with captured
  // images). Retry once as a data URL before giving up.
  if (previewPath && !previewInDataUrl) {
    previewInDataUrl = true
    const request = previewRequest
    const epoch = captureUiEpoch
    try {
      const dataUrl = await invoke<string>('capture_preview_data_url', { path: previewPath })
      if (request === previewRequest && epoch === captureUiEpoch && dataUrl) {
        previewUrl.value = dataUrl
        flushPendingOutput()
        return
      }
    } catch (err) {
      console.error('capture preview data url failed:', err)
    }
  }
  // Drop the src so WebView2's broken-image glyph cannot sit in the top-left.
  previewUrl.value = ''
  previewPixels.value = null
  previewVisible.value = false
  // Bake-ink sessions must keep drawing pixels visible if the freeze img fails;
  // releasing the hold would punch through to a bare desktop without ink.
  if (!props.expectFreeze) {
    notifyFrameReady()
  }
}

async function syncPreview(epoch: number) {
  try {
    const path = await invoke<string | null>('get_capture_preview')
    // A newer capture may have started while this invoke was in flight; its
    // preview must not be replaced by this session's late answer.
    if (epoch !== captureUiEpoch) return
    if (path) showPreview(path, captureUiGeneration)
  } catch {
    /* preview not ready yet; the event will deliver it */
  }
}

function viewportKey() {
  if (window.innerWidth < 2 || window.innerHeight < 2) return ''
  return `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio || 1}`
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      resolve()
    }
    // Prefer the next paint. The timeout only unsticks environments where rAF
    // never runs; it is longer than a frame so WebView2 still samples after paint.
    const timer = setTimeout(done, 50)
    const raf = globalThis.requestAnimationFrame
    if (typeof raf === 'function') {
      raf(() => {
        clearTimeout(timer)
        done()
      })
    }
  })
}

/**
 * WebView2 keeps the previous monitor's CSS size for a few frames after the
 * overlay is shown. Painting the selection before that settles flashes it at
 * the old position.
 */
async function settleCaptureViewport(staleKey: string, epoch: number) {
  const maxFrames = isMacOS() ? 4 : 8
  const neededStable = isMacOS() ? 1 : 2
  const allowStaleAfterSamples = isMacOS() ? 0 : 3
  let state = { last: '', stable: 0 }
  for (let i = 0; i < maxFrames; i++) {
    if (epoch !== captureUiEpoch) return
    await nextFrame()
    if (epoch !== captureUiEpoch) return
    updateViewport()
    const next = noteStableViewportSample(viewportKey(), state, {
      neededStable,
      staleKey,
      sampleIndex: i,
      allowStaleAfterSamples,
    })
    state = next
    if (next.accepted) return
  }
}

async function startCaptureUi(generation: number) {
  if (disposed || !Number.isFinite(generation)) return
  // The DOM event, the Tauri listener, and the show watchdog all deliver the
  // same generation. Rebuilding the selection flashes the rect already on screen.
  if (generation === captureUiGeneration) return
  captureUiGeneration = generation
  const epoch = ++captureUiEpoch
  const staleKey = viewportKey()
  ready.value = false
  pendingOutput = null
  actionInFlight = false
  // The window may have been resized while hidden for this monitor.
  updateViewport()
  selection.value = null
  drag.value = null
  clickStreak = 0
  hoverHandle.value = null
  lastPointer.value = null
  hoverResting.value = false
  hoverSeq += 1
  hoverPending = null
  if (hoverTimer) {
    clearTimeout(hoverTimer)
    hoverTimer = null
  }
  frozenWindows.value = []
  frozenWindowsLoaded.value = false
  previewUrl.value = ''
  previewPixels.value = null
  previewVisible.value = false
  previewPath = ''
  previewInDataUrl = false
  ++previewRequest
  previewToken.value += 1
  bufferReady.value = false
  busy.value = false
  error.value = ''
  if (pinReleaseTimer) {
    clearTimeout(pinReleaseTimer)
    pinReleaseTimer = null
  }
  defaultRect.value = null
  if (!localCaptureFrame.value) {
    // A zoom frame covers the whole screen: `defaultRect` stays null so the resting
    // selection is the full viewport instead of the work area (which excludes the
    // taskbar) or the window under the cursor.
    try {
      const rect = await invoke<Rect | null>('get_capture_default_rect')
      if (epoch !== captureUiEpoch) return
      defaultRect.value = rect && rect.width >= 2 && rect.height >= 2 ? rect : null
    } catch {
      if (epoch !== captureUiEpoch) return
      defaultRect.value = null
    }
  }
  let initialHoverRect: Rect | null = null
  if (localCaptureFrame.value) {
    // Zoom frame: no desktop windows to snap to, so skip both IPC round trips.
    frozenWindows.value = []
    frozenWindowsLoaded.value = true
  } else {
    // Freeze-time window snapshot: the crop and the hit test must refer to the
    // same moment, so a window that moves or closes afterwards cannot widen the
    // selection to the whole work area.
    try {
      const rects = await invoke<Rect[] | null>('get_capture_window_rects')
      if (epoch !== captureUiEpoch) return
      if (Array.isArray(rects)) {
        frozenWindows.value = rects.filter((rect) => rect && rect.width >= 2 && rect.height >= 2)
        frozenWindowsLoaded.value = true
      } else {
        frozenWindows.value = []
        frozenWindowsLoaded.value = false
      }
    } catch {
      if (epoch !== captureUiEpoch) return
      frozenWindows.value = []
      frozenWindowsLoaded.value = false
    }
    // Resolve the window under the cursor before the overlay paints so the first
    // frame already shows the hovered window instead of the work area.
    try {
      const rect = await invoke<Rect | null>('capture_hover_rect_at_cursor')
      if (epoch !== captureUiEpoch) return
      initialHoverRect = rect && rect.width >= 2 && rect.height >= 2 ? rect : null
    } catch {
      if (epoch !== captureUiEpoch) return
      initialHoverRect = null
    }
  }
  await nextTick()
  if (epoch !== captureUiEpoch) return
  try {
    await invoke('show_capture_window', { generation })
    if (epoch === captureUiEpoch) {
      await syncPreview(epoch)
      // Live-desktop captures have no freeze img — release the drawing hold now.
      // Bake-ink captures must wait for the preview <img> load (or keep holding).
      if (!previewUrl.value && !props.expectFreeze) {
        notifyFrameReady()
      }
    }
  } catch (err) {
    console.error('Failed to show capture overlay:', err)
    if (!props.expectFreeze) {
      notifyFrameReady()
    }
  }
  if (epoch !== captureUiEpoch) return
  await settleCaptureViewport(staleKey, epoch)
  if (epoch !== captureUiEpoch) return
  updateViewport()
  applyRestingSelection()
  if (initialHoverRect) {
    selection.value = clampRect(initialHoverRect, viewportWidth.value, viewportHeight.value)
  }
  ready.value = true
}

function requestPinFromShortcut() {
  if (!ready.value) return
  void runAction('pin')
}

/** The pin shortcut is user-configurable; the toolbar must show the live value. */
async function syncPinShortcut() {
  try {
    const config = await invoke<{ shortcuts?: { pinFromClipboard?: string } }>('get_config')
    const value = config?.shortcuts?.pinFromClipboard?.trim()
    if (value) pinShortcut.value = value
  } catch {
    /* keep the platform default label */
  }
}

async function init() {
  updateViewport()
  window.addEventListener('resize', updateViewport)
  window.addEventListener('keydown', onKeyDown, true)
  void syncPinShortcut()
  const stopCapture = await listen<{ generation: number } | number>('capture-started', (event) => {
    const payload = event.payload
    const generation = typeof payload === 'number' ? payload : payload?.generation
    if (!Number.isFinite(generation)) return
    void startCaptureUi(generation as number)
  })
  if (!keepListener(stopCapture)) return
  // Same DOM path the Rust watchdog uses when Tauri listen callbacks die after HMR.
  const onDomCaptureStarted = (event: Event) => {
    const detail = (event as CustomEvent<{ generation: number } | number>).detail
    const generation = typeof detail === 'number' ? detail : Number(detail?.generation)
    if (!Number.isFinite(generation)) return
    void startCaptureUi(generation)
  }
  window.addEventListener('marketon-capture-started', onDomCaptureStarted)
  cleanups.push(() => {
    window.removeEventListener('marketon-capture-started', onDomCaptureStarted)
  })
  const stopPreview = await listen<string | { path: string; generation?: number }>('capture-preview-ready', (event) => {
    const payload = event.payload
    if (typeof payload === 'string') showPreview(payload)
    else if (payload?.path) showPreview(payload.path, payload.generation)
  })
  if (!keepListener(stopPreview)) return
  const stopBufferReady = await listen('capture-buffer-ready', () => {
    markBufferReady()
  })
  if (!keepListener(stopBufferReady)) return
  const onDomBufferReady = () => markBufferReady()
  window.addEventListener('marketon-capture-buffer-ready', onDomBufferReady)
  cleanups.push(() => {
    window.removeEventListener('marketon-capture-buffer-ready', onDomBufferReady)
  })
  // The global Alt+D is swallowed by the OS while it is registered, so the
  // backend forwards the press to the overlay as a pin request.
  const stopPin = await listen<number>('capture-pin-request', ({ payload }) => {
    if (payload === captureUiGeneration) requestPinFromShortcut()
  })
  if (!keepListener(stopPin)) return
  const onDomCapturePin = (event: Event) => {
    if ((event as CustomEvent<number>).detail === captureUiGeneration) requestPinFromShortcut()
  }
  window.addEventListener('markeron-capture-pin', onDomCapturePin)
  cleanups.push(() => window.removeEventListener('markeron-capture-pin', onDomCapturePin))
  // The event may have fired before this component mounted; show the pending session now.
  try {
    const generation = await invoke<number>('get_capture_generation')
    void startCaptureUi(generation)
  } catch {
    /* host not ready */
  }
}

onMounted(() => {
  void init()
})

onUnmounted(() => {
  disposed = true
  ready.value = false
  captureUiEpoch += 1
  window.removeEventListener('resize', updateViewport)
  window.removeEventListener('keydown', onKeyDown, true)
  cleanups.splice(0).forEach((stop) => stop())
  if (hoverTimer) {
    clearTimeout(hoverTimer)
    hoverTimer = null
  }
  hoverPending = null
  if (pinReleaseTimer) {
    clearTimeout(pinReleaseTimer)
    pinReleaseTimer = null
  }
})
</script>

<template>
  <div
    class="capture-root"
    :style="{ cursor }"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerCancel"
    @dblclick="onDoubleClick"
    @contextmenu.prevent="resetHover"
  >
    <canvas v-if="localCaptureFrame" ref="localFrameCanvas" class="capture-frame" />
    <img
      v-if="previewUrl"
      class="capture-frame"
      :class="{ 'capture-frame--pending': !previewVisible }"
      :style="previewFrameStyle"
      :data-preview-token="previewToken"
      :src="previewUrl"
      alt=""
      draggable="false"
      @load="onPreviewSettled"
      @error="onPreviewError"
    />

    <div v-if="showEmptyState" class="capture-dim" />
    <div v-if="showEmptyState" class="capture-hint-wrap">
      <div class="capture-hint">
        <span class="capture-hint-dot" />
        {{ t('capture.hint') }}
      </div>
    </div>

    <template v-if="selection">
      <div class="capture-shade capture-shade-top" :style="{ height: `${selection.y}px` }" />
      <div
        class="capture-shade capture-shade-left"
        :style="{ top: `${selection.y}px`, width: `${selection.x}px`, height: `${selection.height}px` }"
      />
      <div
        class="capture-shade capture-shade-right"
        :style="{
          top: `${selection.y}px`,
          left: `${selection.x + selection.width}px`,
          height: `${selection.height}px`,
        }"
      />
      <div class="capture-shade capture-shade-bottom" :style="{ top: `${selection.y + selection.height}px` }" />
      <div
        class="capture-selection"
        :style="{
          left: `${selection.x}px`,
          top: `${selection.y}px`,
          width: `${selection.width}px`,
          height: `${selection.height}px`,
        }"
      >
        <template v-if="!hoverResting">
          <span
            v-for="handle in ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']"
            :key="handle"
            class="capture-handle"
            :class="`capture-handle--${handle}`"
          />
        </template>
      </div>

      <div v-if="hasSelection" class="capture-size" :style="sizeHintStyle">
        {{ displaySize.width }} × {{ displaySize.height }}
      </div>

      <div
        v-if="hasSelection && !drag && !busy"
        class="capture-toolbar-wrap"
        :style="{ top: toolbarTop }"
        @pointerdown.stop="onToolbarPointerDown"
        @pointermove.stop
        @pointerup.stop
        @dblclick.stop
      >
        <div class="capture-toolbar" :style="{ transform: `translateX(${toolbarOffset}px)` }">
          <button type="button" class="capture-tool" @click.stop="runAction('copy')">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <rect x="8" y="8" width="12" height="12" rx="2" />
              <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
            </svg>
            <span>{{ t('capture.copy') }}</span>
            <kbd>↵</kbd>
          </button>
          <button type="button" class="capture-tool" @click.stop="runAction('pin')">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Z" />
              <path d="M12 14v7" />
            </svg>
            <span>{{ t('capture.pin') }}</span>
            <kbd>{{ pinShortcut }}</kbd>
          </button>
          <span class="capture-divider" />
          <button type="button" class="capture-cancel" @click.stop="cancelCapture">
            {{ t('capture.cancel') }}
          </button>
        </div>
      </div>
    </template>

    <div v-if="busy" class="capture-status">{{ t('capture.processing') }}</div>
    <div v-if="error" class="capture-error">{{ error }}</div>
  </div>
</template>

<style scoped>
.capture-root {
  position: fixed;
  inset: 0;
  overflow: hidden;
  user-select: none;
  touch-action: none;
  /* The overlay window is transparent: the live desktop stays visible. */
  background: transparent;
}

.capture-frame {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: fill;
  pointer-events: none;
  user-select: none;
}

.capture-frame--pending {
  opacity: 0;
}

.capture-dim {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.36);
  pointer-events: none;
}

.capture-hint-wrap {
  position: absolute;
  top: 22px;
  left: 0;
  right: 0;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.capture-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 14px;
  border-radius: 9999px;
  background: rgba(28, 28, 30, 0.86);
  color: rgba(255, 255, 255, 0.9);
  font-size: 12.5px;
  letter-spacing: 0.2px;
  pointer-events: none;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
}

.capture-hint-dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: #0a84ff;
}

.capture-shade {
  position: absolute;
  background: rgba(0, 0, 0, 0.46);
  pointer-events: none;
}

.capture-shade-top {
  top: 0;
  left: 0;
  right: 0;
}

.capture-shade-bottom {
  left: 0;
  right: 0;
  bottom: 0;
}

.capture-shade-left {
  left: 0;
}

.capture-shade-right {
  right: 0;
}

.capture-selection {
  position: absolute;
  z-index: 1;
  border: 1px solid rgba(255, 255, 255, 0.95);
  pointer-events: none;
  box-sizing: border-box;
}

.capture-handle {
  position: absolute;
  width: 9px;
  height: 9px;
  border-radius: 2px;
  background: #ffffff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
}

.capture-handle--nw {
  left: -5px;
  top: -5px;
}
.capture-handle--n {
  left: 50%;
  top: -5px;
  transform: translateX(-50%);
}
.capture-handle--ne {
  right: -5px;
  top: -5px;
}
.capture-handle--e {
  right: -5px;
  top: 50%;
  transform: translateY(-50%);
}
.capture-handle--se {
  right: -5px;
  bottom: -5px;
}
.capture-handle--s {
  left: 50%;
  bottom: -5px;
  transform: translateX(-50%);
}
.capture-handle--sw {
  left: -5px;
  bottom: -5px;
}
.capture-handle--w {
  left: -5px;
  top: 50%;
  transform: translateY(-50%);
}

.capture-size {
  position: absolute;
  padding: 3px 7px;
  border-radius: 5px;
  background: rgba(28, 28, 30, 0.88);
  color: rgba(255, 255, 255, 0.9);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
  white-space: nowrap;
}

.capture-toolbar-wrap {
  position: absolute;
  left: 0;
  right: 0;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.capture-toolbar {
  display: flex;
  pointer-events: auto;
  align-items: center;
  gap: 2px;
  height: 46px;
  padding: 0 6px;
  border-radius: 12px;
  background: rgba(30, 30, 32, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(12px);
}

.capture-tool {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: inherit;
  font-size: 12.5px;
  cursor: pointer;
  white-space: nowrap;
}

.capture-tool:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}

.capture-tool svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.capture-tool kbd {
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.42);
  font-size: 10px;
  font-family: inherit;
}

.capture-divider {
  width: 1px;
  height: 20px;
  margin: 0 4px;
  background: rgba(255, 255, 255, 0.08);
}

.capture-cancel {
  height: 34px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: rgba(255, 255, 255, 0.52);
  font-size: 12.5px;
  cursor: pointer;
}

.capture-cancel:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #ffffff;
}

.capture-status,
.capture-error {
  position: absolute;
  left: 50%;
  bottom: 26px;
  z-index: 20;
  transform: translateX(-50%);
  padding: 8px 16px;
  border-radius: 9px;
  background: rgba(28, 28, 30, 0.9);
  color: rgba(255, 255, 255, 0.9);
  font-size: 12.5px;
  pointer-events: none;
}

.capture-error {
  color: rgba(255, 120, 120, 0.95);
}
</style>
