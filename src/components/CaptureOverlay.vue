<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { Copy, Download, Pin, Trash2, Undo2, X } from '@lucide/vue'
import { useI18n } from '../i18n'
import TextBox from './TextBox.vue'
import { useDrawing, type DrawAction, type MosaicSampleMode } from '../composables/useDrawing'
import type { TextOutlineStyle } from '../composables/drawingTypes'
import { COLOR_PALETTE } from '../constants/colors'
import { stampFontSizeFromWidth, stampLabel, type StampKind } from '../constants/stamp'
import { createDefaultTextOutline } from '../constants/textOutline'
import {
  WIDTH_PRESETS,
  nextShapeFill,
  nextStrokeDashStyle,
  resolveLineWidths,
  textSizeForLineWidth,
} from '../constants/tools'
import {
  CAPTURE_DRAW_TOOL_DEFS,
  CAPTURE_SELECT_TOOL_DEF,
  CAPTURE_TOOL_DEFS,
  CAPTURE_WIDTH_PRESETS,
  captureFileName,
  computeCaptureBarLayout,
  nearestCaptureWidthIndex,
  resolveCaptureKeyAction,
  shouldShowCaptureSubBar,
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
import { resolveColorPalette, stepPaletteColor } from '../utils/colorOrder'
import { resolveInkTaper } from '../utils/inkTaper'
import type { MosaicRect } from '../utils/mosaic'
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
const measuredToolbarWidth = ref(580)
const textBoxRef = ref<InstanceType<typeof TextBox> | null>(null)

const activeAnnotationTool = ref<CaptureAnnotationTool | null>(null)
const paletteColors = ref<string[]>([...COLOR_PALETTE])
const textOutline = ref<TextOutlineStyle>(createDefaultTextOutline())
const annotOp = ref<AnnotationPointerOp | null>(null)
const hoverObjectCursor = ref<string | null>(null)

/** Remembers the user's non-mosaic rect fill/borderless when toggling mosaic on/off. */
let savedRectFill = 0
let savedRectBorderless = false

/** Capture-local stamp counters so each Alt+S starts cleanly at 1 / A. */
let captureStampKind: StampKind = 'number'
let captureStampNextNumber = 1
let captureStampNextLetter = 1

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

const hasSelection = computed(() => {
  const rect = selection.value
  return !!rect && rect.width >= 2 && rect.height >= 2
})

const hasSelectedObjects = computed(() => drawing.selectedActions.value.length > 0)
const showSubBar = computed(() => shouldShowCaptureSubBar(activeAnnotationTool.value, hasSelectedObjects.value))
const activeWidthIndex = computed(() => nearestCaptureWidthIndex(drawing.lineWidth.value))
const isTextOrStampTool = computed(
  () => activeAnnotationTool.value === 'text' || activeAnnotationTool.value === 'stamp',
)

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

function resetCaptureStampCounters() {
  captureStampKind = 'number'
  captureStampNextNumber = 1
  captureStampNextLetter = 1
}

function takeCaptureStampLabel(): string {
  if (captureStampKind === 'number') {
    const label = stampLabel('number', captureStampNextNumber)
    captureStampNextNumber += 1
    return label
  }
  const label = stampLabel('letter', captureStampNextLetter)
  captureStampNextLetter += 1
  return label
}

function leaveMosaicMode() {
  if (activeAnnotationTool.value !== 'mosaic') return
  drawing.setShapeFillMode('color')
  drawing.setShapeFill(savedRectFill)
  drawing.setShapeBorderless(savedRectBorderless)
}

function deactivateAnnotationTool() {
  commitActiveTextBox(false)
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

  // Picking a tool while still in hover preview locks the current window selection.
  if (hoverResting.value && selection.value) {
    hoverResting.value = false
  }
  if (!hasSelection.value) return

  if (activeAnnotationTool.value === tool) {
    if (opts.allowToggleOff) {
      deactivateAnnotationTool()
    } else if (tool === 'stamp') {
      captureStampKind = captureStampKind === 'number' ? 'letter' : 'number'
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
    drawing.setShapeFillMode('mosaic')
    drawing.setShapeFill(1)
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

function selectCaptureColor(color: string) {
  userPickedColor = true
  drawing.currentColor.value = color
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

function clearCaptureAnnotations() {
  if (textBoxPos.value) commitActiveTextBox(true)
  drawing.clearAll()
}

function selectCaptureWidth(width: number) {
  drawing.setLineWidth(width)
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
  selectCaptureWidth(WIDTH_PRESETS[nextIdx])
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
  if (!ready.value || busy.value || textBoxPos.value) return
  const tool = activeAnnotationTool.value
  if (!tool || tool === 'select' || tool === 'mosaic') return
  event.preventDefault()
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

let pendingOutput: 'copy' | 'pin' | 'save' | null = null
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

async function runAction(action: 'copy' | 'pin' | 'save') {
  if (!ready.value || busy.value || actionInFlight || !hasSelection.value || !selection.value) return
  if (textBoxPos.value) {
    commitActiveTextBox(false)
    await nextTick()
  }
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
  // Let Vue paint「处理中…」before the heavy capture IPC runs.
  await nextTick()
  await waitForPendingMosaicSamples()
  try {
    const annotation = exportCaptureAnnotation()
    const payload = {
      generation: captureUiGeneration,
      selection: selection.value,
      viewportWidth: viewportWidth.value,
      viewportHeight: viewportHeight.value,
      ...(annotation ? { annotation } : {}),
    }
    if (action === 'copy') {
      await invoke('capture_copy', payload)
      busy.value = false
    } else if (action === 'save') {
      await invoke<boolean>('capture_save', {
        ...payload,
        fileName: captureFileName(),
      })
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
  // Let IME handle composition keys (e.g. Escape dismissing a candidate popup) inside TextBox.
  if (textBoxPos.value && (event.isComposing || event.keyCode === 229)) return
  // Always handle Escape even before `ready` settles so capture can always be dismissed.
  if (event.key === 'Escape' && !ready.value) {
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
    case 'selectTool':
      selectAnnotationTool(action.tool)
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
      break
    case 'cycleDash':
      if (!drawing.cycleSelectedDashStyle(action.direction)) {
        drawing.setShapeDashStyle(nextStrokeDashStyle(drawing.shapeDashStyle.value, action.direction))
      }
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
  activeAnnotationTool.value = null
  annotOp.value = null
  hoverObjectCursor.value = null
  textBoxPos.value = null
  editingTextBackup = null
  userPickedColor = false
  savedRectFill = 0
  savedRectBorderless = false
  resetCaptureStampCounters()
  drawing.setShapeFillMode('color')
  drawing.setShapeFill(0)
  drawing.setShapeBorderless(false)
  drawing.setShapeDashStyle('solid')
  if (hadContent) {
    drawing.hardReset()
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

/** Sync live user preferences (pin shortcut, color palette order, line widths, drawing feel). */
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
    if (general?.lineWidths) {
      drawing.setLineWidths(resolveLineWidths(general.lineWidths))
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
        :style="{ top: toolbarTop }"
        @pointerdown.stop="onToolbarPointerDown"
        @pointermove.stop
        @pointerup.stop
        @dblclick.stop
        @wheel.stop
      >
        <div
          class="capture-toolbar-stack"
          :class="{ 'capture-toolbar-stack--above': subBarAbove }"
          :style="{ transform: `translateX(${toolbarOffset}px)` }"
        >
          <div ref="toolbarRef" class="capture-toolbar">
            <!-- Group 1: Draw tools (shapes -> ink -> text/callout -> privacy) -->
            <button
              v-for="tool in captureDrawTools"
              :key="tool.id"
              type="button"
              class="capture-icon-btn"
              :class="{ 'capture-icon-btn--active': activeAnnotationTool === tool.id }"
              :data-capture-tool="tool.id"
              :title="t('toolbar.shortcutTooltip', { label: tool.label, shortcut: tool.key })"
              :aria-label="t('toolbar.shortcutTooltip', { label: tool.label, shortcut: tool.key })"
              :aria-pressed="activeAnnotationTool === tool.id"
              @click.stop="selectAnnotationTool(tool.id, { allowToggleOff: true })"
            >
              <component :is="tool.icon" :size="16" />
              <span class="capture-icon-key">{{ tool.key }}</span>
            </button>

            <span class="capture-divider" />

            <!-- Group 2: Edit & history (select/move, undo, clear) -->
            <button
              type="button"
              class="capture-icon-btn"
              :class="{ 'capture-icon-btn--active': activeAnnotationTool === captureSelectTool.id }"
              :data-capture-tool="captureSelectTool.id"
              :title="t('toolbar.shortcutTooltip', { label: captureSelectTool.label, shortcut: captureSelectTool.key })"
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
              :title="t('toolbar.shortcutTooltip', { label: t('toolbar.undo'), shortcut: undoShortcutLabel })"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('toolbar.undo'), shortcut: undoShortcutLabel })"
              @click.stop="undoCaptureAnnotation"
            >
              <Undo2 :size="16" />
            </button>
            <button
              type="button"
              class="capture-icon-btn"
              data-capture-action="clear"
              :disabled="!drawing.canClear.value"
              :title="t('toolbar.clear')"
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
              :title="t('toolbar.shortcutTooltip', { label: t('capture.save'), shortcut: saveShortcutLabel })"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('capture.save'), shortcut: saveShortcutLabel })"
              @click.stop="runAction('save')"
            >
              <Download :size="16" />
            </button>
            <button
              type="button"
              class="capture-icon-btn"
              data-capture-action="pin"
              :title="t('toolbar.shortcutTooltip', { label: t('capture.pin'), shortcut: pinShortcut })"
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
              :title="t('toolbar.shortcutTooltip', { label: t('capture.cancel'), shortcut: 'Esc' })"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('capture.cancel'), shortcut: 'Esc' })"
              @click.stop="cancelCapture"
            >
              <X :size="16" />
            </button>
            <button
              type="button"
              class="capture-icon-btn capture-icon-btn--confirm"
              data-capture-action="copy"
              :title="t('toolbar.shortcutTooltip', { label: t('capture.copy'), shortcut: 'Enter' })"
              :aria-label="t('toolbar.shortcutTooltip', { label: t('capture.copy'), shortcut: 'Enter' })"
              @click.stop="runAction('copy')"
            >
              <Copy :size="16" />
            </button>
          </div>

          <!-- Floating secondary property bar: stroke width / text size + color swatches -->
          <div v-if="showSubBar" class="capture-subbar" data-capture-subbar>
            <div class="capture-subbar-group">
              <button
                v-for="(preset, index) in CAPTURE_WIDTH_PRESETS"
                :key="preset.labelKey"
                type="button"
                class="capture-width-btn"
                :class="{ 'capture-width-btn--active': activeWidthIndex === index }"
                :data-capture-width="preset.value"
                :title="t(`${isTextOrStampTool ? 'textSizes' : 'widths'}.${preset.labelKey}`)"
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

            <span class="capture-divider" />

            <div class="capture-subbar-group capture-color-group">
              <button
                v-for="color in paletteColors"
                :key="color"
                type="button"
                class="capture-color-btn"
                :class="{ 'capture-color-btn--active': drawing.currentColor.value === color }"
                :data-capture-color="color"
                :title="t(`colors.${color}`)"
                :aria-label="t(`colors.${color}`)"
                :aria-pressed="drawing.currentColor.value === color"
                @click.stop="selectCaptureColor(color)"
              >
                <span class="capture-color-dot" :style="{ backgroundColor: color }" />
              </button>
            </div>
          </div>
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

.capture-width-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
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
</style>
