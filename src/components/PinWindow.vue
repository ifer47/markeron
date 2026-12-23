<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { LogicalPosition, LogicalSize, PhysicalPosition } from '@tauri-apps/api/dpi'
import { useI18n } from '../i18n'
import { isMacOS } from '../utils/platform'
import { pinFileName } from '../utils/pinFileName'
import {
  anchoredPinPosition,
  clampPinZoom,
  draggedPinPosition,
  fitPinZoom,
  minPinZoom,
  pinLayoutPad,
  pinWindowSizeForZoom,
  pinZoomFromWindow,
  PIN_MAX_ZOOM,
  wheelOpacity,
  wheelZoomFactor,
  type PinPoint,
} from '../utils/pinViewport'
import { resolvePointerScreenCss } from '../utils/toolbarDragScreen'
import { PIN_HOVER_EVENT, type PinHover } from '../composables/overlayBridge'

type PinPayload = {
  label?: string
  path: string
  width: number
  height: number
  background: string
  pad: number
}

const GLOW_STORAGE_PREFIX = 'markeron-pin-glow:'
const PAD_STORAGE_PREFIX = 'markeron-pin-pad:'
type PinToolbarSize = 'regular' | 'small' | 'micro'
type PinToolbarMode = 'full' | 'compact' | 'tiny'
type PinToolbarBox = { width: number; height: number; offset: number }
/**
 * Content widths needed by each toolbar density: full row vs ⋯+× pair.
 * Regular: 6×26px + chrome = 174px, pair = 62px.
 * Small:   6×20px + chrome = 136px, pair = 48px.
 * Micro:   6×16px + chrome = 105px, pair = 37px (fits the 40px minimum width).
 */
const PIN_TOOLBAR_WIDTHS: Record<PinToolbarSize, { full: number; compact: number }> = {
  regular: { full: 186, compact: 100 },
  small: { full: 148, compact: 72 },
  micro: { full: 112, compact: 40 },
}
/** Exact rendered toolbar boxes: keep in sync with the CSS below. */
const PIN_TOOLBAR_BOXES: Record<PinToolbarSize, Record<PinToolbarMode, PinToolbarBox>> = {
  regular: {
    full: { width: 174, height: 34, offset: 6 },
    compact: { width: 62, height: 34, offset: 6 },
    tiny: { width: 34, height: 34, offset: 4 },
  },
  small: {
    full: { width: 136, height: 26, offset: 4 },
    compact: { width: 48, height: 26, offset: 4 },
    tiny: { width: 26, height: 26, offset: 4 },
  },
  micro: {
    full: { width: 105, height: 20, offset: 0 },
    compact: { width: 37, height: 20, offset: 0 },
    tiny: { width: 20, height: 20, offset: 0 },
  },
}
/** Content heights needed by each density: 34px bar + 6px offset, 26px + 4px, 20px + 0. */
const PIN_REGULAR_TOOLBAR_MIN_HEIGHT = 40
const PIN_SMALL_TOOLBAR_MIN_HEIGHT = 30
/** Wide enough for the state chip beside the full toolbar without overlap. */
const PIN_STATE_CHIP_MIN_WIDTH = 300

function toolbarSizeForHeight(contentHeight: number): PinToolbarSize {
  if (contentHeight >= PIN_REGULAR_TOOLBAR_MIN_HEIGHT) return 'regular'
  if (contentHeight >= PIN_SMALL_TOOLBAR_MIN_HEIGHT) return 'small'
  return 'micro'
}

function toolbarModeForWidth(contentWidth: number, size: PinToolbarSize): PinToolbarMode {
  const widths = PIN_TOOLBAR_WIDTHS[size]
  if (contentWidth >= widths.full) return 'full'
  if (contentWidth >= widths.compact) return 'compact'
  return 'tiny'
}

/** Minimal transparent margin that keeps the toolbar inside the native window. */
function layoutPadFor(contentWidth: number, contentHeight: number): number {
  const size = toolbarSizeForHeight(contentHeight)
  const mode = toolbarModeForWidth(contentWidth, size)
  return pinLayoutPad(contentWidth, contentHeight, PIN_TOOLBAR_BOXES[size][mode])
}

const { t } = useI18n()
const isMac = isMacOS()
const modLabel = computed(() => (isMac ? '⌘' : 'Ctrl'))

const imageUrl = ref('')
const surfaceReady = ref(false)
const pinBackground = ref('#111111')
const pinPad = ref(12)
const imageWidth = ref(1)
const imageHeight = ref(1)
const error = ref('')
const pinVisible = computed(() => surfaceReady.value || !!error.value)
/** The pin's root element, which holds the pointer during a drag. */
const pinRoot = ref<HTMLElement | null>(null)
const feedback = ref('')
const resizing = ref(false)
const active = ref(false)
/** Per-pin live view state: opacity, position lock and the zoom readout. */
const pinOpacity = ref(1)
const locked = ref(false)
const zoomPercent = ref(100)
/** The blue outer glow can be hidden per pin; the window then shrinks to the image. */
const glowVisible = ref(true)
const opacityPercent = computed(() => Math.round(pinOpacity.value * 100))
const showState = computed(() => locked.value || pinOpacity.value < 0.995 || zoomPercent.value !== 100)
const viewportWidth = ref(window.innerWidth)
const viewportHeight = ref(window.innerHeight)
const contentWidth = computed(() => Math.max(0, viewportWidth.value - pinPad.value * 2))
const contentHeight = computed(() => Math.max(0, viewportHeight.value - pinPad.value * 2))
const toolbarSize = computed<PinToolbarSize>(() => toolbarSizeForHeight(contentHeight.value))
const toolbarMode = computed<PinToolbarMode>(() => toolbarModeForWidth(contentWidth.value, toolbarSize.value))
const showStateChip = computed(
  () =>
    toolbarSize.value === 'regular' && toolbarMode.value === 'full' && contentWidth.value >= PIN_STATE_CHIP_MIN_WIDTH,
)
const showStateBadge = computed(
  () => showState.value && !showStateChip.value && !feedback.value && (toolbarMode.value !== 'tiny' || locked.value),
)
const toolbarBox = computed(() => PIN_TOOLBAR_BOXES[toolbarSize.value][toolbarMode.value])
const toolbarInset = computed(() => {
  const box = toolbarBox.value
  const maxTop = Math.max(0, viewportHeight.value - box.height)
  const maxRight = Math.max(0, viewportWidth.value - box.width)
  return {
    top: Math.min(pinPad.value + box.offset, maxTop),
    right: Math.min(pinPad.value + box.offset, maxRight),
  }
})

let feedbackTimer: ReturnType<typeof setTimeout> | null = null
let showTimer: ReturnType<typeof setTimeout> | null = null
let unlistenFocus: (() => void) | null = null
let unlistenScale: (() => void) | null = null
let unlistenPinImage: (() => void) | null = null
let unlistenPinMenu: (() => void) | null = null
let pinShown = false
let imageLoaded = false
let imageRequested = false
let fallbackRequested = false
/** After the first warm handoff, ignore further pin-image events so a later
 * Alt+D cannot replace this pin's bitmap / size. */
let warmSealed = false
let resizeStart: { x: number; width: number; height: number } | null = null
/** A press on the pin: which pointer, and where inside the window and on screen. */
type PinPress = { pointerId: number; clientLogical: PinPoint; screenLogical: PinPoint }
/** A press that has not yet moved far enough to be a drag. */
let dragStart: PinPress | null = null
/**
 * A drag MarkerOn runs itself, for pen and touch on Windows. `startDragging()` hands
 * the pin to the OS move loop, which follows the mouse button; a pen or a finger
 * never presses it, so that loop ends at once and the pin stays where it was.
 */
type PointerDrag = {
  /** The press that became this drag; its client point is the grabbed point of the pin. */
  press: PinPress
  /** Where the pointer is on screen now. */
  pointerLogical: PinPoint
  /**
   * A window position and the on-screen pointer position that goes with it; `scale`
   * converts travel between the two. Null until the backend answers.
   */
  reference: { windowPhysical: PinPoint; pointerLogical: PinPoint; scale: number } | null
  /**
   * Set while the window's scale changes mid-drag; moves wait. `rest` is where the
   * window came to rest and its new scale, once the backend has answered.
   */
  rescale: { rest: { windowPhysical: PinPoint; scale: number } | null } | null
}
/** Keys held alongside other input; pressing one alone does nothing to the pin. */
const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'])
let pointerDrag: PointerDrag | null = null
let pointerDragFrame = 0
/** Window moves go out one at a time, so a later position can never land before an earlier one. */
let pinMoveQueuedPhysical: PinPoint | null = null
let pinMoveRunning = false
/**
 * A drag we run ourselves ends with an ordinary release, so the browser still counts
 * it as a click. Two drags in a row would otherwise read as a double-click and close
 * the pin.
 */
let dragEndedSinceClick = false
let lastClickEndedDrag = false
let previousClickEndedDrag = false
let resizeFrame = 0
let pendingSize: { width: number; height: number } | null = null
/** Pad the backend used for the glow margin; toggling glow restores this. */
let glowPad = 12
let glowToggling = false
/** Number of queued/running pad resizes; guards zoom from racing them. */
let padPending = 0
let padQueue: Promise<unknown> = Promise.resolve()
type ZoomStep = { factor: number; cursorX: number; cursorY: number }
type ZoomResult = 'done' | 'busy' | 'drop'
let zoomQueue: ZoomStep | null = null
let zoomRunning = false
let zoomRetryTimer: ReturnType<typeof setTimeout> | null = null
let resetAfterZoom = false
let disposed = false

const aspect = computed(() => imageWidth.value / Math.max(1, imageHeight.value))
// The hidden prewarmed window (created when a capture starts) waits for an
// image instead of fetching one on mount.
const warmMode = window.location.hash.endsWith('/warm')
const pinWindow = getCurrentWindow()
let pointerInside = false

/** Survives a webview reload so the native window size and the CSS pad stay in sync. */
function readStoredGlow(): boolean | null {
  try {
    const value = sessionStorage.getItem(`${GLOW_STORAGE_PREFIX}${pinWindow.label}`)
    if (value === '0') return false
    if (value === '1') return true
  } catch {
    /* storage disabled */
  }
  return null
}

function storeGlow(enabled: boolean) {
  try {
    sessionStorage.setItem(`${GLOW_STORAGE_PREFIX}${pinWindow.label}`, enabled ? '1' : '0')
  } catch {
    /* storage disabled */
  }
}

/** Effective (glow + toolbar overflow) margin, so a reload keeps window sizes in sync. */
function readStoredPad(): number | null {
  try {
    const value = sessionStorage.getItem(`${PAD_STORAGE_PREFIX}${pinWindow.label}`)
    if (value !== null) {
      const parsed = Number(value)
      if (Number.isFinite(parsed) && parsed >= 0) return parsed
    }
  } catch {
    /* storage disabled */
  }
  return null
}

function storePad(pad: number) {
  try {
    sessionStorage.setItem(`${PAD_STORAGE_PREFIX}${pinWindow.label}`, String(pad))
  } catch {
    /* storage disabled */
  }
}

function setPinHover(hovered: boolean) {
  if (pointerInside === hovered) return
  pointerInside = hovered
  void emitTo<PinHover>('overlay', PIN_HOVER_EVENT, { label: pinWindow.label, hovered }).catch(() => {})
}

function startShowWatchdog() {
  if (showTimer) clearTimeout(showTimer)
  showTimer = setTimeout(() => {
    showTimer = null
    error.value = error.value || t('pin.failed')
    // The native watchdog shows an empty warm shell. Keep listening so a
    // delayed handoff can still replace the error with the actual image.
    if (warmMode && !imageRequested) return
    void showPinWindow()
  }, 4000)
}

function detachWarmHandoffListeners() {
  unlistenPinImage?.()
  unlistenPinImage = null
}

function isPayloadForThisWindow(payload: PinPayload) {
  // Label filter keeps Alt+D handoffs from rewriting an earlier pin when the
  // global event bus delivers pin-image to every webview.
  if (!payload.label) return true
  return payload.label === pinWindow.label
}

function configurePin(payload: PinPayload) {
  // A sealed warm window is already a live pin — never accept another handoff.
  // Event delivery and the retry pull can race. A pin window owns one bitmap.
  if (disposed || warmSealed || imageRequested || !isPayloadForThisWindow(payload)) return
  imageRequested = true
  pinShown = false
  error.value = ''
  pinBackground.value = payload.background || '#111111'
  const payloadPad = Number.isFinite(payload.pad) && payload.pad >= 0 ? payload.pad : 12
  glowPad = payloadPad
  // The native window survives a webview reload; restore the margin the user
  // last chose instead of snapping back to the default pad.
  const storedGlow = readStoredGlow()
  const visualPad = storedGlow === false ? 0 : payloadPad
  if (storedGlow === false) {
    glowVisible.value = false
  } else {
    glowVisible.value = true
  }
  // On a webview reload the native window keeps its last effective margin.
  pinPad.value = readStoredPad() ?? visualPad
  imageWidth.value = Math.max(1, payload.width)
  imageHeight.value = Math.max(1, payload.height)
  syncViewport()
  storePad(pinPad.value)
  pinOpacity.value = 1
  locked.value = false
  zoomPercent.value = 100
  startShowWatchdog()
  // Serve the PNG bytes directly, just like the frozen capture preview. Avoid
  // a large Base64 IPC response and a retained data URL on every live pin.
  if (payload.path) {
    try {
      imageUrl.value = convertFileSrc(payload.path, 'markeron')
      return
    } catch {
      // Some hosts do not expose the asset protocol.
    }
  }
  void loadFallbackImage()
}

async function loadFallbackImage() {
  if (disposed || imageLoaded || fallbackRequested) return
  fallbackRequested = true
  try {
    const dataUrl = await invoke<string>('get_pin_data_url')
    if (disposed || imageLoaded) return
    if (dataUrl) {
      imageUrl.value = dataUrl
      return
    }
  } catch (err) {
    console.error('Failed to load fallback pin image:', err)
  }
  failPinImage()
}

function failPinImage() {
  if (disposed || imageLoaded) return
  imageUrl.value = ''
  error.value = t('pin.failed')
  void showPinWindow()
}

function sealWarmPin() {
  if (!warmMode || warmSealed) return
  warmSealed = true
  detachWarmHandoffListeners()
}

// Hidden webviews may suspend animation frames. Bound the entire wait,
// including decode(), so the capture overlay can still be released.
function preparePinSurface(image: HTMLImageElement): Promise<void> {
  return new Promise((resolve) => {
    let frame = 0
    const timeout = setTimeout(finish, 64)
    function finish() {
      clearTimeout(timeout)
      cancelAnimationFrame(frame)
      surfaceReady.value = true
      resolve()
    }
    function paint() {
      if (disposed || surfaceReady.value) return
      surfaceReady.value = true
      // A hidden webview may not receive a single frame until show().
      if (document.hidden) {
        setTimeout(finish, 0)
        return
      }
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(finish)
      })
    }
    // A failed decode hint after a successful load must not discard the image.
    if (image.decode) void image.decode().then(paint, paint)
    else paint()
  })
}

async function showPinWindow(image?: HTMLImageElement) {
  if (pinShown) return
  pinShown = true
  // Seal only after we are about to show (successful @load or final failure),
  // so a transient markeron 404 can still retry before the window is locked.
  sealWarmPin()
  if (showTimer) {
    clearTimeout(showTimer)
    showTimer = null
  }
  syncViewport()
  // Warm-handoff events can arrive before the shrunk viewport settles; make
  // sure a tiny pin has its overflow margin before the window becomes visible.
  const targetPad = targetPadFor(contentWidth.value, contentHeight.value)
  if (Math.abs(targetPad - pinPad.value) > 0.01) {
    try {
      await resizeWindowPad(targetPad, 120)
    } catch (err) {
      console.error('Failed to fit pin toolbar margin before show:', err)
    }
  }
  if (disposed) return
  syncZoomReadout()
  if (image) await preparePinSurface(image)
  if (disposed) return
  try {
    await invoke('show_pin_window')
  } catch (err) {
    console.error('Failed to show pin window:', err)
    // The generation-scoped backend watchdog releases this capture. A pin
    // window may outlive it and must never dismiss a newer selection.
  }
}

function onImageLoad(event: Event) {
  if (disposed || imageLoaded) return
  imageLoaded = true
  error.value = ''
  if (pinShown) surfaceReady.value = true
  else void showPinWindow(event.currentTarget as HTMLImageElement)
}

function onImageError() {
  if (disposed || imageLoaded) return
  if (imageUrl.value.startsWith('data:')) failPinImage()
  else void loadFallbackImage()
}

function showFeedback(text: string) {
  feedback.value = text
  if (feedbackTimer) clearTimeout(feedbackTimer)
  feedbackTimer = setTimeout(() => {
    feedback.value = ''
    feedbackTimer = null
  }, 1200)
}

function currentDeviceScale() {
  return window.devicePixelRatio || 1
}

function syncViewport() {
  viewportWidth.value = window.innerWidth
  viewportHeight.value = window.innerHeight
}

function visualPad(): number {
  return glowVisible.value ? glowPad : 0
}

function targetPadFor(contentW: number, contentH: number): number {
  return Math.max(visualPad(), layoutPadFor(contentW, contentH))
}

/**
 * Change the symmetric transparent margin while keeping the image at the same
 * screen position. Used for glow toggling and for the minimal overflow margin
 * tiny pins need so the toolbar is never clipped by the native window.
 */
async function resizeWindowPad(targetPad: number, timeoutMs?: number): Promise<boolean> {
  padPending += 1
  let expired = false
  const run = async (): Promise<boolean> => {
    // Re-read pinPad inside the serialized task: an earlier queued resize may
    // already have applied this target (or changed the window size).
    const delta = targetPad - pinPad.value
    if (Math.abs(delta) < 0.01) {
      storePad(pinPad.value)
      return true
    }
    if (disposed || expired) return false
    const win = getCurrentWindow()
    const outer = await win.outerPosition()
    if (disposed || expired) return false
    const windowScale = await win.scaleFactor()
    if (disposed || expired) return false
    await win.setSize(new LogicalSize(window.innerWidth + 2 * delta, window.innerHeight + 2 * delta))
    if (disposed || expired) return false
    // The size is committed even if the following position request stalls.
    pinPad.value = targetPad
    storePad(targetPad)
    syncViewport()
    // Keep the image's top-left fixed: the window moves opposite to the margin.
    if (isMac) {
      await win.setPosition(new LogicalPosition(outer.x / windowScale - delta, outer.y / windowScale - delta))
    } else {
      await win.setPosition(
        new PhysicalPosition(outer.x - Math.round(delta * windowScale), outer.y - Math.round(delta * windowScale)),
      )
    }
    if (disposed || expired) return false
    return true
  }
  // Only initial layout has a deadline. A stalled IPC must not hide the pin
  // or keep wheel zoom waiting. Ignore late replies before issuing more IPC.
  const resize = async () => {
    if (!timeoutMs) return run()
    let timer: ReturnType<typeof setTimeout>
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        expired = true
        resolve(false)
      }, timeoutMs)
    })
    return Promise.race([run(), timeout]).finally(() => clearTimeout(timer))
  }
  const result = padQueue.then(resize, resize)
  padQueue = result.then(
    () => undefined,
    () => undefined,
  )
  return result.finally(() => {
    padPending = Math.max(0, padPending - 1)
  })
}

function syncZoomReadout() {
  syncViewport()
  if (imageWidth.value <= 1 || window.innerWidth <= pinPad.value * 2 + 1) return
  const zoom = pinZoomFromWindow(window.innerWidth, imageWidth.value, currentDeviceScale(), pinPad.value)
  zoomPercent.value = Math.max(1, Math.round(zoom * 100))
}

/** Let the OS resize land before reading innerWidth for the next wheel step. */
function waitForLayout(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      resolve()
    }
    requestAnimationFrame(() => requestAnimationFrame(finish))
    setTimeout(finish, 120)
  })
}

/** Coalesce a wheel burst into sequential resizes instead of racing IPC calls. */
function queueZoom(factor: number, cursorX: number, cursorY: number) {
  if (disposed || !Number.isFinite(factor) || factor <= 0) return
  if (zoomQueue) {
    zoomQueue.factor *= factor
    zoomQueue.cursorX = cursorX
    zoomQueue.cursorY = cursorY
  } else {
    zoomQueue = { factor, cursorX, cursorY }
  }
  void pumpZoom()
}

function scheduleZoomRetry() {
  if (zoomRetryTimer !== null || disposed) return
  zoomRetryTimer = setTimeout(() => {
    zoomRetryTimer = null
    void pumpZoom()
  }, 20)
}

function requeueZoomStep(step: ZoomStep) {
  zoomQueue = zoomQueue
    ? {
        factor: step.factor * zoomQueue.factor,
        cursorX: zoomQueue.cursorX,
        cursorY: zoomQueue.cursorY,
      }
    : step
}

async function pumpZoom() {
  if (zoomRunning) return
  if (zoomRetryTimer !== null) {
    clearTimeout(zoomRetryTimer)
    zoomRetryTimer = null
  }
  zoomRunning = true
  let retryBusy = false
  try {
    while (zoomQueue && !disposed) {
      const step = zoomQueue
      zoomQueue = null
      const result = await applyZoom(step)
      if (result === 'busy') {
        requeueZoomStep(step)
        retryBusy = true
        break
      }
    }
  } finally {
    zoomRunning = false
    if (retryBusy && zoomQueue && !disposed) {
      scheduleZoomRetry()
    } else if (resetAfterZoom && !disposed && !zoomQueue) {
      resetAfterZoom = false
      resetView()
    }
  }
}

async function applyZoom(step: ZoomStep): Promise<ZoomResult> {
  if (disposed || resizing.value) return 'drop'
  // Pad/glow changes resize the same native window; wait for them instead of
  // silently swallowing the wheel step.
  if (glowToggling || padPending > 0) return 'busy'
  const pad = pinPad.value
  const scale = currentDeviceScale()
  const oldWidth = window.innerWidth
  const oldHeight = window.innerHeight
  if (imageWidth.value <= 1 || oldWidth <= pad * 2 || oldHeight <= pad * 2) return 'done'

  const current = pinZoomFromWindow(oldWidth, imageWidth.value, scale, pad)
  const target = clampPinZoom(current * step.factor, minPinZoom(imageWidth.value, scale), PIN_MAX_ZOOM)
  if (Math.abs(target - current) < 0.001) {
    syncZoomReadout()
    return 'done'
  }

  const targetWidth = (imageWidth.value * target) / scale
  const targetHeight = (imageHeight.value * target) / scale
  const newPad = targetPadFor(targetWidth, targetHeight)
  const size = pinWindowSizeForZoom(imageWidth.value, imageHeight.value, target, scale, newPad)
  const win = getCurrentWindow()
  let outer
  let windowScale = scale
  try {
    outer = await win.outerPosition()
    if (disposed) return 'drop'
    windowScale = await win.scaleFactor()
    if (disposed) return 'drop'
    // Size first: macOS anchors a resize at the bottom-left, so positioning
    // afterwards keeps the top edge where the pointer expects it.
    await win.setSize(new LogicalSize(size.width, size.height))
    if (disposed) return 'drop'
    const position = anchoredPinPosition({
      windowX: outer.x / windowScale,
      windowY: outer.y / windowScale,
      oldWindowWidth: oldWidth,
      oldWindowHeight: oldHeight,
      newWindowWidth: size.width,
      newWindowHeight: size.height,
      cursorX: step.cursorX,
      cursorY: step.cursorY,
      oldPad: pad,
      newPad,
    })
    // macOS takes logical points here (the backend positions pins the same
    // way). Windows keeps physical pixels so a mixed-DPI monitor change cannot
    // re-scale the position between reading outerPosition and setting it.
    if (isMac) {
      await win.setPosition(new LogicalPosition(position.x, position.y))
    } else {
      await win.setPosition(
        new PhysicalPosition(Math.round(position.x * windowScale), Math.round(position.y * windowScale)),
      )
    }
  } catch (err) {
    if (!disposed) console.error('Failed to zoom pin:', err)
    return 'drop'
  }

  if (disposed) return 'drop'
  pinPad.value = newPad
  storePad(newPad)
  await waitForLayout()
  if (disposed) return 'drop'
  syncViewport()
  syncZoomReadout()
  showFeedback(`${t('pin.zoom')} ${zoomPercent.value}%`)
  return 'done'
}

function adjustOpacity(deltaY: number, deltaMode: number) {
  const next = wheelOpacity(pinOpacity.value, deltaY, deltaMode)
  if (next === pinOpacity.value) return
  pinOpacity.value = next
  showFeedback(`${t('pin.opacity')} ${opacityPercent.value}%`)
}

function onWheel(event: WheelEvent) {
  if (resizing.value || dragStart) return
  interruptPointerDrag()
  event.preventDefault()
  // macOS trackpad pinch arrives as Ctrl+wheel; keep that on the zoom path and
  // use Command for opacity there. Windows uses the conventional Ctrl+wheel.
  const opacityModifier = isMac ? event.metaKey : event.ctrlKey
  if (opacityModifier) {
    adjustOpacity(event.deltaY, event.deltaMode)
    return
  }
  queueZoom(wheelZoomFactor(event.deltaY, event.deltaMode), event.clientX, event.clientY)
}

function toggleLock() {
  locked.value = !locked.value
  showFeedback(locked.value ? t('pin.locked') : t('pin.unlocked'))
}

/**
 * Hide or restore the outer glow. The glow needs a transparent margin around
 * the image, so toggling also grows/shrinks the window and repositions it to
 * keep the visible image exactly where it was.
 */
async function setGlow(enabled: boolean) {
  const visual = enabled ? glowPad : 0
  const targetPad = Math.max(visual, layoutPadFor(contentWidth.value, contentHeight.value))
  if (glowToggling) return
  if (Math.abs(targetPad - pinPad.value) < 0.01) {
    glowVisible.value = enabled
    storeGlow(enabled)
    storePad(pinPad.value)
    showFeedback(enabled ? t('pin.glowShown') : t('pin.glowHidden'))
    return
  }
  if (resizing.value || zoomRunning || dragStart || pointerDrag) return
  glowToggling = true
  try {
    const resized = await resizeWindowPad(targetPad)
    if (disposed || !resized) return
    glowVisible.value = enabled
    storeGlow(enabled)
    showFeedback(enabled ? t('pin.glowShown') : t('pin.glowHidden'))
    requestAnimationFrame(syncZoomReadout)
  } catch (err) {
    if (!disposed) console.error('Failed to toggle pin glow:', err)
  } finally {
    glowToggling = false
  }
}

function toggleGlow() {
  if (glowToggling) return
  void setGlow(!glowVisible.value)
}

/** Back to 100% (or fit-to-screen when the capture is larger than the display). */
function resetView() {
  if (resizing.value) return
  // Let an in-flight wheel zoom settle first; otherwise the reset factor is
  // computed from a window size that is about to change.
  if (zoomRunning) {
    resetAfterZoom = true
    return
  }
  const pad = pinPad.value
  const scale = currentDeviceScale()
  if (imageWidth.value <= 1 || window.innerWidth <= pad * 2 + 1) return
  const fit = fitPinZoom(
    imageWidth.value,
    imageHeight.value,
    scale,
    pad,
    window.screen.availWidth,
    window.screen.availHeight,
  )
  const target = clampPinZoom(Math.min(1, fit), minPinZoom(imageWidth.value, scale), PIN_MAX_ZOOM)
  const current = pinZoomFromWindow(window.innerWidth, imageWidth.value, scale, pad)
  pinOpacity.value = 1
  if (current > 0 && Math.abs(target - current) > 0.001) {
    queueZoom(target / current, window.innerWidth / 2, window.innerHeight / 2)
    return
  }
  syncZoomReadout()
  showFeedback(t('pin.resetDone'))
}

async function copyImage() {
  try {
    await invoke('pin_copy')
    showFeedback(t('pin.copied'))
  } catch (err) {
    console.error('Pin copy failed:', err)
    showFeedback(t('pin.failed'))
  }
}

async function saveImage() {
  try {
    const saved = await invoke<boolean>('pin_save', { fileName: pinFileName() })
    if (saved) showFeedback(t('pin.saved'))
  } catch (err) {
    console.error('Pin save failed:', err)
    showFeedback(t('pin.failed'))
  }
}

async function closePin() {
  await invoke('pin_close').catch(() => {})
}

async function openMenu() {
  try {
    await invoke('pin_show_menu', {
      labels: {
        copy: t('pin.copy'),
        save: t('pin.save'),
        lock: t('pin.lock'),
        glow: t('pin.showGlow'),
        reset: t('pin.reset'),
        close: t('pin.close'),
      },
      locked: locked.value,
      glowVisible: glowVisible.value,
    })
  } catch (err) {
    console.error('Failed to show pin menu:', err)
    showFeedback(t('pin.failed'))
  }
}

function onMenuAction(action: string) {
  if (!pinVisible.value && action !== 'close') return
  switch (action) {
    case 'copy':
      void copyImage()
      break
    case 'save':
      void saveImage()
      break
    case 'lock':
      toggleLock()
      break
    case 'glow':
      toggleGlow()
      break
    case 'reset':
      resetView()
      break
    case 'close':
      void closePin()
      break
  }
}

function onRootContextMenu(event: MouseEvent) {
  event.preventDefault()
  void openMenu()
}

function onRootPointerDown(event: PointerEvent) {
  // The newest press owns the pin (the capture-phase handler covers the toolbar too).
  interruptPointerDrag()
  if (event.button !== 0 || resizing.value) return
  dragStart = null
  dragEndedSinceClick = false
  active.value = true
  // Focus first so Esc / Ctrl+C work after a click without a separate activation.
  void getCurrentWindow()
    .setFocus()
    .catch(() => {})
  // A locked pin still takes focus (for shortcuts) but never starts a drag.
  // A drag must also wait for an in-flight wheel zoom; otherwise the OS move
  // and our setPosition can race and the pin jumps.
  if (locked.value || zoomRunning) return
  dragStart = {
    pointerId: event.pointerId,
    clientLogical: { x: event.clientX, y: event.clientY },
    screenLogical: pointerScreenLogical(event),
  }
}

/** Some WebView2 pen paths report no usable `screenX`; the helper falls back to the window origin. */
function pointerScreenLogical(event: PointerEvent): PinPoint {
  return resolvePointerScreenCss(
    { screenX: event.screenX, screenY: event.screenY, clientX: event.clientX, clientY: event.clientY },
    { x: window.screenX, y: window.screenY },
  )
}

async function pumpPinMoves() {
  if (pinMoveRunning) return
  pinMoveRunning = true
  try {
    while (pinMoveQueuedPhysical && !disposed) {
      const nextPhysical = pinMoveQueuedPhysical
      pinMoveQueuedPhysical = null
      await getCurrentWindow()
        .setPosition(new PhysicalPosition(nextPhysical.x, nextPhysical.y))
        .catch(() => {})
    }
  } finally {
    pinMoveRunning = false
  }
}

function movePinToPointer() {
  const drag = pointerDrag
  if (!drag?.reference || drag.rescale || disposed) return
  // Only the newest position matters; one still waiting is replaced.
  pinMoveQueuedPhysical = draggedPinPosition({
    startWindowPhysical: drag.reference.windowPhysical,
    startPointerLogical: drag.reference.pointerLogical,
    pointerLogical: drag.pointerLogical,
    deviceScale: drag.reference.scale,
  })
  void pumpPinMoves()
}

/**
 * The pin reached a monitor with another scale. Screen coordinates from before and
 * after that change do not measure the same distance, so travel across it cannot be
 * trusted. Hold the pin still and ask where it came to rest; the pointer's next
 * report grabs it again from there (see `onRootPointerMove`).
 */
function onPinScaleChanged() {
  const drag = pointerDrag
  if (!drag) return
  // Each change waits on its own answer, so a late one cannot stand in for a newer one.
  const rescale: NonNullable<PointerDrag['rescale']> = { rest: null }
  drag.rescale = rescale
  pinMoveQueuedPhysical = null
  const win = getCurrentWindow()
  void Promise.all([win.outerPosition(), win.scaleFactor()]).then(
    ([outerPhysical, scale]) => {
      rescale.rest = { windowPhysical: { x: outerPhysical.x, y: outerPhysical.y }, scale }
    },
    () => {
      // No answer: carry on from the old measurements instead of freezing the pin.
      if (drag.rescale === rescale) drag.rescale = null
    },
  )
}

/** One window move per frame, however fast the pen reports. */
function schedulePointerDragMove() {
  if (pointerDragFrame) return
  pointerDragFrame = requestAnimationFrame(() => {
    pointerDragFrame = 0
    movePinToPointer()
  })
}

function beginPointerDrag(press: PinPress, pointerLogical: PinPoint) {
  const drag: PointerDrag = { press, pointerLogical, reference: null, rescale: null }
  pointerDrag = drag
  try {
    // The window trails the pen by a frame; keep the moves coming while it catches up.
    pinRoot.value?.setPointerCapture(press.pointerId)
  } catch {
    /* pointer already lifted */
  }
  // The pin has not moved since the press, so this is still the press-time position.
  const win = getCurrentWindow()
  void Promise.all([win.outerPosition(), win.scaleFactor()]).then(
    ([outerPhysical, scale]) => {
      if (pointerDrag !== drag || drag.reference) return
      // The window's own scale places it; the page's can lag behind a monitor change.
      drag.reference = {
        windowPhysical: { x: outerPhysical.x, y: outerPhysical.y },
        pointerLogical: press.screenLogical,
        scale,
      }
      schedulePointerDragMove()
    },
    () => {
      if (pointerDrag === drag) endPointerDrag()
    },
  )
}

/** The pointer let go of the pin. */
function endPointerDrag() {
  const drag = pointerDrag
  if (!drag) return
  if (pointerDragFrame) {
    cancelAnimationFrame(pointerDragFrame)
    pointerDragFrame = 0
    // Land on the last reported point instead of the last painted frame. With no
    // frame waiting, that point has been sent already and the pin stays as it is.
    movePinToPointer()
  }
  pointerDrag = null
  dragEndedSinceClick = true
  try {
    pinRoot.value?.releasePointerCapture(drag.press.pointerId)
  } catch {
    /* already released */
  }
}

/**
 * Any other input takes the pin away from a drag: another press, the wheel, a key.
 * That keeps two things from moving or resizing the window at once, and it is what
 * frees a drag whose release never arrived (the pin was hidden or made
 * click-through under the pen). The pin stays where it is; a new press drags again.
 */
function interruptPointerDrag() {
  if (!pointerDrag) return
  // Nothing more from this drag may move the pin: neither the point waiting for
  // its frame nor one waiting to be sent.
  cancelAnimationFrame(pointerDragFrame)
  pointerDragFrame = 0
  pinMoveQueuedPhysical = null
  endPointerDrag()
  // There was no release, so no click of its own to discount.
  dragEndedSinceClick = false
}

function onRootPointerMove(event: PointerEvent) {
  const drag = pointerDrag
  if (drag) {
    if (event.pointerId !== drag.press.pointerId) return
    if ((event.buttons & 1) === 0 || locked.value) {
      endPointerDrag()
      return
    }
    drag.pointerLogical = pointerScreenLogical(event)
    const rest = drag.rescale?.rest
    if (rest) {
      // Grab the pin again after a scale change. The window is at rest, so its
      // top-left plus the pointer's place inside it is where the pointer is, whatever
      // happened to screen coordinates on the way; put the grabbed point back there.
      drag.reference = {
        windowPhysical: draggedPinPosition({
          startWindowPhysical: rest.windowPhysical,
          startPointerLogical: drag.press.clientLogical,
          pointerLogical: { x: event.clientX, y: event.clientY },
          deviceScale: rest.scale,
        }),
        pointerLogical: drag.pointerLogical,
        scale: rest.scale,
      }
      drag.rescale = null
    }
    schedulePointerDragMove()
    return
  }
  if (!dragStart || resizing.value || locked.value) return
  if ((event.buttons & 1) === 0) {
    dragStart = null
    return
  }
  // Another finger on the pin must not be measured against this press.
  if (event.pointerId !== dragStart.pointerId) return
  const dx = event.clientX - dragStart.clientLogical.x
  const dy = event.clientY - dragStart.clientLogical.y
  // Wait for a small movement so a click/double-click is not turned into a drag.
  if (dx * dx + dy * dy < 16) return
  const press = dragStart
  dragStart = null
  // macOS drags through AppKit, which follows a tablet pen like a mouse.
  if (!isMac && event.pointerType !== 'mouse') {
    beginPointerDrag(press, pointerScreenLogical(event))
    return
  }
  void getCurrentWindow()
    .startDragging()
    .catch(() => {})
}

function onRootPointerUp(event: PointerEvent) {
  if (dragStart?.pointerId === event.pointerId) dragStart = null
  if (pointerDrag?.press.pointerId === event.pointerId) endPointerDrag()
}

function onRootPointerLeave(event: PointerEvent) {
  setPinHover(false)
  // The press left the pin before it became a drag; its release will not arrive here.
  if (dragStart?.pointerId === event.pointerId) dragStart = null
}

function onRootClick() {
  previousClickEndedDrag = lastClickEndedDrag
  lastClickEndedDrag = dragEndedSinceClick
  dragEndedSinceClick = false
}

function onRootDoubleClick() {
  // Repositioning twice in a row is not a request to close.
  if (lastClickEndedDrag || previousClickEndedDrag) return
  void closePin()
}

function onResizePointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  // The wheel zoom owns the window size until its IPC round trips finish.
  if (zoomRunning) return
  active.value = true
  void getCurrentWindow()
    .setFocus()
    .catch(() => {})
  resizing.value = true
  resizeStart = {
    x: event.clientX,
    width: Math.max(40, window.innerWidth - 2 * pinPad.value),
    height: Math.max(20, window.innerHeight - 2 * pinPad.value),
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function onResizePointerMove(event: PointerEvent) {
  if (!resizing.value || !resizeStart) return
  const minImageWidth = 40
  const maxImageWidth = Math.max(minImageWidth, window.screen.availWidth - 2 * pinPad.value)
  const imageWidth = Math.max(
    minImageWidth,
    Math.min(maxImageWidth, resizeStart.width + (event.clientX - resizeStart.x)),
  )
  const imageHeight = Math.max(20, imageWidth / Math.max(0.01, aspect.value))
  pendingSize = {
    width: imageWidth + 2 * pinPad.value,
    height: imageHeight + 2 * pinPad.value,
  }
  if (resizeFrame) return
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0
    if (!pendingSize) return
    const size = pendingSize
    pendingSize = null
    void getCurrentWindow()
      .setSize(new LogicalSize(size.width, size.height))
      .catch(() => {})
  })
}

async function onResizePointerUp(event: PointerEvent) {
  if (!resizing.value) return
  resizing.value = false
  resizeStart = null
  pendingSize = null
  if (resizeFrame) {
    cancelAnimationFrame(resizeFrame)
    resizeFrame = 0
  }
  try {
    ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
  } catch {
    /* already released */
  }
  syncViewport()
  requestAnimationFrame(syncZoomReadout)
  // Wait for the last asynchronous setSize to land before reading the final
  // viewport size, otherwise the margin trim can overwrite the user's resize.
  await waitForLayout()
  if (disposed || resizing.value || dragStart || pointerDrag || zoomRunning) return
  syncViewport()
  // Once the image grew past the toolbar, drop the overflow margin tiny pins needed.
  const targetPad = targetPadFor(contentWidth.value, contentHeight.value)
  if (Math.abs(targetPad - pinPad.value) > 0.01) {
    try {
      await resizeWindowPad(targetPad)
    } catch (err) {
      console.error('Failed to trim pin toolbar margin:', err)
    }
  }
}

async function onKeyDown(event: KeyboardEvent) {
  if (!pinVisible.value && event.key !== 'Escape') return
  if (!event.repeat && !MODIFIER_KEYS.has(event.key)) interruptPointerDrag()
  const mod = event.ctrlKey || event.metaKey
  if (event.key === 'Escape') {
    event.preventDefault()
    if (event.repeat) return
    await closePin()
  } else if (mod && event.key.toLowerCase() === 'c') {
    event.preventDefault()
    void copyImage()
  } else if (mod && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void saveImage()
  } else if (mod && event.key === '0') {
    event.preventDefault()
    if (event.repeat) return
    resetView()
  } else if (!mod && event.key.toLowerCase() === 'l') {
    event.preventDefault()
    if (event.repeat) return
    toggleLock()
  } else if (!mod && event.key.toLowerCase() === 'g') {
    event.preventDefault()
    if (event.repeat) return
    toggleGlow()
  } else if (!mod && (event.key === '+' || event.key === '=')) {
    event.preventDefault()
    queueZoom(wheelZoomFactor(-100), window.innerWidth / 2, window.innerHeight / 2)
  } else if (!mod && (event.key === '-' || event.key === '_')) {
    event.preventDefault()
    queueZoom(wheelZoomFactor(100), window.innerWidth / 2, window.innerHeight / 2)
  }
}

async function init() {
  window.addEventListener('pointermove', onResizePointerMove)
  window.addEventListener('pointerup', onResizePointerUp)
  window.addEventListener('pointercancel', onResizePointerUp)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('resize', syncViewport)
  unlistenFocus = await pinWindow.onFocusChanged(({ payload }) => {
    active.value = payload
  })
  if (disposed) return unlistenFocus()
  unlistenScale = await pinWindow.onScaleChanged(onPinScaleChanged)
  if (disposed) return unlistenScale()
  unlistenPinMenu = await listen<string>('pin-menu-action', (event) => {
    onMenuAction(event.payload)
  })
  if (disposed) return unlistenPinMenu()
  active.value = document.hasFocus()
  if (warmMode) {
    // Global listen + label filter: emit_to delivery is reliable with event.listen,
    // while filtering by window label prevents a later Alt+D from rewriting this pin.
    const stopPinImage = await listen<PinPayload>('pin-image', (event) => {
      configurePin(event.payload)
    })
    if (disposed) return stopPinImage()
    // An emit failure and the native show watchdog can both request recovery.
    let retryPending = false
    const onPinRetry = () => {
      if (disposed || warmSealed || imageRequested || retryPending) return
      retryPending = true
      if (!showTimer) startShowWatchdog()
      void invoke<PinPayload>('get_pin_image')
        .then((payload) => configurePin(payload))
        .catch((err) => {
          console.error('Warm pin retry failed:', err)
        })
        .finally(() => {
          retryPending = false
        })
    }
    // Also recover when the native window is shown but neither event arrived.
    const onVisible = () => {
      if (!document.hidden) onPinRetry()
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('markeron-pin-retry', onPinRetry)
    unlistenPinImage = () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('markeron-pin-retry', onPinRetry)
      stopPinImage()
    }
    await invoke('pin_warm_ready').catch(() => {})
    return
  }
  // If decoding never completes, still release the frozen capture overlay.
  startShowWatchdog()
  try {
    const payload = await invoke<PinPayload>('get_pin_image')
    configurePin(payload)
  } catch (err) {
    if (disposed) return
    console.error('Failed to load pin:', err)
    error.value = t('pin.failed')
    void showPinWindow()
  }
}
onMounted(() => {
  void init()
})

onUnmounted(() => {
  disposed = true
  setPinHover(false)
  window.removeEventListener('pointermove', onResizePointerMove)
  window.removeEventListener('pointerup', onResizePointerUp)
  window.removeEventListener('pointercancel', onResizePointerUp)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('resize', syncViewport)
  unlistenFocus?.()
  unlistenFocus = null
  unlistenScale?.()
  unlistenScale = null
  unlistenPinImage?.()
  unlistenPinImage = null
  unlistenPinMenu?.()
  unlistenPinMenu = null
  if (feedbackTimer) clearTimeout(feedbackTimer)
  if (showTimer) clearTimeout(showTimer)
  if (zoomRetryTimer !== null) {
    clearTimeout(zoomRetryTimer)
    zoomRetryTimer = null
  }
  if (resizeFrame) cancelAnimationFrame(resizeFrame)
  if (pointerDragFrame) cancelAnimationFrame(pointerDragFrame)
  pointerDrag = null
  pinMoveQueuedPhysical = null
  zoomQueue = null
})
</script>

<template>
  <div
    v-show="pinVisible"
    ref="pinRoot"
    class="pin-root"
    @pointerenter="setPinHover(true)"
    @pointerleave="onRootPointerLeave"
    :style="{
      '--pin-background': pinBackground,
      '--pin-pad': `${pinPad}px`,
      '--pin-opacity': String(pinOpacity),
      '--pin-toolbar-top': `${toolbarInset.top}px`,
      '--pin-toolbar-right': `${toolbarInset.right}px`,
    }"
    @pointerdown.capture="interruptPointerDrag"
    @pointerdown="onRootPointerDown"
    @pointermove="onRootPointerMove"
    @pointerup="onRootPointerUp"
    @pointercancel="onRootPointerUp"
    @click="onRootClick"
    @dblclick="onRootDoubleClick"
    @contextmenu="onRootContextMenu"
    @wheel.prevent="onWheel"
  >
    <div class="pin-surface" :class="{ 'pin-surface--active': active, 'pin-surface--no-glow': !glowVisible }">
      <img
        v-if="imageUrl"
        class="pin-image"
        :src="imageUrl"
        alt=""
        draggable="false"
        decoding="sync"
        fetchpriority="high"
        @load="onImageLoad"
        @error="onImageError"
      />
      <div v-if="error || !imageUrl" class="pin-loading" :class="{ 'pin-loading--error': error }">
        {{ error || t('pin.loading') }}
      </div>
    </div>

    <div v-if="showState && showStateChip" class="pin-state" @pointerdown.stop @dblclick.stop>
      <svg v-if="locked" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      </svg>
      <span>{{ zoomPercent }}%</span>
      <span v-if="pinOpacity < 0.995">· {{ opacityPercent }}%</span>
    </div>

    <div
      v-if="showStateBadge"
      class="pin-state-badge"
      :class="{
        'pin-state-badge--tiny': toolbarMode === 'tiny',
        'pin-state-badge--short': toolbarSize !== 'regular',
      }"
      @pointerdown.stop
      @dblclick.stop
    >
      <svg v-if="locked" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="5" y="11" width="14" height="10" rx="2" />
        <path d="M8 11V7a4 4 0 0 1 8 0v4" />
      </svg>
      <template v-if="toolbarMode !== 'tiny'">
        <span>{{ zoomPercent }}%</span>
        <span v-if="pinOpacity < 0.995">· {{ opacityPercent }}%</span>
      </template>
    </div>

    <div
      class="pin-actions"
      :class="[`pin-actions--${toolbarMode}`, `pin-actions--${toolbarSize}`]"
      @pointerdown.stop
      @dblclick.stop
    >
      <template v-if="toolbarMode === 'full'">
        <button type="button" class="pin-action" :title="`${t('pin.copy')} (${modLabel}+C)`" @click="copyImage">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="8" y="8" width="12" height="12" rx="2" />
            <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
          </svg>
        </button>
        <button type="button" class="pin-action" :title="`${t('pin.save')} (${modLabel}+S)`" @click="saveImage">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3v11m0 0 4-4m-4 4-4-4M5 16v3h14v-3" />
          </svg>
        </button>
        <button
          type="button"
          class="pin-action pin-action--lock"
          :class="{ 'pin-action--active': locked }"
          :title="`${locked ? t('pin.unlock') : t('pin.lock')} (L)`"
          @click="toggleLock"
        >
          <svg v-if="locked" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 8 0v4" />
          </svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true">
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V7a4 4 0 0 1 7.5-1.8" />
          </svg>
        </button>
        <button
          type="button"
          class="pin-action pin-action--glow"
          :class="{ 'pin-action--active': glowVisible }"
          :title="`${glowVisible ? t('pin.hideGlow') : t('pin.showGlow')} (G)`"
          @click="toggleGlow"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="3.5" />
            <path
              d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"
            />
          </svg>
        </button>
        <button
          type="button"
          class="pin-action pin-action--reset"
          :title="`${t('pin.reset')} (${modLabel}+0)`"
          @click="resetView"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 12a9 9 0 1 0 2.64-6.36" />
            <path d="M3 4v6h6" />
          </svg>
        </button>
        <button type="button" class="pin-action" :title="`${t('pin.close')} (Esc)`" @click="closePin">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </template>
      <template v-else>
        <button
          type="button"
          class="pin-action pin-action--more"
          :title="t('pin.more')"
          :aria-label="t('pin.more')"
          @click="openMenu"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="5" cy="12" r="1.7" />
            <circle cx="12" cy="12" r="1.7" />
            <circle cx="19" cy="12" r="1.7" />
          </svg>
        </button>
        <button
          v-if="toolbarMode === 'compact'"
          type="button"
          class="pin-action"
          :title="`${t('pin.close')} (Esc)`"
          :aria-label="t('pin.close')"
          @click="closePin"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </template>
    </div>

    <div
      class="pin-feedback"
      :class="{
        'pin-feedback--visible': feedback,
        'pin-feedback--compact': toolbarMode !== 'full' || toolbarSize !== 'regular',
      }"
    >
      {{ feedback }}
    </div>

    <div
      class="pin-resize"
      :title="t('pin.resize')"
      @pointerdown="onResizePointerDown"
      @pointerup="onResizePointerUp"
      @dblclick.stop
    />
  </div>
</template>

<style scoped>
.pin-root {
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: transparent;
  user-select: none;
  touch-action: none;
}

/* The window has a transparent margin so the glow can be drawn OUTSIDE the
   image instead of tinting its edges. No border/ring in any state. */
.pin-surface {
  position: absolute;
  inset: var(--pin-pad, 12px);
  overflow: hidden;
  background: var(--pin-background, #111);
  box-shadow: 0 0 5px 1px rgba(10, 132, 255, 0.45);
  opacity: var(--pin-opacity, 1);
  transition:
    box-shadow 150ms ease,
    opacity 80ms linear;
}

.pin-root:hover .pin-surface:not(.pin-surface--active) {
  box-shadow: 0 0 6px 1px rgba(10, 132, 255, 0.55);
}

.pin-surface--active {
  box-shadow: 0 0 7px 1px rgba(10, 132, 255, 0.6);
}

.pin-root:hover .pin-surface--active {
  box-shadow: 0 0 8px 2px rgba(10, 132, 255, 0.7);
}

/* Explicit per-pin override: when the glow is off the pad collapses to zero,
   and the shadow must not be re-added by the hover/active rules above. */
.pin-surface.pin-surface--no-glow {
  box-shadow: none !important;
}

.pin-image {
  width: 100%;
  height: 100%;
  object-fit: fill;
  display: block;
  pointer-events: none;
  user-select: none;
}

.pin-loading {
  position: absolute;
  inset: 0;
  z-index: 2;
  display: grid;
  place-items: center;
  color: rgba(255, 255, 255, 0.45);
  font-size: 12px;
}

.pin-loading--error {
  background: #1e1e20;
  color: #fff;
}

.pin-actions {
  position: absolute;
  top: var(--pin-toolbar-top, calc(var(--pin-pad, 12px) + 6px));
  right: var(--pin-toolbar-right, calc(var(--pin-pad, 12px) + 6px));
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 8px;
  background: rgba(28, 28, 30, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
  opacity: 0;
  transform: translateY(-2px);
  pointer-events: none;
  transition:
    opacity 120ms ease,
    transform 120ms ease;
}

.pin-root:hover .pin-actions {
  opacity: 1;
  transform: translateY(0);
  pointer-events: auto;
}

.pin-action {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, 0.62);
  cursor: pointer;
}

.pin-action:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}

.pin-action--active {
  background: rgba(10, 132, 255, 0.28);
  color: #ffffff;
}

.pin-action svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.pin-action--more svg {
  fill: currentColor;
  stroke: none;
}

/* Narrow pins keep every action reachable: ⋯ opens the native context menu at
   the cursor; the horizontal tiers only decide how many buttons fit. */
.pin-actions--small {
  gap: 2px;
  padding: 2px;
}

.pin-actions--small .pin-action {
  width: 20px;
  height: 20px;
  border-radius: 5px;
}

.pin-actions--small .pin-action svg {
  width: 12px;
  height: 12px;
}

.pin-actions--micro {
  gap: 1px;
  padding: 1px;
  border-radius: 5px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
}

.pin-actions--micro .pin-action {
  width: 16px;
  height: 16px;
  border-radius: 4px;
}

.pin-actions--micro .pin-action svg {
  width: 10px;
  height: 10px;
}

.pin-state {
  position: absolute;
  top: calc(var(--pin-pad, 12px) + 6px);
  left: calc(var(--pin-pad, 12px) + 6px);
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 7px;
  border-radius: 6px;
  background: rgba(28, 28, 30, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.72);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;
}

.pin-root:hover .pin-state {
  opacity: 1;
}

.pin-state svg {
  width: 11px;
  height: 11px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.pin-state-badge {
  position: absolute;
  left: calc(var(--pin-pad, 12px) + 6px);
  bottom: calc(var(--pin-pad, 12px) + 6px);
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 3px;
  padding: 2px 6px;
  border-radius: 9999px;
  background: rgba(28, 28, 30, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.76);
  font-size: 9.5px;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  opacity: 0;
  pointer-events: none;
  transition: opacity 120ms ease;
}

.pin-root:hover .pin-state-badge {
  opacity: 1;
}

.pin-state-badge--short {
  bottom: calc(var(--pin-pad, 12px) + 2px);
}

.pin-state-badge--tiny {
  left: calc(var(--pin-pad, 12px) + 3px);
  bottom: calc(var(--pin-pad, 12px) + 3px);
  padding: 1px 2px;
}

.pin-state-badge svg {
  width: 10px;
  height: 10px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.pin-resize {
  position: absolute;
  right: var(--pin-pad, 12px);
  bottom: var(--pin-pad, 12px);
  z-index: 2;
  width: 14px;
  height: 14px;
  cursor: nwse-resize;
  opacity: 0;
  background: linear-gradient(135deg, transparent 0 46%, rgba(255, 255, 255, 0.55) 46% 54%, transparent 54% 100%);
  transition: opacity 120ms ease;
}

.pin-root:hover .pin-resize {
  opacity: 1;
}

.pin-feedback {
  position: absolute;
  left: 50%;
  bottom: calc(var(--pin-pad, 12px) + 10px);
  z-index: 2;
  transform: translateX(-50%) translateY(4px);
  padding: 5px 12px;
  border-radius: 9999px;
  background: rgba(28, 28, 30, 0.92);
  color: rgba(255, 255, 255, 0.92);
  font-size: 11.5px;
  opacity: 0;
  pointer-events: none;
  transition:
    opacity 120ms ease,
    transform 120ms ease;
}

.pin-feedback--visible {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}

.pin-feedback--compact {
  bottom: calc(var(--pin-pad, 12px) + 2px);
  max-width: calc(100vw - 8px);
  padding: 2px 6px;
  font-size: 10px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
