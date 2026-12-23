<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { Copy, Download, GripVertical, Pin, Pipette, Plus, Redo2, RotateCcw, Trash2, Undo2, X } from '@lucide/vue'
import { logDiagnostic } from '../utils/diagnosticEvents'
import { useI18n } from '../i18n'
import ColorPickerPanel from './ColorPickerPanel.vue'
import TextBox from './TextBox.vue'
import { useDrawing, type DrawAction, type MosaicSampleMode } from '../composables/useDrawing'
import type { TextOutlineStyle } from '../composables/drawingTypes'
import { COLOR_PALETTE } from '../constants/colors'
import { stampFontSizeFromWidth, stampLabel, type StampKind } from '../constants/stamp'
import { createDefaultTextOutline, resolveTextOutlineColor } from '../constants/textOutline'
import {
  WIDTH_PRESETS,
  createDefaultLineWidths,
  nextShapeFill,
  nextStrokeDashStyle,
  textSizeForLineWidth,
} from '../constants/tools'
import {
  CAPTURE_DRAW_TOOL_DEFS,
  CAPTURE_SELECT_TOOL_DEF,
  CAPTURE_TOOL_DEFS,
  CAPTURE_WIDTH_PRESETS,
  captureFileName,
  clampToolbarPosition,
  computeCaptureBarLayout,
  computeColorPickerPosition,
  getCaptureToolMemory,
  nearestCaptureWidthIndex,
  recordCaptureRecentColor,
  resolveCaptureKeyAction,
  shouldShowCaptureSubBar,
  updateCaptureToolMemory,
  type CaptureAnnotationTool,
} from '../utils/captureAnnotation'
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
import { rgbToHex } from '../utils/colorMath'
import { resolveColorPalette, stepPaletteColor } from '../utils/colorOrder'
import { resolveInkTaper } from '../utils/inkTaper'
import { MOSAIC_GRAIN_PRESETS, type MosaicGrain, type MosaicRect } from '../utils/mosaic'
import { noteStableViewportSample } from '../utils/overlayViewport'
import { isMacOS } from '../utils/platform'
import { parseZoomFrame } from '../utils/staticZoom'
import { localCaptureFrame } from '../composables/captureLocalFrame'
import type { AppConfig } from '../types/app'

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

type AnnotationPointerOp =
  | { type: 'draw' }
  | { type: 'moveObj'; start: Point; moved: boolean }
  | { type: 'reshapeObj' }
  | { type: 'marquee'; start: Point }

const { t } = useI18n()
const isMac = isMacOS()
const saveShortcutLabel = computed(() => (isMac ? '⌘S' : 'Ctrl+S'))
const undoShortcutLabel = computed(() => (isMac ? '⌘Z' : 'Ctrl+Z'))
const redoShortcutLabel = computed(() => (isMac ? '⌘⇧Z' : 'Ctrl+Y'))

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
const previewImgRef = ref<HTMLImageElement | null>(null)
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

// ---------------------------------------------------------------------------
// Inline capture annotation state (isolated from the full-screen DrawingOverlay)
// ---------------------------------------------------------------------------

const historyCanvasRef = ref<HTMLCanvasElement | null>(null)
const previewCanvasRef = ref<HTMLCanvasElement | null>(null)
const toolbarRef = ref<HTMLDivElement | null>(null)
const toolbarStackRef = ref<HTMLDivElement | null>(null)
const subbarRef = ref<HTMLDivElement | null>(null)
const measuredToolbarWidth = ref(580)
const textBoxRef = ref<InstanceType<typeof TextBox> | null>(null)

/** Manual toolbar position when dragged by the user; null = auto-follow selection. */
const toolbarManualPos = ref<Point | null>(null)
let toolbarDragCleanup: (() => void) | null = null

/** Fixed viewport coordinates for the color picker popover so it never clips off-screen. */
const colorPickerPos = ref<{ left: number; top: number } | null>(null)

/** Brief toast feedback pill for keyboard/wheel style changes and copy actions. */
const captureToast = ref('')
let captureToastTimer: ReturnType<typeof setTimeout> | null = null

/** Instant dark hover tooltip for capture toolbar buttons (delegated via data-tooltip). */
const hoveredTooltip = ref<{ label: string; shortcut?: string; x: number; y: number; above: boolean } | null>(null)
let tooltipTargetEl: HTMLElement | null = null
let tooltipShowTimer: ReturnType<typeof setTimeout> | null = null

const activeAnnotationTool = ref<CaptureAnnotationTool | null>(null)
const paletteColors = ref<string[]>([...COLOR_PALETTE])
const textOutline = ref<TextOutlineStyle>(createDefaultTextOutline())
const annotOp = ref<AnnotationPointerOp | null>(null)
const hoverObjectCursor = ref<string | null>(null)

/** Remembers the user's non-mosaic rect fill/borderless when toggling mosaic on/off. */
let savedRectFill = 0
let savedRectBorderless = false

/** Capture-local stamp counters so each Alt+S starts cleanly at 1 / A. */
const captureStampKind = ref<StampKind>('number')
const captureStampNextNumber = ref(1)
const captureStampNextLetter = ref(1)

/** Custom color picker popover & live screen loupe (eyedropper + selection resize). */
const customColorPickerOpen = ref(false)
const colorPickerTarget = ref<'color' | 'textOutline'>('color')
const captureRecentColors = ref<string[]>([])
const eyedropperActive = ref(false)
const loupePos = ref<Point | null>(null)
const loupeColor = ref<string | null>(null)
const loupeCanvasRef = ref<HTMLCanvasElement | null>(null)
let loupeSampleSeq = 0
let lastLoupeSampleAt = 0
const EYEDROPPER_PATCH_PX = 11
const EYEDROPPER_LOUPE_SIZE = 88
const EYEDROPPER_THROTTLE_MS = 32

const textBoxPos = ref<Point | null>(null)
const textBoxInitialText = ref('')
const textBoxColor = ref(COLOR_PALETTE[0])
const textBoxFontSize = ref(16)
const textBoxRotation = ref(0)
const textBoxStretchX = ref(1)
const textBoxWidthPx = ref(0)
let editingTextBackup: DrawAction | null = null
let userPickedColor = false
let pendingMosaicSamples = 0
let mosaicDrainWaiters: (() => void)[] = []

const MOSAIC_SAMPLE_MAX_SIDE = 512

function waitForPendingMosaicSamples(timeoutMs = 300): Promise<void> {
  if (pendingMosaicSamples <= 0) return Promise.resolve()
  return new Promise((resolve) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, timeoutMs)
    mosaicDrainWaiters.push(done)
  })
}

function shrinkSampleCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const longest = Math.max(source.width, source.height)
  if (longest <= MOSAIC_SAMPLE_MAX_SIDE) return source
  const scale = MOSAIC_SAMPLE_MAX_SIDE / longest
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(source.width * scale))
  canvas.height = Math.max(1, Math.round(source.height * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return source
  ctx.imageSmoothingEnabled = true
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  return canvas
}

/**
 * Sample pixels from the already-frozen capture frame for mosaic fills.
 *
 * Uses local zoom canvas or decoded freeze <img> first (0ms synchronous), and
 * falls back to cropping the frozen CaptureState bitmap in Rust so mosaic
 * never hides the overlay or reads a changed live desktop.
 */
async function sampleCaptureRegion(rect: MosaicRect, _mode: MosaicSampleMode): Promise<HTMLCanvasElement | null> {
  if (!(rect.width >= 1 && rect.height >= 1) || viewportWidth.value <= 0 || viewportHeight.value <= 0) return null
  pendingMosaicSamples += 1
  try {
    const cropFromDrawable = (
      drawable: CanvasImageSource,
      naturalWidth: number,
      naturalHeight: number,
    ): HTMLCanvasElement | null => {
      if (!(naturalWidth > 0 && naturalHeight > 0)) return null
      const sx = naturalWidth / viewportWidth.value
      const sy = naturalHeight / viewportHeight.value
      const srcX = Math.max(0, Math.floor(rect.x * sx))
      const srcY = Math.max(0, Math.floor(rect.y * sy))
      const srcW = Math.max(1, Math.min(naturalWidth - srcX, Math.ceil(rect.width * sx)))
      const srcH = Math.max(1, Math.min(naturalHeight - srcY, Math.ceil(rect.height * sy)))
      const canvas = document.createElement('canvas')
      canvas.width = srcW
      canvas.height = srcH
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      try {
        ctx.drawImage(drawable, srcX, srcY, srcW, srcH, 0, 0, srcW, srcH)
        // Verify the canvas is not CORS-tainted before using it on historyCanvas.
        ctx.getImageData(0, 0, 1, 1)
        return shrinkSampleCanvas(canvas)
      } catch {
        return null
      }
    }

    const localFrame = localCaptureFrame.value
    if (localFrame && localFrame.width > 0 && localFrame.height > 0) {
      const cropped = cropFromDrawable(localFrame, localFrame.width, localFrame.height)
      if (cropped) return cropped
    }

    const img = previewImgRef.value
    if (img && previewVisible.value && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const cropped = cropFromDrawable(img, img.naturalWidth, img.naturalHeight)
      if (cropped) return cropped
    }

    try {
      const body = await invoke<ArrayBuffer | Uint8Array | number[]>('capture_sample_region', {
        selection: rect,
        viewportWidth: viewportWidth.value,
        viewportHeight: viewportHeight.value,
      })
      const frame = parseZoomFrame(body)
      if (!frame) return null
      const canvas = document.createElement('canvas')
      canvas.width = frame.width
      canvas.height = frame.height
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0)
      return shrinkSampleCanvas(canvas)
    } catch {
      return null
    }
  } finally {
    pendingMosaicSamples = Math.max(0, pendingMosaicSamples - 1)
    if (pendingMosaicSamples === 0 && mosaicDrainWaiters.length > 0) {
      mosaicDrainWaiters.splice(0).forEach((resolve) => resolve())
    }
  }
}

const drawing = useDrawing(historyCanvasRef, previewCanvasRef, {
  sampleDesktop: sampleCaptureRegion,
})
/** Existing endpoint the active line / arrow endpoint is snapped to, for the snap marker. */
const snapAnchor = drawing.snapAnchor

const hasSelection = computed(() => {
  const rect = selection.value
  return !!rect && rect.width >= 2 && rect.height >= 2
})

const hasSelectedObjects = computed(() => drawing.selectedActions.value.length > 0)
const hasSelectedFillable = computed(() =>
  drawing.selectedActions.value.some((a) => a.tool === 'rect' || a.tool === 'ellipse'),
)
const hasSelectedDashable = computed(() =>
  drawing.selectedActions.value.some(
    (a) => a.tool === 'rect' || a.tool === 'ellipse' || a.tool === 'arrow' || a.tool === 'pen',
  ),
)
const showSubBar = computed(() => shouldShowCaptureSubBar(activeAnnotationTool.value, hasSelectedObjects.value))
const isMosaicTool = computed(() => activeAnnotationTool.value === 'mosaic')
const showShapeFillControls = computed(
  () =>
    activeAnnotationTool.value === 'rect' ||
    activeAnnotationTool.value === 'ellipse' ||
    (activeAnnotationTool.value === 'select' && hasSelectedFillable.value),
)
const showDashControl = computed(
  () =>
    activeAnnotationTool.value === 'rect' ||
    activeAnnotationTool.value === 'ellipse' ||
    activeAnnotationTool.value === 'arrow' ||
    activeAnnotationTool.value === 'pen' ||
    (activeAnnotationTool.value === 'select' && hasSelectedDashable.value),
)
const activeShapeFill = computed(() => {
  if (activeAnnotationTool.value === 'select' && hasSelectedFillable.value) {
    const first = drawing.selectedActions.value.find((a) => a.tool === 'rect' || a.tool === 'ellipse')
    if (first) return first.fillMode === 'mosaic' ? 0 : (first.fill ?? 0)
  }
  return drawing.shapeFill.value
})
const activeShapeBorderless = computed(() => {
  if (activeAnnotationTool.value === 'select' && hasSelectedFillable.value) {
    const first = drawing.selectedActions.value.find((a) => a.tool === 'rect' || a.tool === 'ellipse')
    if (first) return !!first.borderless
  }
  return drawing.shapeBorderless.value
})
const activeDashStyle = computed(() => {
  if (activeAnnotationTool.value === 'select' && hasSelectedDashable.value) {
    const first = drawing.selectedActions.value.find(
      (a) => a.tool === 'rect' || a.tool === 'ellipse' || a.tool === 'arrow' || a.tool === 'pen',
    )
    if (first) return first.dashStyle ?? 'solid'
  }
  return drawing.shapeDashStyle.value
})
const fillControlTitle = computed(() => {
  const fill = activeShapeFill.value
  const label = fill >= 1 ? t('capture.fillSolid') : fill > 0 ? t('capture.fillTranslucent') : t('capture.fillOutline')
  return t('toolbar.shortcutTooltip', { label, shortcut: 'F' })
})
const dashControlTitle = computed(() => {
  const style = activeDashStyle.value
  const label =
    style === 'dashed' ? t('capture.dashDashed') : style === 'dotted' ? t('capture.dashDotted') : t('capture.dashSolid')
  return t('toolbar.shortcutTooltip', { label, shortcut: 'D' })
})
const isCustomColorActive = computed(
  () => !paletteColors.value.some((c) => c.toUpperCase() === drawing.currentColor.value.toUpperCase()),
)
const resolvedTextOutlineColor = computed(() => resolveTextOutlineColor(textOutline.value, drawing.currentColor.value))
const colorPickerInitialColor = computed(() =>
  colorPickerTarget.value === 'textOutline' ? resolvedTextOutlineColor.value : drawing.currentColor.value,
)
const nextCaptureStampLabel = computed(() =>
  captureStampKind.value === 'number'
    ? stampLabel('number', captureStampNextNumber.value)
    : stampLabel('letter', captureStampNextLetter.value),
)
const canResetCaptureStamp = computed(() =>
  captureStampKind.value === 'number' ? captureStampNextNumber.value > 1 : captureStampNextLetter.value > 1,
)
const activeWidthIndex = computed(() => nearestCaptureWidthIndex(drawing.lineWidth.value))
const isTextOrStampTool = computed(
  () => activeAnnotationTool.value === 'text' || activeAnnotationTool.value === 'stamp',
)
const showLoupe = computed(() => {
  if (eyedropperActive.value && loupePos.value) return true
  if ((drag.value?.type === 'new' || drag.value?.type === 'resize') && drag.value.moved && loupePos.value) return true
  return false
})
const loupeCoordsLabel = computed(() => {
  const p = loupePos.value
  if (!p) return ''
  return `${Math.round(p.x * deviceScale.value)}, ${Math.round(p.y * deviceScale.value)}`
})
const eyedropperLoupeStyle = computed(() => {
  const p = loupePos.value
  if (!p) return {}
  const offset = 18
  const loupeW = 104
  const loupeH = 122
  const left = p.x + offset + loupeW > viewportWidth.value - 8 ? Math.max(8, p.x - offset - loupeW) : p.x + offset
  const top = p.y + offset + loupeH > viewportHeight.value - 8 ? Math.max(8, p.y - offset - loupeH) : p.y + offset
  return { left: `${Math.round(left)}px`, top: `${Math.round(top)}px` }
})
const colorPickerStyle = computed(() => {
  const pos = colorPickerPos.value
  if (!pos) return undefined
  return { left: `${pos.left}px`, top: `${pos.top}px` }
})
const hoveredTooltipStyle = computed(() => {
  const tip = hoveredTooltip.value
  if (!tip) return undefined
  return {
    left: `${Math.round(tip.x)}px`,
    top: `${Math.round(tip.y)}px`,
  }
})

const captureDrawTools = computed(() =>
  CAPTURE_DRAW_TOOL_DEFS.map((def) => ({
    ...def,
    label: def.id === 'mosaic' ? t('capture.mosaic') : t(`tools.${def.id}`),
  })),
)
const captureSelectTool = computed(() => ({
  ...CAPTURE_SELECT_TOOL_DEF,
  label: t('tools.select'),
}))

/** Clip rendered annotation ink cleanly to the capture selection rectangle. */
const annotationClipStyle = computed(() => {
  const rect = selection.value
  if (!rect) return undefined
  const top = Math.max(0, rect.y)
  const left = Math.max(0, rect.x)
  const right = Math.max(0, viewportWidth.value - (rect.x + rect.width))
  const bottom = Math.max(0, viewportHeight.value - (rect.y + rect.height))
  return { clipPath: `inset(${top}px ${right}px ${bottom}px ${left}px)` }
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

function syncAnnotationCanvasSize() {
  const w = Math.max(1, Math.round(viewportWidth.value * deviceScale.value))
  const h = Math.max(1, Math.round(viewportHeight.value * deviceScale.value))
  let resized = false
  for (const canvas of [historyCanvasRef.value, previewCanvasRef.value]) {
    if (!canvas) continue
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
      resized = true
    }
  }
  if (resized && (drawing.canClear.value || hasSelectedObjects.value)) {
    drawing.redrawAll()
  }
}

function measureToolbarWidth() {
  const el = toolbarRef.value
  if (!el) return
  const width = el.offsetWidth
  if (width > 0) measuredToolbarWidth.value = width
}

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

watch([viewportWidth, viewportHeight, deviceScale], () => {
  if (activeAnnotationTool.value || drawing.canClear.value) {
    syncAnnotationCanvasSize()
  }
  if (!hoverResting.value) return
  if (lastPointer.value) scheduleHover(lastPointer.value)
  else applyRestingSelection()
})

const cursor = computed(() => {
  if (eyedropperActive.value) return 'crosshair'
  if (drag.value?.type === 'resize') return handleCursor(drag.value.handle)
  if (hoverHandle.value) return handleCursor(hoverHandle.value)
  if (activeAnnotationTool.value) {
    if (activeAnnotationTool.value === 'select') {
      return hoverObjectCursor.value ?? 'default'
    }
    if (activeAnnotationTool.value === 'text') return 'text'
    return 'crosshair'
  }
  if (hoverResting.value) return 'crosshair'
  const rect = selection.value
  const p = lastPointer.value
  if (rect && p && pointInRect(rect, p.x, p.y)) return 'move'
  return 'crosshair'
})

const barLayout = computed(() => {
  const rect = selection.value
  if (!rect) return { top: 0, offsetX: 0, subBarAbove: false }
  return computeCaptureBarLayout({
    selection: rect,
    viewportWidth: viewportWidth.value,
    viewportHeight: viewportHeight.value,
    mainWidth: measuredToolbarWidth.value,
    hasSubBar: showSubBar.value,
  })
})

const toolbarTop = computed(() => `${barLayout.value.top}px`)
const toolbarOffset = computed(() => barLayout.value.offsetX)
const subBarAbove = computed(() => barLayout.value.subBarAbove)
const effectiveSubBarAbove = computed(() => {
  const manual = toolbarManualPos.value
  if (manual) {
    return showSubBar.value && manual.y + 46 + 6 + 40 > viewportHeight.value - 8
  }
  return subBarAbove.value
})
const toolbarWrapStyle = computed(() => {
  const manual = toolbarManualPos.value
  if (manual) {
    const height = showSubBar.value ? 92 : 46
    const clampedY = Math.max(8, Math.min(manual.y, viewportHeight.value - height - 8))
    return {
      left: `${manual.x}px`,
      top: `${clampedY}px`,
      right: 'auto',
      justifyContent: 'flex-start',
    }
  }
  return { top: toolbarTop.value }
})
const toolbarStackStyle = computed(() =>
  toolbarManualPos.value ? { transform: 'none' } : { transform: `translateX(${toolbarOffset.value}px)` },
)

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

function showCaptureToast(message: string) {
  if (!message) return
  captureToast.value = message
  if (captureToastTimer) clearTimeout(captureToastTimer)
  captureToastTimer = setTimeout(() => {
    captureToastTimer = null
    captureToast.value = ''
  }, 900)
}

function hideToolbarTooltip() {
  tooltipTargetEl = null
  if (tooltipShowTimer) {
    clearTimeout(tooltipShowTimer)
    tooltipShowTimer = null
  }
  hoveredTooltip.value = null
}

function showTooltipForElement(el: HTMLElement) {
  const label = el.dataset.tooltip
  if (!label) {
    hideToolbarTooltip()
    return
  }
  const shortcut = el.dataset.tooltipKey || undefined
  const rect = el.getBoundingClientRect()
  const above = rect.top >= 40
  const x = Math.min(Math.max(rect.left + rect.width / 2, 72), Math.max(72, viewportWidth.value - 72))
  const y = above ? rect.top - 8 : rect.bottom + 8
  hoveredTooltip.value = { label, shortcut, x, y, above }
}

function onToolbarPointerOver(event: PointerEvent) {
  const el = (event.target as HTMLElement | null)?.closest('button[data-tooltip]') as HTMLElement | null
  if (!el) {
    hideToolbarTooltip()
    return
  }
  if (el === tooltipTargetEl) return
  tooltipTargetEl = el
  if (tooltipShowTimer) {
    clearTimeout(tooltipShowTimer)
    tooltipShowTimer = null
  }
  if (hoveredTooltip.value) {
    showTooltipForElement(el)
    return
  }
  tooltipShowTimer = setTimeout(() => {
    tooltipShowTimer = null
    if (tooltipTargetEl === el) showTooltipForElement(el)
  }, 150)
}

function onToolbarPointerLeave() {
  hideToolbarTooltip()
}

function updateColorPickerPosition() {
  if (!customColorPickerOpen.value) {
    colorPickerPos.value = null
    return
  }
  const anchorEl = subbarRef.value ?? toolbarRef.value
  const rect = anchorEl?.getBoundingClientRect()
  const anchorRect: Rect =
    rect && rect.width > 0 && rect.height > 0
      ? { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
      : { x: viewportWidth.value / 2 - 160, y: barLayout.value.top, width: 320, height: 40 }
  colorPickerPos.value = computeColorPickerPosition({
    anchorRect,
    panelWidth: 236,
    panelHeight: colorPickerTarget.value === 'textOutline' ? 320 : 288,
    viewportWidth: viewportWidth.value,
    viewportHeight: viewportHeight.value,
  })
}

function stopToolbarDrag() {
  if (toolbarDragCleanup) {
    toolbarDragCleanup()
    toolbarDragCleanup = null
  }
}

function onToolbarDragStart(event: PointerEvent) {
  if (event.button !== 0) return
  event.preventDefault()
  hideToolbarTooltip()
  stopToolbarDrag()
  const handleEl = event.currentTarget as HTMLElement | null
  const pointerId = event.pointerId
  try {
    handleEl?.setPointerCapture?.(pointerId)
  } catch {
    /* synthetic event without active pointerId */
  }
  const stack = toolbarStackRef.value
  const rect = stack?.getBoundingClientRect()
  const originX = toolbarManualPos.value?.x ?? rect?.left ?? 8
  const originY = toolbarManualPos.value?.y ?? rect?.top ?? barLayout.value.top
  const width = rect?.width && rect.width > 0 ? rect.width : measuredToolbarWidth.value
  const height = rect?.height && rect.height > 0 ? rect.height : showSubBar.value ? 92 : 46
  const startX = event.clientX
  const startY = event.clientY

  const onMove = (ev: PointerEvent) => {
    // Safety net: if pointerup happened outside the webview, stop immediately when button is no longer held.
    if (typeof ev.buttons === 'number' && ev.buttons === 0) {
      stopToolbarDrag()
      return
    }
    toolbarManualPos.value = clampToolbarPosition({
      x: originX + (ev.clientX - startX),
      y: originY + (ev.clientY - startY),
      width,
      height,
      viewportWidth: viewportWidth.value,
      viewportHeight: viewportHeight.value,
    })
    if (customColorPickerOpen.value) {
      void nextTick(updateColorPickerPosition)
    }
  }
  const onUp = () => {
    stopToolbarDrag()
  }
  // Use capture phase so `.capture-toolbar-wrap`'s `@pointermove.stop` / `@pointerup.stop`
  // cannot swallow the drag move or release when the pointer is over the toolbar.
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onUp, true)
  window.addEventListener('mouseup', onUp, true)
  window.addEventListener('blur', onUp)
  handleEl?.addEventListener('lostpointercapture', onUp)
  toolbarDragCleanup = () => {
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onUp, true)
    window.removeEventListener('mouseup', onUp, true)
    window.removeEventListener('blur', onUp)
    handleEl?.removeEventListener('lostpointercapture', onUp)
    try {
      handleEl?.releasePointerCapture?.(pointerId)
    } catch {
      /* pointer already released */
    }
  }
}

function resetToolbarManualPos() {
  toolbarManualPos.value = null
  if (customColorPickerOpen.value) {
    void nextTick(updateColorPickerPosition)
  }
}

function resetCaptureStampCounters() {
  captureStampNextNumber.value = 1
  captureStampNextLetter.value = 1
}

function resetActiveCaptureStampCounter() {
  if (captureStampKind.value === 'number') {
    captureStampNextNumber.value = 1
  } else {
    captureStampNextLetter.value = 1
  }
  showCaptureToast(t('capture.stampResetDone', { label: nextCaptureStampLabel.value }))
}

function takeCaptureStampLabel(): string {
  if (captureStampKind.value === 'number') {
    const label = stampLabel('number', captureStampNextNumber.value)
    captureStampNextNumber.value += 1
    return label
  }
  const label = stampLabel('letter', captureStampNextLetter.value)
  captureStampNextLetter.value += 1
  return label
}

function toggleCaptureStampKind() {
  captureStampKind.value = captureStampKind.value === 'number' ? 'letter' : 'number'
  updateCaptureToolMemory({ stampKind: captureStampKind.value })
}

function toggleCaptureTextOutline() {
  const next = !textOutline.value.enabled
  textOutline.value = { ...textOutline.value, enabled: next }
  updateCaptureToolMemory({ textOutlineEnabled: next })
}

function selectMosaicGrain(grain: MosaicGrain, announce = false) {
  drawing.setMosaicGrain(grain)
  updateCaptureToolMemory({ mosaicGrain: grain })
  if (announce) {
    showCaptureToast(
      t(grain === 'fine' ? 'capture.mosaicFine' : grain === 'coarse' ? 'capture.mosaicCoarse' : 'capture.mosaicMedium'),
    )
  }
}

function stepMosaicGrain(direction: 1 | -1) {
  const idx = MOSAIC_GRAIN_PRESETS.indexOf(drawing.mosaicGrain.value)
  const nextIdx = Math.max(0, Math.min(MOSAIC_GRAIN_PRESETS.length - 1, (idx === -1 ? 1 : idx) + direction))
  selectMosaicGrain(MOSAIC_GRAIN_PRESETS[nextIdx], true)
}

function announceCurrentFill() {
  const fill = activeShapeFill.value
  showCaptureToast(
    fill >= 1 ? t('capture.fillSolid') : fill > 0 ? t('capture.fillTranslucent') : t('capture.fillOutline'),
  )
}

/** Cycle fill style from the toolbar button: outline (0) -> solid (1) -> translucent (0.5) -> outline (0). */
function cycleCaptureFillFromButton() {
  const current = activeShapeFill.value
  const next = current <= 0 ? 1 : current >= 1 ? 0.5 : 0
  if (activeAnnotationTool.value === 'select' && hasSelectedFillable.value) {
    drawing.cycleSelectedFill(1)
    updateCaptureToolMemory({ shapeFill: drawing.shapeFill.value, shapeBorderless: drawing.shapeBorderless.value })
    announceCurrentFill()
    return
  }
  drawing.setShapeFill(next)
  updateCaptureToolMemory({ shapeFill: drawing.shapeFill.value, shapeBorderless: drawing.shapeBorderless.value })
  announceCurrentFill()
}

function toggleCaptureBorderless() {
  if (activeAnnotationTool.value === 'select' && hasSelectedFillable.value) {
    drawing.toggleSelectedBorder()
  } else {
    drawing.setShapeBorderless(!drawing.shapeBorderless.value)
  }
  updateCaptureToolMemory({ shapeBorderless: drawing.shapeBorderless.value })
  showCaptureToast(activeShapeBorderless.value ? t('capture.borderHide') : t('capture.borderShow'))
}

function cycleCaptureDash(direction: 1 | -1 = 1) {
  if (!drawing.cycleSelectedDashStyle(direction)) {
    drawing.setShapeDashStyle(nextStrokeDashStyle(drawing.shapeDashStyle.value, direction))
  }
  updateCaptureToolMemory({ shapeDashStyle: drawing.shapeDashStyle.value })
  const style = activeDashStyle.value
  showCaptureToast(
    style === 'dashed'
      ? t('capture.dashDashed')
      : style === 'dotted'
        ? t('capture.dashDotted')
        : t('capture.dashSolid'),
  )
}

function cancelEyedropper() {
  eyedropperActive.value = false
  loupePos.value = null
  loupeColor.value = null
  loupeSampleSeq += 1
}

function toggleEyedropper() {
  if (eyedropperActive.value) {
    cancelEyedropper()
    return
  }
  customColorPickerOpen.value = false
  hideToolbarTooltip()
  eyedropperActive.value = true
  loupePos.value = lastPointer.value
  if (lastPointer.value) {
    void sampleLoupeAt(lastPointer.value, true)
  }
}

async function copyEyedropperColor() {
  const hex = loupeColor.value ?? (lastPointer.value ? await sampleLoupeAt(lastPointer.value, true) : null)
  if (!hex) return
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(hex)
    } else {
      const ta = document.createElement('textarea')
      ta.value = hex
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    showCaptureToast(t('capture.colorCopied', { color: hex }))
  } catch {
    /* clipboard denied */
  }
}

async function sampleLoupeAt(p: Point, force = false): Promise<string | null> {
  const now = performance.now()
  if (!force && now - lastLoupeSampleAt < EYEDROPPER_THROTTLE_MS) {
    return loupeColor.value
  }
  lastLoupeSampleAt = now
  const seq = ++loupeSampleSeq
  const half = Math.floor(EYEDROPPER_PATCH_PX / 2)
  const x = Math.max(0, Math.min(viewportWidth.value - EYEDROPPER_PATCH_PX, Math.round(p.x - half)))
  const y = Math.max(0, Math.min(viewportHeight.value - EYEDROPPER_PATCH_PX, Math.round(p.y - half)))
  const patchCanvas = await sampleCaptureRegion(
    { x, y, width: EYEDROPPER_PATCH_PX, height: EYEDROPPER_PATCH_PX },
    'preview',
  )
  if (!patchCanvas || seq !== loupeSampleSeq) return null
  const pCtx = patchCanvas.getContext('2d')
  if (!pCtx) return null
  const cx = Math.min(patchCanvas.width - 1, Math.max(0, Math.floor(patchCanvas.width / 2)))
  const cy = Math.min(patchCanvas.height - 1, Math.max(0, Math.floor(patchCanvas.height / 2)))
  let hex: string | null = null
  try {
    const pixel = pCtx.getImageData(cx, cy, 1, 1).data
    hex = rgbToHex({ r: pixel[0], g: pixel[1], b: pixel[2] })
  } catch {
    return null
  }
  if (!showLoupe.value && !force) return hex
  loupeColor.value = hex
  let loupe = loupeCanvasRef.value
  if (!loupe && showLoupe.value) {
    await nextTick()
    if (seq !== loupeSampleSeq) return hex
    loupe = loupeCanvasRef.value
  }
  if (loupe) {
    const lCtx = loupe.getContext('2d')
    if (lCtx) {
      lCtx.imageSmoothingEnabled = false
      lCtx.clearRect(0, 0, loupe.width, loupe.height)
      lCtx.drawImage(patchCanvas, 0, 0, patchCanvas.width, patchCanvas.height, 0, 0, loupe.width, loupe.height)
    }
  }
  return hex
}

function toggleCustomColorPicker() {
  cancelEyedropper()
  hideToolbarTooltip()
  if (customColorPickerOpen.value && colorPickerTarget.value === 'color') {
    customColorPickerOpen.value = false
    return
  }
  colorPickerTarget.value = 'color'
  customColorPickerOpen.value = true
  void nextTick(updateColorPickerPosition)
}

function toggleTextOutlineColorPicker() {
  cancelEyedropper()
  hideToolbarTooltip()
  if (customColorPickerOpen.value && colorPickerTarget.value === 'textOutline') {
    customColorPickerOpen.value = false
    return
  }
  colorPickerTarget.value = 'textOutline'
  customColorPickerOpen.value = true
  void nextTick(updateColorPickerPosition)
}

function resetTextOutlineToAuto() {
  textOutline.value = { ...textOutline.value, colorMode: 'auto' }
  updateCaptureToolMemory({ textOutlineColorMode: 'auto' })
  if (colorPickerTarget.value === 'textOutline') {
    customColorPickerOpen.value = false
  }
}

function onCustomColorConfirm(payload: { color: string; recordRecent: boolean }) {
  if (colorPickerTarget.value === 'textOutline') {
    textOutline.value = {
      ...textOutline.value,
      enabled: true,
      colorMode: 'fixed',
      color: payload.color,
    }
    updateCaptureToolMemory({
      textOutlineEnabled: true,
      textOutlineColorMode: 'fixed',
      textOutlineColor: payload.color,
    })
    if (payload.recordRecent) {
      captureRecentColors.value = recordCaptureRecentColor(payload.color)
    }
    customColorPickerOpen.value = false
    return
  }
  selectCaptureColor(payload.color, payload.recordRecent)
  customColorPickerOpen.value = false
}

function onCustomColorCancel() {
  customColorPickerOpen.value = false
}

function leaveMosaicMode() {
  if (activeAnnotationTool.value !== 'mosaic') return
  drawing.setShapeFillMode('color')
  drawing.setShapeFill(savedRectFill)
  drawing.setShapeBorderless(savedRectBorderless)
}

function deactivateAnnotationTool() {
  commitActiveTextBox(false)
  cancelEyedropper()
  customColorPickerOpen.value = false
  leaveMosaicMode()
  activeAnnotationTool.value = null
  drawing.clearSelection()
  hoverObjectCursor.value = null
}

/**
 * Activate a capture annotation tool (clicking the active button toggles back
 * to selection-adjustment mode; keyboard shortcuts keep the tool active).
 */
function selectAnnotationTool(tool: CaptureAnnotationTool, opts: { allowToggleOff?: boolean } = {}) {
  if (!ready.value || busy.value) return
  commitActiveTextBox(false)
  cancelEyedropper()
  customColorPickerOpen.value = false

  // Picking a tool while still in hover preview locks the current window selection.
  if (hoverResting.value && selection.value) {
    hoverResting.value = false
  }
  if (!hasSelection.value) return

  if (activeAnnotationTool.value === tool) {
    if (opts.allowToggleOff) {
      deactivateAnnotationTool()
    } else if (tool === 'stamp') {
      toggleCaptureStampKind()
    }
    return
  }

  const wasMosaic = activeAnnotationTool.value === 'mosaic'
  if (wasMosaic) {
    leaveMosaicMode()
  }

  const def = CAPTURE_TOOL_DEFS.find((d) => d.id === tool)
  if (!def) return

  if (tool === 'mosaic') {
    savedRectFill = drawing.shapeFill.value
    savedRectBorderless = drawing.shapeBorderless.value
    drawing.currentTool.value = 'rect'
    // setShapeFillMode('mosaic') already raises opacity to 1; calling setShapeFill(1)
    // afterwards would reset fillMode back to 'color' and draw a flat block instead.
    drawing.setShapeFillMode('mosaic')
    drawing.setShapeBorderless(true)
  } else {
    drawing.currentTool.value = def.drawingTool
    if (tool === 'rect' || tool === 'ellipse') {
      drawing.setShapeFillMode('color')
    }
  }

  if (tool !== 'select') {
    drawing.clearSelection()
  }
  activeAnnotationTool.value = tool
  hoverObjectCursor.value = null
  syncAnnotationCanvasSize()
  void nextTick(measureToolbarWidth)
}

function selectCaptureColor(color: string, recordRecent = false) {
  userPickedColor = true
  drawing.currentColor.value = color
  updateCaptureToolMemory({ color })
  if (recordRecent) {
    captureRecentColors.value = recordCaptureRecentColor(color)
  }
  if (hasSelectedObjects.value) {
    drawing.setSelectedColor(color)
  }
  if (textBoxPos.value) {
    textBoxColor.value = color
  }
}

function undoCaptureAnnotation() {
  if (textBoxPos.value) commitActiveTextBox(false)
  drawing.undo()
}

function redoCaptureAnnotation() {
  if (textBoxPos.value) commitActiveTextBox(false)
  drawing.redo()
}

function clearCaptureAnnotations() {
  if (textBoxPos.value) commitActiveTextBox(true)
  drawing.clearAll()
  resetCaptureStampCounters()
}

function selectCaptureWidth(width: number) {
  drawing.setLineWidth(width)
  updateCaptureToolMemory({ lineWidths: drawing.lineWidths.value })
  if (hasSelectedObjects.value) {
    drawing.setSelectedLineWidth(width)
  }
  if (textBoxPos.value) {
    textBoxFontSize.value = textSizeForLineWidth(width)
  }
}

function stepCaptureWidth(direction: 1 | -1) {
  const current = drawing.lineWidth.value
  let idx = WIDTH_PRESETS.indexOf(current)
  if (idx === -1) {
    idx = WIDTH_PRESETS.reduce(
      (best, preset, i) => (Math.abs(preset - current) < Math.abs(WIDTH_PRESETS[best] - current) ? i : best),
      0,
    )
  }
  const nextIdx = Math.max(0, Math.min(WIDTH_PRESETS.length - 1, idx + direction))
  const nextWidth = WIDTH_PRESETS[nextIdx]
  selectCaptureWidth(nextWidth)
  showCaptureToast(isTextOrStampTool.value ? `${Math.round(textSizeForLineWidth(nextWidth))}px` : `${nextWidth}px`)
}

function openTextBoxAt(p: Point, existing?: { action: DrawAction; index: number }) {
  if (existing) {
    editingTextBackup = existing.action
    drawing.removeAction(existing.index)
    textBoxPos.value = { x: existing.action.points[0].x, y: existing.action.points[0].y }
    textBoxInitialText.value = existing.action.text ?? ''
    textBoxColor.value = existing.action.color
    textBoxFontSize.value = existing.action.fontSize ?? textSizeForLineWidth(drawing.lineWidths.value.text)
    textBoxRotation.value = existing.action.rotation ?? 0
    textBoxStretchX.value = existing.action.stretchX ?? 1
    textBoxWidthPx.value = existing.action.textWidth ?? 0
  } else {
    editingTextBackup = null
    textBoxPos.value = { x: p.x, y: p.y }
    textBoxInitialText.value = ''
    textBoxColor.value = drawing.currentColor.value
    textBoxFontSize.value = textSizeForLineWidth(drawing.lineWidths.value.text)
    textBoxRotation.value = 0
    textBoxStretchX.value = 1
    textBoxWidthPx.value = 0
  }
}

function commitActiveTextBox(cancel = false) {
  if (!textBoxPos.value) return
  const pos = textBoxPos.value
  const backup = editingTextBackup
  const rawText = cancel ? '' : (textBoxRef.value?.getText() ?? '')
  const fontSize = textBoxRef.value?.getFontSize() ?? textBoxFontSize.value
  const color = textBoxColor.value
  const rotation = textBoxRotation.value
  const stretchX = textBoxStretchX.value
  const outline = backup?.textOutline ?? textOutline.value

  textBoxPos.value = null
  editingTextBackup = null

  if (cancel) {
    if (backup && backup.text) {
      drawing.addTextAction(
        backup.text,
        backup.points[0].x,
        backup.points[0].y,
        backup.textWidth ?? 0,
        backup.fontSize ?? fontSize,
        backup.color,
        backup.textOutline,
        backup.rotation,
        backup.stretchX,
      )
    }
    return
  }

  const trimmed = rawText.trimEnd()
  if (trimmed.length > 0) {
    drawing.addTextAction(trimmed, pos.x, pos.y, 0, fontSize, color, outline, rotation, stretchX)
  }
}

function onTextBoxCommit(text: string, x: number, y: number, width: number, fontSize: number) {
  if (!textBoxPos.value) return
  const backup = editingTextBackup
  const color = textBoxColor.value
  const rotation = textBoxRotation.value
  const stretchX = textBoxStretchX.value
  const outline = backup?.textOutline ?? textOutline.value
  textBoxPos.value = null
  editingTextBackup = null
  const trimmed = text.trimEnd()
  if (trimmed.length > 0) {
    drawing.addTextAction(trimmed, x, y, width, fontSize, color, outline, rotation, stretchX)
  }
}

function onTextBoxCancel() {
  commitActiveTextBox(true)
}

function onTextBoxContextMenu() {
  commitActiveTextBox(false)
}

function updateSelectHoverCursor(p: Point) {
  if (activeAnnotationTool.value !== 'select') {
    hoverObjectCursor.value = null
    return
  }
  const groupHandle = drawing.findGroupReshapeHandleAt(p)
  if (groupHandle) {
    hoverObjectCursor.value = groupHandle.id === 'rotate' ? 'grab' : 'nwse-resize'
    return
  }
  const handle = drawing.findReshapeHandleAt(p)
  if (handle) {
    hoverObjectCursor.value = handle.id === 'rotate' ? 'grab' : 'nwse-resize'
    return
  }
  if (drawing.isPointInsideSelectionGroup(p) || drawing.findActionAt(p, 0, true)) {
    hoverObjectCursor.value = 'move'
    return
  }
  hoverObjectCursor.value = null
}

function handleAnnotationPointerDown(event: PointerEvent, p: Point): boolean {
  const tool = activeAnnotationTool.value
  if (!tool) return false

  // If a text box is open, clicking outside commits it without immediately opening another.
  if (textBoxPos.value) {
    commitActiveTextBox(false)
    event.preventDefault()
    return true
  }

  const rect = selection.value
  if (!rect) return false

  // Keep selected-object reshape handles responsive even near the selection border.
  if (tool === 'select') {
    const groupHandle = drawing.findGroupReshapeHandleAt(p)
    if (groupHandle) {
      drawing.beginGroupReshape(groupHandle.id, p)
      annotOp.value = { type: 'reshapeObj' }
      ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
      event.preventDefault()
      return true
    }
    const handle = drawing.findReshapeHandleAt(p)
    const target = drawing.selectedActions.value[0]
    if (handle && target) {
      drawing.beginReshape(target, handle.id, p)
      annotOp.value = { type: 'reshapeObj' }
      ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
      event.preventDefault()
      return true
    }
  }

  // Border handles always let the user tweak the capture crop without leaving annotation mode.
  const selHandle = hitTestHandle(rect, p.x, p.y)
  if (selHandle) {
    drag.value = { type: 'resize', start: p, origin: { ...rect }, handle: selHandle, moved: false }
    ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    event.preventDefault()
    return true
  }

  // Outside the capture selection: do nothing so stray clicks never discard annotations.
  if (!pointInRect(rect, p.x, p.y)) {
    event.preventDefault()
    return true
  }

  syncAnnotationCanvasSize()

  if (tool === 'select') {
    const hit = drawing.findActionAt(p, 0, true)
    if (hit) {
      if (event.shiftKey) {
        drawing.toggleInSelection(hit.action)
      } else if (!drawing.isActionSelected(hit.action)) {
        drawing.setSelection([hit.action])
      }
      const list = drawing.selectedActions.value
      if (list.length > 0 && !event.shiftKey) {
        drawing.beginDragMany(list)
        annotOp.value = { type: 'moveObj', start: p, moved: false }
        ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
      }
    } else if (drawing.selectedActions.value.length > 1 && drawing.isPointInsideSelectionGroup(p)) {
      drawing.beginDragMany(drawing.selectedActions.value)
      annotOp.value = { type: 'moveObj', start: p, moved: false }
      ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    } else {
      if (!event.shiftKey) drawing.clearSelection()
      drawing.setMarqueeRect({ x1: p.x, y1: p.y, x2: p.x, y2: p.y })
      annotOp.value = { type: 'marquee', start: p }
      ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
    }
    event.preventDefault()
    return true
  }

  if (tool === 'text') {
    const hit = drawing.findActionAt(p, 0, true)
    if (hit?.action.tool === 'text') {
      openTextBoxAt(p, hit)
    } else {
      openTextBoxAt(p)
    }
    event.preventDefault()
    return true
  }

  if (tool === 'stamp') {
    const label = takeCaptureStampLabel()
    drawing.addStampAction(label, p.x, p.y, stampFontSizeFromWidth(drawing.lineWidth.value), drawing.currentColor.value)
    event.preventDefault()
    return true
  }

  // Freehand & shape tools (rect, ellipse, arrow, pen, highlighter, mosaic).
  drawing.startDraw({
    x: p.x,
    y: p.y,
    pressure: event.pressure,
    timeStamp: event.timeStamp,
    pointerType: event.pointerType,
  })
  annotOp.value = { type: 'draw' }
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
  event.preventDefault()
  return true
}

function handleAnnotationPointerMove(event: PointerEvent, p: Point): boolean {
  const op = annotOp.value
  if (!op) {
    if (activeAnnotationTool.value) {
      hoverHandle.value = selection.value ? hitTestHandle(selection.value, p.x, p.y) : null
      updateSelectHoverCursor(p)
      return true
    }
    return false
  }

  if (op.type === 'draw') {
    drawing.draw(
      {
        x: p.x,
        y: p.y,
        pressure: event.pressure,
        timeStamp: event.timeStamp,
        pointerType: event.pointerType,
      },
      event.shiftKey || event.altKey,
    )
    return true
  }
  if (op.type === 'moveObj') {
    if (!op.moved && exceedsDragSlop(op.start, p)) {
      annotOp.value = { ...op, moved: true }
    }
    drawing.updateDragOffset(p.x - op.start.x, p.y - op.start.y)
    return true
  }
  if (op.type === 'reshapeObj') {
    drawing.updateReshape(p, event.shiftKey, event.altKey)
    return true
  }
  if (op.type === 'marquee') {
    drawing.setMarqueeRect({ x1: op.start.x, y1: op.start.y, x2: p.x, y2: p.y })
    return true
  }
  return false
}

function finishAnnotationPointerOp(event?: PointerEvent, cancelled = false): boolean {
  const op = annotOp.value
  if (!op) return false
  if (event) {
    try {
      ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
    } catch {
      /* pointer already released */
    }
  }
  annotOp.value = null

  if (op.type === 'draw') {
    if (cancelled) drawing.cancelDraw()
    else drawing.endDraw()
    return true
  }
  if (op.type === 'moveObj') {
    if (cancelled) drawing.cancelDrag()
    else drawing.endDrag()
    return true
  }
  if (op.type === 'reshapeObj') {
    if (cancelled) drawing.cancelReshape()
    else drawing.endReshape()
    return true
  }
  if (op.type === 'marquee') {
    const rect = drawing.marqueeRect.value
    drawing.setMarqueeRect(null)
    if (!cancelled && rect) {
      const hits = drawing.findActionsInRect(rect)
      drawing.setSelection(hits)
    }
    return true
  }
  return false
}

function onPointerDown(event: PointerEvent) {
  if (!ready.value || busy.value || event.button !== 0) return
  const p = pointOf(event)
  lastPointer.value = p
  error.value = ''

  if (customColorPickerOpen.value) {
    customColorPickerOpen.value = false
    event.preventDefault()
    return
  }

  if (eyedropperActive.value) {
    event.preventDefault()
    void (async () => {
      const hex = (await sampleLoupeAt(p, true)) ?? loupeColor.value
      cancelEyedropper()
      if (hex) {
        selectCaptureColor(hex, true)
      }
    })()
    return
  }

  if (activeAnnotationTool.value) {
    clickStreak = 0
    handleAnnotationPointerDown(event, p)
    return
  }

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

  if (eyedropperActive.value) {
    loupePos.value = p
    void sampleLoupeAt(p)
    return
  }

  if (!drag.value && handleAnnotationPointerMove(event, p)) {
    return
  }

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
      toolbarManualPos.value = null
    }
    selection.value = next
    hoverHandle.value = null
    loupePos.value = p
    void sampleLoupeAt(p)
    return
  }
  // A click on the selection must not nudge it, or a double-click to pin would
  // read as a move and the pinned region would shift by the jitter.
  if (!action.moved) {
    if (!exceedsDragSlop(action.start, p)) return
    drag.value = { ...action, moved: true }
    toolbarManualPos.value = null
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
    loupePos.value = p
    void sampleLoupeAt(p)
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
  if (!eyedropperActive.value) {
    loupePos.value = null
    loupeColor.value = null
  }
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
  if (finishAnnotationPointerOp(event, false)) return
  finishDrag(event)
}

function onPointerCancel(event: PointerEvent) {
  if (finishAnnotationPointerOp(event, true)) return
  finishDrag(event)
  clickStreak = 0
}

/** A toolbar press never reaches finishDrag; it must still break a selection click run. */
function onToolbarPointerDown() {
  clickStreak = 0
}

/** Double-clicking inside the selection pins it (selection mode) or edits text (select tool). */
function onDoubleClick(event: MouseEvent) {
  if (!ready.value || busy.value || hoverResting.value || event.button !== 0) return
  if (activeAnnotationTool.value) {
    if (activeAnnotationTool.value === 'select' && !textBoxPos.value) {
      const p = { x: event.clientX, y: event.clientY }
      const hit = drawing.findActionAt(p, 0, true)
      if (hit?.action.tool === 'text') {
        event.preventDefault()
        openTextBoxAt(p, hit)
      }
    }
    return
  }
  if (!isPinDoubleClick(selection.value, { x: event.clientX, y: event.clientY }, clickStreak)) return
  clickStreak = 0
  event.preventDefault()
  void runAction('pin')
}

function onWheel(event: WheelEvent) {
  if (!ready.value || busy.value || textBoxPos.value || customColorPickerOpen.value || eyedropperActive.value) return
  const tool = activeAnnotationTool.value
  if (!tool || tool === 'select') return
  event.preventDefault()
  if (tool === 'mosaic') {
    stepMosaicGrain(event.deltaY < 0 ? 1 : -1)
    return
  }
  stepCaptureWidth(event.deltaY < 0 ? 1 : -1)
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

/** Right-click exits active annotation tool (protecting strokes), or resets hover when unannotated. */
function onContextMenu() {
  if (!ready.value || busy.value) return
  if (customColorPickerOpen.value) {
    customColorPickerOpen.value = false
    return
  }
  if (eyedropperActive.value) {
    cancelEyedropper()
    return
  }
  if (textBoxPos.value) {
    commitActiveTextBox(false)
    return
  }
  if (activeAnnotationTool.value) {
    deactivateAnnotationTool()
    return
  }
  if (drawing.canClear.value) {
    return
  }
  resetHover()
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

let resumeOutput: (() => void) | null = null
let cancelling = false
/** Separate from `busy` so queuing Alt+D can show「处理中」without blocking the real invoke. */
let actionInFlight = false

function exportCaptureAnnotation() {
  if (!drawing.canClear.value) return undefined
  const ink = drawing.exportCaptureInkLayer()
  const canvas = historyCanvasRef.value
  if (!ink || !canvas) return undefined
  return {
    ...ink,
    canvasWidth: canvas.width,
    canvasHeight: canvas.height,
  }
}

// Cover the interval before Rust receives the request too (including a lost
// frame-ready notification). The native watchdog handles stalled copy workers.
let outputTimer: ReturnType<typeof setTimeout> | null = null
// A remounted editor may resume the same native capture generation.
let outputRevision = Date.now()

function clearOutputTimer() {
  if (outputTimer !== null) clearTimeout(outputTimer)
  outputTimer = null
}

function invalidateOutput() {
  outputRevision++
  clearOutputTimer()
  resumeOutput?.()
  resumeOutput = null
  actionInFlight = false
}

async function runAction(action: 'copy' | 'pin' | 'save') {
  if (cancelling || !ready.value || busy.value || actionInFlight || !hasSelection.value || !selection.value) return
  const revision = ++outputRevision
  const current = () => revision === outputRevision
  busy.value = true
  error.value = ''
  const detail = { action, generation: captureUiGeneration, waitingForFrame: !freezeReadyForOutput() }
  logDiagnostic('capture', 'capture output requested', detail)
  let submitted = false
  let settled = false
  const recover = async () => {
    if (!current() || settled) return
    if (submitted) {
      // Only the native side knows whether a picker or file commit is in progress.
      outputTimer = setTimeout(recover, 2000)
      const safe = await invoke<boolean>('capture_recover_output', {
        generation: detail.generation,
        requestId: revision,
      }).catch(() => false)
      if (!safe || !current() || settled) return
    }
    invalidateOutput()
    busy.value = false
    error.value = t('capture.timedOut')
    logDiagnostic('capture', 'capture UI timed out', detail, 'error')
  }
  outputTimer = setTimeout(recover, 10000)
  try {
    if (textBoxPos.value) {
      commitActiveTextBox(false)
      await nextTick()
      if (!current()) return
    }
    if (!freezeReadyForOutput()) {
      // Resume this request with its original deadline, even for a late frame.
      await new Promise<void>((resolve) => {
        resumeOutput = resolve
      })
      if (!current()) return
    }
    actionInFlight = true
    updateViewport()
    await nextTick()
    await waitForPendingMosaicSamples()
    await nextTick()
    if (!current()) return
    const annotation = exportCaptureAnnotation()
    const payload = {
      generation: captureUiGeneration,
      selection: selection.value,
      viewportWidth: viewportWidth.value,
      viewportHeight: viewportHeight.value,
      ...(annotation ? { annotation } : {}),
    }
    if (action === 'copy') {
      submitted = true
      await invoke('capture_copy', { ...payload, requestId: revision })
      if (current()) busy.value = false
    } else if (action === 'save') {
      submitted = true
      await invoke<boolean>('capture_save', {
        ...payload,
        requestId: revision,
        fileName: captureFileName(),
      })
      if (current()) busy.value = false
    } else {
      clearOutputTimer()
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
    if (!current()) return
    logDiagnostic('capture', 'capture output failed', detail, 'error')
    console.error('Screenshot action failed:', err)
    if (pinReleaseTimer) {
      clearTimeout(pinReleaseTimer)
      pinReleaseTimer = null
    }
    error.value = t('capture.failed')
    busy.value = false
  } finally {
    if (current()) {
      actionInFlight = false
      settled = true
      clearOutputTimer()
    }
  }
}

function flushPendingOutput() {
  if (!freezeReadyForOutput()) return
  resumeOutput?.()
  resumeOutput = null
}

async function cancelCapture() {
  const generation = captureUiGeneration >= 0 ? captureUiGeneration : props.generation
  if (generation === undefined) return
  cancelling = true
  // Pin/copy can block the overlay IPC while "processing"; always allow Esc to
  // dismiss, even if the in-flight command has not returned yet.
  invalidateOutput()
  if (pinReleaseTimer) {
    clearTimeout(pinReleaseTimer)
    pinReleaseTimer = null
  }
  const revision = outputRevision
  busy.value = true
  try {
    await invoke('capture_cancel', { generation })
  } catch {
    if (revision !== outputRevision) return
    cancelling = false
    busy.value = false
    error.value = t('capture.cancelFailed')
  }
}

function onKeyDown(event: KeyboardEvent) {
  // Let IME handle composition keys (e.g. Escape dismissing a candidate popup) inside TextBox.
  if (textBoxPos.value && (event.isComposing || event.keyCode === 229)) return
  // Always handle Escape even before `ready` settles so capture can always be dismissed.
  if (event.key === 'Escape' && (!ready.value || busy.value)) {
    event.preventDefault()
    event.stopImmediatePropagation()
    void cancelCapture()
    return
  }
  if (!ready.value) return

  const action = resolveCaptureKeyAction({
    key: event.key,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    isMac,
    hasSelection: hasSelection.value,
    isTextEditing: !!textBoxPos.value,
    isColorPickerOpen: customColorPickerOpen.value,
    eyedropperActive: eyedropperActive.value,
    activeTool: activeAnnotationTool.value,
    hasSelectedObjects: hasSelectedObjects.value,
  })
  if (action.type === 'none') return

  event.preventDefault()
  event.stopImmediatePropagation()

  switch (action.type) {
    case 'cancelText':
      commitActiveTextBox(true)
      break
    case 'cancelColorPicker':
      customColorPickerOpen.value = false
      break
    case 'cancelEyedropper':
      cancelEyedropper()
      break
    case 'copyEyedropperColor':
      void copyEyedropperColor()
      break
    case 'clearSelectedObjects':
      drawing.clearSelection()
      break
    case 'cancelCapture':
      void cancelCapture()
      break
    case 'copy':
      void runAction('copy')
      break
    case 'save':
      void runAction('save')
      break
    case 'undo':
      drawing.undo()
      break
    case 'redo':
      drawing.redo()
      break
    case 'deleteSelected':
      drawing.removeSelected()
      break
    case 'duplicateSelected':
      if (drawing.copySelection() > 0 && drawing.pasteClipboard() > 0) {
        showCaptureToast(t('capture.duplicated'))
      }
      break
    case 'nudgeSelected':
      drawing.nudgeSelected(action.dx, action.dy)
      break
    case 'selectTool':
      selectAnnotationTool(action.tool)
      break
    case 'resetStamp':
      if (activeAnnotationTool.value !== 'stamp') {
        selectAnnotationTool('stamp')
      }
      resetActiveCaptureStampCounter()
      break
    case 'toggleEyedropper':
      toggleEyedropper()
      break
    case 'stepColor': {
      const next = stepPaletteColor(paletteColors.value, drawing.currentColor.value, action.direction)
      selectCaptureColor(next)
      break
    }
    case 'cycleFill':
      if (!drawing.cycleSelectedFill(action.direction)) {
        drawing.setShapeFill(nextShapeFill(drawing.shapeFill.value, action.direction))
      }
      updateCaptureToolMemory({ shapeFill: drawing.shapeFill.value, shapeBorderless: drawing.shapeBorderless.value })
      announceCurrentFill()
      break
    case 'toggleBorderless':
      toggleCaptureBorderless()
      break
    case 'cycleDash':
      cycleCaptureDash(action.direction)
      break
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
  if (localCaptureFrame.value) {
    // Static zoom already painted the magnified frame onto `localFrameCanvas`;
    // never cover it with a backend preview <img>, and unblock any queued output.
    markBufferReady()
    return
  }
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
watch([hasSelection, showSubBar], () => {
  void nextTick(measureToolbarWidth)
})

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

function resetCaptureAnnotationState() {
  const hadContent = drawing.canClear.value || drawing.canUndo.value || hasSelectedObjects.value
  const memory = getCaptureToolMemory()
  activeAnnotationTool.value = null
  annotOp.value = null
  hoverObjectCursor.value = null
  textBoxPos.value = null
  editingTextBackup = null
  customColorPickerOpen.value = false
  colorPickerPos.value = null
  toolbarManualPos.value = null
  stopToolbarDrag()
  hideToolbarTooltip()
  if (captureToastTimer) {
    clearTimeout(captureToastTimer)
    captureToastTimer = null
  }
  captureToast.value = ''
  cancelEyedropper()
  userPickedColor = memory.color !== null
  savedRectFill = memory.shapeFill
  savedRectBorderless = memory.shapeBorderless
  captureStampKind.value = memory.stampKind
  captureRecentColors.value = [...memory.recentColors]
  textOutline.value = {
    ...createDefaultTextOutline(),
    enabled: memory.textOutlineEnabled,
    colorMode: memory.textOutlineColorMode,
    color: memory.textOutlineColor,
  }
  resetCaptureStampCounters()
  if (hadContent) {
    drawing.hardReset()
  }
  drawing.setLineWidths(memory.lineWidths ?? createDefaultLineWidths())
  if (memory.color) {
    drawing.currentColor.value = memory.color
  }
  drawing.setShapeFillMode('color')
  drawing.setShapeFill(memory.shapeFill)
  drawing.setShapeBorderless(memory.shapeBorderless)
  drawing.setShapeDashStyle(memory.shapeDashStyle)
  drawing.setMosaicGrain(memory.mosaicGrain)
}

async function startCaptureUi(generation: number) {
  if (disposed || !Number.isFinite(generation)) return
  // The DOM event, the Tauri listener, and the show watchdog all deliver the
  // same generation. Rebuilding the selection flashes the rect already on screen.
  if (generation === captureUiGeneration) return
  captureUiGeneration = generation
  cancelling = false
  const epoch = ++captureUiEpoch
  const staleKey = viewportKey()
  ready.value = false
  invalidateOutput()
  resetCaptureAnnotationState()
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
  void nextTick(measureToolbarWidth)
}

function requestPinFromShortcut() {
  if (!ready.value) return
  void runAction('pin')
}

/** Sync live user preferences (pin shortcut, color palette order, drawing feel).
 *  Stroke widths stay independent from Ctrl+Shift+D's persisted `general.lineWidths`
 *  so annotation sizes in the two modes do not affect each other. */
async function syncCaptureConfig() {
  try {
    const config = await invoke<Partial<AppConfig>>('get_config')
    const pinKey = config?.shortcuts?.pinFromClipboard?.trim()
    if (pinKey) pinShortcut.value = pinKey

    const general = config?.general
    const colors = resolveColorPalette(general)
    paletteColors.value = colors
    if (!userPickedColor) {
      drawing.currentColor.value = colors[0] ?? COLOR_PALETTE[0]
    }
    if (typeof general?.angleSnapStep === 'number') {
      drawing.setAngleSnapStep(general.angleSnapStep)
    }
    if (typeof general?.reverseArrowDirection === 'boolean') {
      drawing.setReverseArrowDirection(general.reverseArrowDirection)
    }
    if (general) {
      drawing.setInkTaper(resolveInkTaper(general))
    }
  } catch {
    /* keep defaults */
  }
}

async function init() {
  updateViewport()
  window.addEventListener('resize', updateViewport)
  window.addEventListener('keydown', onKeyDown, true)
  void syncCaptureConfig()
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
  const stopBufferReady = await listen<number>('capture-buffer-ready', ({ payload }) => {
    if (payload === captureUiGeneration) markBufferReady()
  })
  if (!keepListener(stopBufferReady)) return
  const onDomBufferReady = (event: Event) => {
    if ((event as CustomEvent<{ generation: number }>).detail?.generation === captureUiGeneration) markBufferReady()
  }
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
  invalidateOutput()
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
  stopToolbarDrag()
  hideToolbarTooltip()
  if (captureToastTimer) {
    clearTimeout(captureToastTimer)
    captureToastTimer = null
  }
  drawing.destroy()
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
    @wheel="onWheel"
    @contextmenu.prevent="onContextMenu"
  >
    <canvas v-if="localCaptureFrame" ref="localFrameCanvas" class="capture-frame" />
    <img
      v-else-if="previewUrl"
      ref="previewImgRef"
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

    <!-- Persistent annotation canvases clipped to the selection rectangle -->
    <div v-show="!!selection" class="capture-annotation-layer" :style="annotationClipStyle">
      <canvas ref="historyCanvasRef" class="capture-canvas" />
    </div>
    <div
      v-show="!!selection"
      class="capture-annotation-layer"
      :style="activeAnnotationTool === 'select' ? undefined : annotationClipStyle"
    >
      <canvas ref="previewCanvasRef" class="capture-canvas" />
    </div>
    <!-- Endpoint snap marker: highlights the existing endpoint a line / arrow connected to -->
    <div
      v-show="snapAnchor"
      class="overlay-snap-anchor fixed top-0 left-0 pointer-events-none"
      :style="
        snapAnchor ? { transform: `translate(${snapAnchor.x}px, ${snapAnchor.y}px) translate(-50%, -50%)` } : undefined
      "
    />

    <div
      v-if="textBoxPos"
      class="capture-textbox-host"
      @pointerdown.stop
      @pointermove.stop
      @pointerup.stop
      @dblclick.stop
      @wheel.stop
    >
      <TextBox
        ref="textBoxRef"
        :x="textBoxPos.x"
        :y="textBoxPos.y"
        :color="textBoxColor"
        :font-size="textBoxFontSize"
        :initial-text="textBoxInitialText"
        :text-outline="textOutline"
        :rotation="textBoxRotation"
        :stretch-x="textBoxStretchX"
        :box-width-px="textBoxWidthPx"
        @commit="onTextBoxCommit"
        @cancel="onTextBoxCancel"
        @context-menu="onTextBoxContextMenu"
      />
    </div>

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
        v-if="hasSelection && !drag && !annotOp && !busy"
        class="capture-toolbar-wrap"
        :style="toolbarWrapStyle"
        @pointerdown.stop="onToolbarPointerDown"
        @pointermove.stop
        @pointerup.stop
        @pointerover="onToolbarPointerOver"
        @pointerleave="onToolbarPointerLeave"
        @dblclick.stop
        @wheel.stop
      >
        <div
          ref="toolbarStackRef"
          class="capture-toolbar-stack"
          :class="{ 'capture-toolbar-stack--above': effectiveSubBarAbove }"
          :style="toolbarStackStyle"
        >
          <div ref="toolbarRef" class="capture-toolbar">
            <!-- Drag handle: move toolbar away from obscured regions; double-click to re-anchor -->
            <button
              type="button"
              class="capture-drag-handle"
              data-capture-toolbar-drag
              :data-tooltip="t('capture.dragToolbar')"
              :aria-label="t('capture.dragToolbar')"
              @pointerdown.stop="onToolbarDragStart"
              @dblclick.stop="resetToolbarManualPos"
            >
              <GripVertical :size="13" />
            </button>

            <!-- Group 1: Draw tools (shapes -> ink -> text/callout -> privacy) -->
            <button
              v-for="tool in captureDrawTools"
              :key="tool.id"
              type="button"
              class="capture-icon-btn"
              :class="{ 'capture-icon-btn--active': activeAnnotationTool === tool.id }"
              :data-capture-tool="tool.id"
              :data-tooltip="tool.label"
              :data-tooltip-key="tool.key"
              :aria-label="t('toolbar.shortcutTooltip', { label: tool.label, shortcut: tool.key })"
              :aria-pressed="activeAnnotationTool === tool.id"
              @click.stop="selectAnnotationTool(tool.id, { allowToggleOff: true })"
            >
              <component :is="tool.icon" :size="16" />
              <span class="capture-icon-key">{{ tool.key }}</span>
            </button>

            <span class="capture-divider" />

            <!-- Group 2: Edit & history (select/move, undo, redo, clear) -->
            <button
              type="button"
              class="capture-icon-btn"
              :class="{ 'capture-icon-btn--active': activeAnnotationTool === captureSelectTool.id }"
              :data-capture-tool="captureSelectTool.id"
              :data-tooltip="captureSelectTool.label"
              :data-tooltip-key="captureSelectTool.key"
              :aria-label="
                t('toolbar.shortcutTooltip', { label: captureSelectTool.label, shortcut: captureSelectTool.key })
              "
              :aria-pressed="activeAnnotationTool === captureSelectTool.id"
              @click.stop="selectAnnotationTool(captureSelectTool.id, { allowToggleOff: true })"
            >
              <component :is="captureSelectTool.icon" :size="16" />
              <span class="capture-icon-key">{{ captureSelectTool.key }}</span>
            </button>
            <button
              type="button"
              class="capture-icon-btn"
              data-capture-action="undo"
              :disabled="!drawing.canUndo.value"
              :data-tooltip="t('toolbar.undo')"
              :data-tooltip-key="undoShortcutLabel"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('toolbar.undo'), shortcut: undoShortcutLabel })"
              @click.stop="undoCaptureAnnotation"
            >
              <Undo2 :size="16" />
            </button>
            <button
              type="button"
              class="capture-icon-btn"
              data-capture-action="redo"
              :disabled="!drawing.canRedo.value"
              :data-tooltip="t('toolbar.redo')"
              :data-tooltip-key="redoShortcutLabel"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('toolbar.redo'), shortcut: redoShortcutLabel })"
              @click.stop="redoCaptureAnnotation"
            >
              <Redo2 :size="16" />
            </button>
            <button
              type="button"
              class="capture-icon-btn"
              data-capture-action="clear"
              :disabled="!drawing.canClear.value"
              :data-tooltip="t('toolbar.clear')"
              :aria-label="t('toolbar.clear')"
              @click.stop="clearCaptureAnnotations"
            >
              <Trash2 :size="16" />
            </button>

            <span class="capture-divider" />

            <!-- Group 3: Secondary outputs (save, pin) -->
            <button
              type="button"
              class="capture-icon-btn"
              data-capture-action="save"
              :data-tooltip="t('capture.save')"
              :data-tooltip-key="saveShortcutLabel"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('capture.save'), shortcut: saveShortcutLabel })"
              @click.stop="runAction('save')"
            >
              <Download :size="16" />
            </button>
            <button
              type="button"
              class="capture-icon-btn"
              data-capture-action="pin"
              :data-tooltip="t('capture.pin')"
              :data-tooltip-key="pinShortcut"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('capture.pin'), shortcut: pinShortcut })"
              @click.stop="runAction('pin')"
            >
              <Pin :size="16" />
            </button>

            <span class="capture-divider" />

            <!-- Group 4: Exit actions (cancel, primary confirm copy at far right) -->
            <button
              type="button"
              class="capture-icon-btn capture-icon-btn--cancel"
              data-capture-action="cancel"
              :data-tooltip="t('capture.cancel')"
              data-tooltip-key="Esc"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('capture.cancel'), shortcut: 'Esc' })"
              @click.stop="cancelCapture"
            >
              <X :size="16" />
            </button>
            <button
              type="button"
              class="capture-icon-btn capture-icon-btn--confirm"
              data-capture-action="copy"
              :data-tooltip="t('capture.copy')"
              data-tooltip-key="Enter"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('capture.copy'), shortcut: 'Enter' })"
              @click.stop="runAction('copy')"
            >
              <Copy :size="16" />
            </button>
          </div>

          <!-- Floating secondary property bar: mosaic grain OR stroke width + contextual style + color/eyedropper -->
          <div v-if="showSubBar" ref="subbarRef" class="capture-subbar" data-capture-subbar>
            <template v-if="isMosaicTool">
              <div class="capture-subbar-group">
                <button
                  v-for="grain in MOSAIC_GRAIN_PRESETS"
                  :key="grain"
                  type="button"
                  class="capture-width-btn"
                  :class="{ 'capture-width-btn--active': drawing.mosaicGrain.value === grain }"
                  :data-capture-mosaic-grain="grain"
                  :data-tooltip="
                    t(
                      grain === 'fine'
                        ? 'capture.mosaicFine'
                        : grain === 'coarse'
                          ? 'capture.mosaicCoarse'
                          : 'capture.mosaicMedium',
                    )
                  "
                  :aria-label="
                    t(
                      grain === 'fine'
                        ? 'capture.mosaicFine'
                        : grain === 'coarse'
                          ? 'capture.mosaicCoarse'
                          : 'capture.mosaicMedium',
                    )
                  "
                  :aria-pressed="drawing.mosaicGrain.value === grain"
                  @click.stop="selectMosaicGrain(grain, true)"
                >
                  <svg v-if="grain === 'fine'" width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
                    <rect x="1" y="1" width="3" height="3" rx="0.5" opacity="0.95" />
                    <rect x="5.5" y="1" width="3" height="3" rx="0.5" opacity="0.45" />
                    <rect x="10" y="1" width="3" height="3" rx="0.5" opacity="0.95" />
                    <rect x="1" y="5.5" width="3" height="3" rx="0.5" opacity="0.45" />
                    <rect x="5.5" y="5.5" width="3" height="3" rx="0.5" opacity="0.95" />
                    <rect x="10" y="5.5" width="3" height="3" rx="0.5" opacity="0.45" />
                    <rect x="1" y="10" width="3" height="3" rx="0.5" opacity="0.95" />
                    <rect x="5.5" y="10" width="3" height="3" rx="0.5" opacity="0.45" />
                    <rect x="10" y="10" width="3" height="3" rx="0.5" opacity="0.95" />
                  </svg>
                  <svg v-else-if="grain === 'medium'" width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
                    <rect x="1.5" y="1.5" width="4.8" height="4.8" rx="0.7" opacity="0.95" />
                    <rect x="7.7" y="1.5" width="4.8" height="4.8" rx="0.7" opacity="0.45" />
                    <rect x="1.5" y="7.7" width="4.8" height="4.8" rx="0.7" opacity="0.45" />
                    <rect x="7.7" y="7.7" width="4.8" height="4.8" rx="0.7" opacity="0.95" />
                  </svg>
                  <svg v-else width="14" height="14" viewBox="0 0 14 14" fill="currentColor">
                    <rect x="1" y="1" width="5.8" height="5.8" rx="0.9" opacity="0.95" />
                    <rect x="7.2" y="1" width="5.8" height="5.8" rx="0.9" opacity="0.35" />
                    <rect x="1" y="7.2" width="5.8" height="5.8" rx="0.9" opacity="0.35" />
                    <rect x="7.2" y="7.2" width="5.8" height="5.8" rx="0.9" opacity="0.95" />
                  </svg>
                </button>
              </div>
            </template>

            <template v-else>
              <div class="capture-subbar-group">
                <button
                  v-for="(preset, index) in CAPTURE_WIDTH_PRESETS"
                  :key="preset.labelKey"
                  type="button"
                  class="capture-width-btn"
                  :class="{ 'capture-width-btn--active': activeWidthIndex === index }"
                  :data-capture-width="preset.value"
                  :data-tooltip="t(`${isTextOrStampTool ? 'textSizes' : 'widths'}.${preset.labelKey}`)"
                  :aria-label="t(`${isTextOrStampTool ? 'textSizes' : 'widths'}.${preset.labelKey}`)"
                  :aria-pressed="activeWidthIndex === index"
                  @click.stop="selectCaptureWidth(preset.value)"
                >
                  <span
                    class="capture-width-dot"
                    :style="{ width: `${preset.dotSize}px`, height: `${preset.dotSize}px` }"
                  />
                </button>
              </div>

              <!-- Contextual style controls: fill / borderless / dash / text outline / stamp kind -->
              <template
                v-if="
                  showShapeFillControls ||
                  showDashControl ||
                  activeAnnotationTool === 'text' ||
                  activeAnnotationTool === 'stamp'
                "
              >
                <span class="capture-divider" />
                <div class="capture-subbar-group">
                  <button
                    v-if="showShapeFillControls"
                    type="button"
                    class="capture-width-btn"
                    :class="{ 'capture-width-btn--active': activeShapeFill > 0 }"
                    data-capture-fill-toggle
                    :data-tooltip="
                      activeShapeFill >= 1
                        ? t('capture.fillSolid')
                        : activeShapeFill > 0
                          ? t('capture.fillTranslucent')
                          : t('capture.fillOutline')
                    "
                    data-tooltip-key="F"
                    :aria-label="fillControlTitle"
                    :aria-pressed="activeShapeFill > 0"
                    @click.stop="cycleCaptureFillFromButton"
                  >
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                      <rect
                        x="2"
                        y="2"
                        width="10"
                        height="10"
                        rx="2"
                        stroke="currentColor"
                        stroke-width="1.5"
                        :fill="activeShapeFill > 0 ? 'currentColor' : 'none'"
                        :fill-opacity="activeShapeFill >= 1 ? 1 : activeShapeFill > 0 ? 0.42 : 0"
                      />
                    </svg>
                  </button>

                  <button
                    v-if="showShapeFillControls && activeShapeFill > 0"
                    type="button"
                    class="capture-width-btn"
                    :class="{ 'capture-width-btn--active': activeShapeBorderless }"
                    data-capture-borderless
                    :data-tooltip="activeShapeBorderless ? t('capture.borderShow') : t('capture.borderHide')"
                    data-tooltip-key="B"
                    :aria-label="
                      t('toolbar.shortcutTooltip', {
                        label: activeShapeBorderless ? t('capture.borderShow') : t('capture.borderHide'),
                        shortcut: 'B',
                      })
                    "
                    :aria-pressed="activeShapeBorderless"
                    @click.stop="toggleCaptureBorderless"
                  >
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                      <rect
                        x="2"
                        y="2"
                        width="10"
                        height="10"
                        rx="2"
                        stroke="currentColor"
                        stroke-width="1.4"
                        :stroke-dasharray="activeShapeBorderless ? '2.2 2.2' : undefined"
                        :stroke-opacity="activeShapeBorderless ? 0.55 : 0.95"
                      />
                      <rect x="4.5" y="4.5" width="5" height="5" rx="1" fill="currentColor" />
                    </svg>
                  </button>

                  <button
                    v-if="showDashControl"
                    type="button"
                    class="capture-width-btn"
                    :class="{ 'capture-width-btn--active': activeDashStyle !== 'solid' }"
                    data-capture-dash-toggle
                    :data-tooltip="
                      activeDashStyle === 'dashed'
                        ? t('capture.dashDashed')
                        : activeDashStyle === 'dotted'
                          ? t('capture.dashDotted')
                          : t('capture.dashSolid')
                    "
                    data-tooltip-key="D"
                    :aria-label="dashControlTitle"
                    :aria-pressed="activeDashStyle !== 'solid'"
                    @click.stop="cycleCaptureDash(1)"
                  >
                    <svg width="15" height="14" viewBox="0 0 15 14" fill="none">
                      <line
                        x1="1.5"
                        y1="7"
                        x2="13.5"
                        y2="7"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        :stroke-dasharray="
                          activeDashStyle === 'dashed'
                            ? '3.2 2.8'
                            : activeDashStyle === 'dotted'
                              ? '0.1 3.4'
                              : undefined
                        "
                      />
                    </svg>
                  </button>

                  <button
                    v-if="activeAnnotationTool === 'text'"
                    type="button"
                    class="capture-width-btn capture-text-pill-btn"
                    :class="{ 'capture-width-btn--active': textOutline.enabled }"
                    data-capture-text-outline
                    :data-tooltip="t('capture.textOutline')"
                    :aria-label="t('capture.textOutline')"
                    :aria-pressed="textOutline.enabled"
                    @click.stop="toggleCaptureTextOutline"
                  >
                    <span class="capture-outline-glyph" :class="{ 'capture-outline-glyph--on': textOutline.enabled }">
                      A
                    </span>
                  </button>

                  <button
                    v-if="activeAnnotationTool === 'text' && textOutline.enabled"
                    type="button"
                    class="capture-width-btn"
                    :class="{
                      'capture-width-btn--active': customColorPickerOpen && colorPickerTarget === 'textOutline',
                    }"
                    data-capture-text-outline-color
                    :data-tooltip="t('capture.textOutlineColor')"
                    :aria-label="t('capture.textOutlineColor')"
                    :aria-pressed="customColorPickerOpen && colorPickerTarget === 'textOutline'"
                    @click.stop="toggleTextOutlineColorPicker"
                    @contextmenu.prevent.stop="resetTextOutlineToAuto"
                  >
                    <span class="capture-outline-color-ring" :style="{ borderColor: resolvedTextOutlineColor }" />
                  </button>

                  <button
                    v-if="activeAnnotationTool === 'stamp'"
                    type="button"
                    class="capture-width-btn capture-text-pill-btn"
                    data-capture-stamp-kind
                    :data-tooltip="captureStampKind === 'number' ? t('capture.stampLetter') : t('capture.stampNumber')"
                    :aria-label="captureStampKind === 'number' ? t('capture.stampLetter') : t('capture.stampNumber')"
                    @click.stop="toggleCaptureStampKind"
                  >
                    <span class="capture-stamp-kind-label">{{ nextCaptureStampLabel }}</span>
                  </button>

                  <button
                    v-if="activeAnnotationTool === 'stamp'"
                    type="button"
                    class="capture-width-btn"
                    data-capture-stamp-reset
                    :disabled="!canResetCaptureStamp"
                    :data-tooltip="t('capture.stampReset')"
                    data-tooltip-key="Shift+N"
                    :aria-label="t('toolbar.shortcutTooltip', { label: t('capture.stampReset'), shortcut: 'Shift+N' })"
                    @click.stop="resetActiveCaptureStampCounter"
                  >
                    <RotateCcw :size="13" />
                  </button>
                </div>
              </template>

              <span class="capture-divider" />

              <div class="capture-subbar-group capture-color-group">
                <button
                  v-for="color in paletteColors"
                  :key="color"
                  type="button"
                  class="capture-color-btn"
                  :class="{
                    'capture-color-btn--active': drawing.currentColor.value.toUpperCase() === color.toUpperCase(),
                  }"
                  :data-capture-color="color"
                  :data-tooltip="t(`colors.${color}`)"
                  :aria-label="t(`colors.${color}`)"
                  :aria-pressed="drawing.currentColor.value.toUpperCase() === color.toUpperCase()"
                  @click.stop="selectCaptureColor(color)"
                >
                  <span class="capture-color-dot" :style="{ backgroundColor: color }" />
                </button>

                <button
                  type="button"
                  class="capture-width-btn"
                  :class="{ 'capture-width-btn--active': eyedropperActive }"
                  data-capture-eyedropper
                  :data-tooltip="t('capture.eyedropper')"
                  data-tooltip-key="I"
                  :aria-label="t('toolbar.shortcutTooltip', { label: t('capture.eyedropper'), shortcut: 'I' })"
                  :aria-pressed="eyedropperActive"
                  @click.stop="toggleEyedropper"
                >
                  <Pipette :size="14" />
                </button>

                <button
                  type="button"
                  class="capture-color-btn capture-custom-color-btn"
                  :class="{ 'capture-color-btn--active': isCustomColorActive || customColorPickerOpen }"
                  data-capture-custom-color
                  :data-tooltip="t('panel.customColor')"
                  :aria-label="t('panel.customColor')"
                  :aria-pressed="customColorPickerOpen"
                  @click.stop="toggleCustomColorPicker"
                >
                  <span
                    v-if="isCustomColorActive"
                    class="capture-color-dot"
                    :style="{ backgroundColor: drawing.currentColor.value }"
                  />
                  <span v-else class="capture-custom-color-plus">
                    <Plus :size="12" />
                  </span>
                </button>
              </div>
            </template>
          </div>

          <!-- Viewport-clamped custom color picker popover (stroke/fill color OR text outline color) -->
          <div
            v-if="customColorPickerOpen && showSubBar && !isMosaicTool"
            class="capture-color-picker-wrap"
            data-capture-color-picker
            :style="colorPickerStyle"
            @pointerdown.stop
            @pointermove.stop
            @pointerup.stop
            @wheel.stop
          >
            <div v-if="colorPickerTarget === 'textOutline'" class="capture-outline-picker-bar">
              <span class="capture-outline-picker-label">{{ t('capture.textOutline') }}</span>
              <button
                type="button"
                class="capture-outline-auto-btn"
                :class="{ 'capture-outline-auto-btn--active': textOutline.colorMode === 'auto' }"
                data-capture-text-outline-auto
                @click.stop="resetTextOutlineToAuto"
              >
                {{ t('capture.textOutlineAuto') }}
              </button>
            </div>
            <ColorPickerPanel
              :initial-color="colorPickerInitialColor"
              :editing-slot-index="null"
              :recent-colors="captureRecentColors"
              @confirm="onCustomColorConfirm"
              @cancel="onCustomColorCancel"
            />
          </div>
        </div>
      </div>
    </template>

    <!-- Instant dark hover tooltip for capture toolbar buttons -->
    <div
      v-if="hoveredTooltip"
      class="capture-tooltip"
      :class="hoveredTooltip.above ? 'capture-tooltip--above' : 'capture-tooltip--below'"
      data-capture-tooltip
      :style="hoveredTooltipStyle"
    >
      <span>{{ hoveredTooltip.label }}</span>
      <kbd v-if="hoveredTooltip.shortcut" class="capture-tooltip-key">{{ hoveredTooltip.shortcut }}</kbd>
    </div>

    <!-- Pixel magnifier loupe (active during eyedropper OR selection new/resize drag) -->
    <div v-if="showLoupe" class="capture-loupe" data-capture-loupe :style="eyedropperLoupeStyle">
      <div class="capture-loupe-grid">
        <canvas
          ref="loupeCanvasRef"
          class="capture-loupe-canvas"
          :width="EYEDROPPER_LOUPE_SIZE"
          :height="EYEDROPPER_LOUPE_SIZE"
        />
        <span class="capture-loupe-crosshair" />
      </div>
      <div class="capture-loupe-meta">
        <span class="capture-loupe-swatch" :style="{ backgroundColor: loupeColor ?? '#000000' }" />
        <span class="capture-loupe-hex">{{ eyedropperActive ? (loupeColor ?? '------') : loupeCoordsLabel }}</span>
      </div>
    </div>

    <div v-if="eyedropperActive && !captureToast" class="capture-status" data-capture-eyedropper-hint>
      {{ t('capture.eyedropperHint') }}
    </div>
    <div v-if="captureToast" class="capture-toast" data-capture-toast>{{ captureToast }}</div>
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

.capture-annotation-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
}

.capture-canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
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
  z-index: 2;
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
  z-index: 3;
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
  z-index: 4;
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
  z-index: 100005;
  display: flex;
  justify-content: center;
  pointer-events: none;
}

.capture-toolbar-stack {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  pointer-events: none;
}

.capture-toolbar-stack--above {
  flex-direction: column-reverse;
}

.capture-toolbar {
  display: flex;
  pointer-events: auto;
  align-items: center;
  gap: 2px;
  height: 46px;
  padding: 0 6px;
  border-radius: 13px;
  background: rgba(30, 30, 32, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: rgba(255, 255, 255, 0.78);
  backdrop-filter: blur(12px);
}

.capture-icon-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  flex-shrink: 0;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.capture-icon-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}

.capture-icon-btn:disabled {
  opacity: 0.32;
  cursor: default;
}

.capture-icon-btn--active {
  background: #4f7cff;
  color: #ffffff;
}

.capture-icon-btn--active:hover:not(:disabled) {
  background: #5b86ff;
  color: #ffffff;
}

.capture-icon-btn--cancel {
  color: rgba(255, 255, 255, 0.56);
}

.capture-icon-btn--cancel:hover:not(:disabled) {
  background: rgba(255, 69, 58, 0.2);
  color: #ff6961;
}

.capture-icon-btn--confirm {
  color: #34c759;
}

.capture-icon-btn--confirm:hover:not(:disabled) {
  background: rgba(52, 199, 89, 0.2);
  color: #4cd964;
}

.capture-icon-key {
  position: absolute;
  top: 2px;
  right: 3px;
  font-size: 8.5px;
  line-height: 1;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.46);
  pointer-events: none;
}

.capture-icon-btn--active .capture-icon-key {
  color: rgba(255, 255, 255, 0.85);
}

.capture-subbar {
  display: inline-flex;
  pointer-events: auto;
  align-items: center;
  gap: 2px;
  height: 40px;
  padding: 0 8px;
  border-radius: 12px;
  background: rgba(30, 30, 32, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.1);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.42);
  backdrop-filter: blur(12px);
}

.capture-subbar-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}

.capture-color-group {
  gap: 5px;
  padding: 0 2px;
}

.capture-width-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: rgba(255, 255, 255, 0.72);
  cursor: pointer;
  transition: background-color 120ms ease;
}

.capture-width-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}

.capture-width-btn:disabled {
  opacity: 0.32;
  cursor: default;
}

.capture-width-btn--active {
  background: rgba(79, 124, 255, 0.28);
  color: #ffffff;
}

.capture-width-dot {
  display: block;
  border-radius: 9999px;
  background: currentColor;
}

.capture-color-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 9999px;
  background: transparent;
  cursor: pointer;
  transition: transform 120ms ease;
}

.capture-color-btn:hover {
  transform: scale(1.12);
}

.capture-color-dot {
  display: block;
  width: 18px;
  height: 18px;
  border-radius: 9999px;
  border: 1.5px solid rgba(255, 255, 255, 0.22);
  box-sizing: border-box;
}

.capture-color-btn--active .capture-color-dot {
  border: 2px solid #ffffff;
  box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.45);
}

.capture-divider {
  width: 1px;
  height: 20px;
  margin: 0 4px;
  background: rgba(255, 255, 255, 0.1);
  flex-shrink: 0;
}

.capture-status,
.capture-error {
  position: absolute;
  left: 50%;
  bottom: 26px;
  z-index: 100006;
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

.capture-text-pill-btn {
  font-size: 12px;
  font-weight: 700;
}

.capture-outline-glyph {
  line-height: 1;
  color: rgba(255, 255, 255, 0.78);
}

.capture-outline-glyph--on {
  color: #ffffff;
  text-shadow:
    -1px -1px 0 rgba(0, 0, 0, 0.9),
    1px -1px 0 rgba(0, 0, 0, 0.9),
    -1px 1px 0 rgba(0, 0, 0, 0.9),
    1px 1px 0 rgba(0, 0, 0, 0.9);
}

.capture-outline-color-ring {
  display: block;
  width: 14px;
  height: 14px;
  border-radius: 9999px;
  border: 2.5px solid #ffffff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55);
  box-sizing: border-box;
}

.capture-outline-picker-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
}

.capture-outline-picker-label {
  font-size: 11px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.78);
}

.capture-outline-auto-btn {
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, 0.8);
  font-size: 11px;
  padding: 2px 8px;
  cursor: pointer;
}

.capture-outline-auto-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}

.capture-outline-auto-btn--active {
  background: rgba(79, 124, 255, 0.35);
  border-color: #4f7cff;
  color: #ffffff;
}

.capture-stamp-kind-label {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 9999px;
  border: 1.5px solid currentColor;
  font-size: 10.5px;
  line-height: 1;
}

.capture-custom-color-plus {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 9999px;
  border: 1.5px dashed rgba(255, 255, 255, 0.45);
  color: rgba(255, 255, 255, 0.8);
  box-sizing: border-box;
}

.capture-drag-handle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 30px;
  padding: 0;
  margin-right: 2px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, 0.38);
  cursor: grab;
  flex-shrink: 0;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}

.capture-drag-handle:hover {
  background: rgba(255, 255, 255, 0.08);
  color: rgba(255, 255, 255, 0.78);
}

.capture-drag-handle:active {
  cursor: grabbing;
}

.capture-color-picker-wrap {
  position: fixed;
  z-index: 100007;
  pointer-events: auto;
  width: 236px;
  padding: 10px;
  border-radius: 12px;
  background: rgba(30, 30, 32, 0.97);
  border: 1px solid rgba(255, 255, 255, 0.12);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
}

.capture-tooltip {
  position: fixed;
  z-index: 100009;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 7px;
  background: rgba(22, 22, 24, 0.95);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
  color: rgba(255, 255, 255, 0.92);
  font-size: 11.5px;
  line-height: 1.25;
  white-space: nowrap;
  pointer-events: none;
}

.capture-tooltip--above {
  transform: translate(-50%, -100%);
}

.capture-tooltip--below {
  transform: translate(-50%, 0);
}

.capture-tooltip-key {
  padding: 1px 5px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.78);
  font-size: 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}

.capture-toast {
  position: fixed;
  left: 50%;
  bottom: 26px;
  z-index: 100008;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 9999px;
  background: rgba(24, 24, 26, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  color: rgba(255, 255, 255, 0.94);
  font-size: 12px;
  pointer-events: none;
  white-space: nowrap;
}

.capture-loupe {
  position: fixed;
  z-index: 100008;
  width: 100px;
  padding: 5px;
  border-radius: 10px;
  background: rgba(24, 24, 26, 0.96);
  border: 1px solid rgba(255, 255, 255, 0.18);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.52);
  pointer-events: none;
}

.capture-loupe-grid {
  position: relative;
  width: 88px;
  height: 88px;
  border-radius: 6px;
  overflow: hidden;
  background: rgba(0, 0, 0, 0.6);
  border: 1px solid rgba(255, 255, 255, 0.14);
}

.capture-loupe-canvas {
  display: block;
  width: 88px;
  height: 88px;
  image-rendering: pixelated;
}

.capture-loupe-crosshair {
  position: absolute;
  left: 50%;
  top: 50%;
  width: 10px;
  height: 10px;
  transform: translate(-50%, -50%);
  border: 1.5px solid #ffffff;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.75);
  box-sizing: border-box;
}

.capture-loupe-meta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin-top: 5px;
}

.capture-loupe-swatch {
  width: 11px;
  height: 11px;
  border-radius: 3px;
  border: 1px solid rgba(255, 255, 255, 0.35);
  flex-shrink: 0;
}

.capture-loupe-hex {
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: rgba(255, 255, 255, 0.92);
  letter-spacing: 0.3px;
}
</style>
