<script setup lang="ts">
import { ref, shallowRef, onMounted, onUnmounted, nextTick, computed, watch } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  useDrawing,
  type Tool,
  type DrawAction,
  type Point,
  type DrawingSceneSnapshot,
  type InputPointLike,
  type MosaicSampleMode,
} from '../composables/useDrawing'
import type { MosaicRect } from '../utils/mosaic'
import { sampleDesktopRegion } from '../composables/desktopSample'
import { rgbToHex } from '../utils/colorMath'
import type { SelectionMode, TextOutlineStyle } from '../composables/drawingTypes'
import { useTooltip } from '../composables/useTooltip'
import {
  createKeyDownHandler,
  trackCopyModifierKeyUp,
  resetCopyModifierState,
  resetSelectAllPress,
  invalidateCopyModifierForPointerInteraction,
  markPointerInteractionEnded,
} from '../composables/useOverlayKeyboard'
import {
  OVERLAY_STATE_EVENT,
  TOOLBAR_ACTION_EVENT,
  OVERLAY_STATE_REQUEST_EVENT,
  TOOLBAR_DRAGGING_EVENT,
  TOOLBAR_PANEL_HOVER_EVENT,
  PIN_HOVER_EVENT,
  type PinHover,
  TOOLBAR_POINTER_UP_EVENT,
  TOOLBAR_PANEL_HEIGHT_EVENT,
  emitOverlayState,
  type ColorTarget,
  type OverlaySessionMode,
  type ModeSnapshot,
  type ToolbarAction,
} from '../composables/overlayBridge'
import type { AppConfig } from '../types/app'
import { applyTheme, watchSystemTheme, type ThemePreference } from '../composables/useAppTheme'
import TextBox from './TextBox.vue'
import ZoomLayer from './ZoomLayer.vue'
import {
  TOOL_DEFS,
  TOOL_ICON_MAP,
  WIDTH_PRESETS,
  textSizeForLineWidth,
  widthPresetLabelKey,
  eraserCursorDiameter,
  toStoredLineWidths,
  nextShapeFill,
  nextStrokeDashStyle,
  isFillableTool,
  resolveLineWidths,
  type StrokeDashStyle,
} from '../constants/tools'
import {
  cycleStampKind as cycleStampKindState,
  getStampKind,
  resetActiveStampCounter,
  stampFontSizeFromWidth,
  takeStampLabel,
} from '../constants/stamp'
import { createDefaultTextOutline, normalizeTextOutline } from '../constants/textOutline'
import {
  EMPTY_TEXT_RMB_CLICK,
  TEXT_RMB_DOUBLE_MS,
  noteTextRmbClick,
  type TextRmbClickState,
} from '../utils/textRmbDoubleClick'
import {
  IDLE_RMB_ERASE,
  beginRmbErase,
  canStartRmbErase,
  endRmbErase,
  type RmbEraseGesture,
} from '../utils/rmbHoldErase'
import { COLOR_PALETTE } from '../constants/colors'
import { resolveColorPalette, stepPaletteColor } from '../utils/colorOrder'
import { isMacOS, MAC_HIDDEN_CURSOR, setMacOverlaySystemCursorHidden } from '../utils/platform'
import { canStartElementDrag as canStartElementDragGate, elementHoverGrabsFill } from '../utils/dragInteraction'
import { isDragEnabled, resolveDragMode, type DragMode } from '../utils/dragMode'
import { isToolbarPinned, resolveToolbarVisibility, type ToolbarVisibility } from '../utils/toolbarSettings'
import { resolveDefaultEntryMode, shouldClearWhiteboardOnEntry, type DefaultEntryMode } from '../utils/entryMode'
import {
  paintWhiteboardFill,
  resolveWhiteboardBackground,
  resolveWhiteboardPattern,
  whiteboardFill,
  whiteboardGridOrigin,
  whiteboardGridStyle,
  type WhiteboardBackground,
  type WhiteboardGridOrigin,
  type WhiteboardPattern,
  type WhiteboardSurface,
} from '../utils/whiteboardBackground'
import { logDiagnostic, logSessionEvent, logActionEvent } from '../utils/diagnosticEvents'
import type { MonitorLogicalBounds } from '../utils/toolbarPosition'
import { toolbarPopupScreenPosition } from '../utils/toolbarPosition'
import {
  TOOLBAR_PANEL_WIDTH,
  getToolbarPanelHeight,
  rememberToolbarPanelHeight,
  resolveCssToLogicalRatio,
} from '../utils/toolbarWindow'
import { nextEraserMode, resolveEraserMode, type EraserMode } from '../utils/eraserMode'
import { resolveSelectionMode } from '../utils/selectionMode'
import { resolveDrawingStyle } from '../utils/drawingStyle'
import { resolveLaserMode } from '../utils/laserMode'
import {
  DEFAULT_PEN_CURSOR_ROTATION,
  nextPenCursorStyle,
  resolvePenCursorRotation,
  resolvePenCursorStyle,
  type PenCursorStyle,
} from '../utils/penCursor'
import {
  nextCrosshairCursorStyle,
  resolveCrosshairCursorStyle,
  usesCrosshairCursor,
  type CrosshairCursorStyle,
} from '../utils/crosshairCursor'
import { shouldShowGuideLines, snapToDevicePixel } from '../utils/guideLines'
import type { ReshapeHandleId } from '../composables/drawingReshape'
import {
  cursorGlyph,
  cursorDropShadowFilter,
  cursorGlyphSize,
  cursorHotspot,
  resolveCursorScale,
  type CursorScalePercent,
} from '../utils/cursorScale'
import { resolveToolbarSelectTool } from '../utils/toolbarSelectTool'
import { resolveAutoRevertToPen, toolAfterShapeStroke, toolOnDrawingEntry } from '../utils/autoRevertToPen'
import { resolveInkTaper } from '../utils/inkTaper'
import { resolveModifierTempTool } from '../utils/modifierTempTool'
import { isAirPenSample } from '../utils/penContact'
import { noteStableViewportSample } from '../utils/overlayViewport'
import { clearLocalCaptureFrame, setLocalCaptureFrame } from '../composables/captureLocalFrame'
import {
  captureFrameHeaders,
  formatZoomLevel,
  initialZoomLevel,
  normalizeZoomRestoreMode,
  parseZoomFrame,
  viewRectToSourcePixels,
  zoomKeyIntent,
  type ZoomPhase,
  type ZoomPoint,
  type ZoomRestoreMode,
} from '../utils/staticZoom'
import { consumeZoomHintShow } from '../utils/zoomHint'
import { normalizePressure } from '../constants/sweptStylus'
import { useI18n } from '../i18n'

const { t } = useI18n()

function modDown(e: PointerEvent | KeyboardEvent): boolean {
  return e.ctrlKey || (isMacOS() && e.metaKey)
}

function snapLineModifierDown(e: PointerEvent): boolean {
  return e.altKey
}

const toolIconMap = TOOL_ICON_MAP

const historyCanvasRef = ref<HTMLCanvasElement | null>(null)
const previewCanvasRef = ref<HTMLCanvasElement | null>(null)
const containerRef = ref<HTMLDivElement | null>(null)
const textBoxRef = ref<InstanceType<typeof TextBox> | null>(null)
const active = ref(false)
const penetrationMode = ref(false)
/** Annotation ended but the ink is still painted over a click-through overlay. */
const preservedMode = ref(false)
// A native timeout can race setup or a failed IPC. From here on the page
// owns the canvas and must never be reloaded by automatic recovery.
document.documentElement.setAttribute('data-markeron-overlay', '')
let lastOverlayMode: OverlaySessionMode = 'hidden'
let modeRevision = 0

async function syncModeIpc<T>(command: string, revision?: number): Promise<T | undefined> {
  for (const delay of [0, 150, 500]) {
    if (delay) await new Promise<void>((resolve) => setTimeout(resolve, delay))
    if (disposed || (revision !== undefined && revision !== modeRevision)) return
    try {
      return await invoke<T>(command, revision === undefined ? {} : { revision })
    } catch (error) {
      if (delay === 500) console.error('Overlay mode IPC failed:', command, error)
    }
  }
}

async function listenForOverlayMode(apply: (mode: OverlaySessionMode, revision: number) => void) {
  function update({ mode, revision, zoomFrom }: ModeSnapshot) {
    // A delayed startup snapshot or watchdog resend must never reset an
    // active gesture, reopen a session, or toggle zoom a second time.
    if (disposed || revision < modeRevision) return
    if (revision === modeRevision) {
      if (mode === 'drawing' && overlayLayoutReady.value) void syncModeIpc('confirm_drawing_entry', revision)
      return
    }
    modeRevision = revision
    if (mode === 'drawing' && zoomFrom) void startZoom(zoomFrom)
    apply(mode, revision)
  }
  const unlisten = await listen<ModeSnapshot>('overlay-mode-changed', ({ payload }) => update(payload))
  void syncModeIpc<ModeSnapshot>('overlay_listener_ready').then((snapshot) => {
    if (snapshot) update(snapshot)
  })
  return unlisten
}

const toolbarVisibility = ref<ToolbarVisibility>('space')
const toolbarPinned = computed(() => isToolbarPinned(toolbarVisibility.value))
const showToolbarPopup = ref(false)
const toolbarPanelHovered = ref(false)
const hoveredPin = ref<string | null>(null)
const toolbarPanelDragging = ref(false)
/** Hide overlay chrome during screen capture so panels are not in the clipboard image. */
const hideUiForCapture = ref(false)
const props = defineProps<{ captureActive?: boolean }>()
const sessionActive = computed(() => active.value || penetrationMode.value)
/** No pointer/keyboard interaction: the overlay is only a layer of ink over the desktop. */
const pointerThrough = computed(() => penetrationMode.value || preservedMode.value)
const mousePos = ref({ x: 0, y: 0 })
const textBoxPos = ref<{ x: number; y: number } | null>(null)
const whiteboardMode = ref(false)
const defaultEntryMode = ref<DefaultEntryMode>('screen')
const whiteboardBackground = ref<WhiteboardBackground>('white')
const whiteboardPattern = ref<WhiteboardPattern>('none')
/** Grid origin held while the scene has ink or could get it back; null centres the grid on the screen. */
const boardGridOrigin = shallowRef<WhiteboardGridOrigin | null>(null)
/** Board color plus the optional dot grid; exports bake the same fill the live board shows. */
const whiteboardBoardFill = computed(() =>
  whiteboardFill(whiteboardBackground.value, whiteboardPattern.value, boardGridOrigin.value),
)
/** Bitmap size and scale of the overlay canvases; the dot grid is centred on it. */
const overlaySurface = shallowRef<WhiteboardSurface | null>(null)
const whiteboardColorStyle = computed(() => ({ backgroundColor: whiteboardBoardFill.value.color }))
/** Style of the dot grid layer; null on a plain board, which mounts no layer. */
const whiteboardGridLayerStyle = computed(() => whiteboardGridStyle(whiteboardBoardFill.value, overlaySurface.value))

// Static zoom (issue #92): `pan` magnifies the frozen screen, `draw` annotates the frozen view.
const zoomPhase = ref<ZoomPhase>('off')
const zoomActive = computed(() => zoomPhase.value !== 'off')
const zoomSource = shallowRef<HTMLCanvasElement | null>(null)
const zoomFocus = ref<ZoomPoint>({ x: 0, y: 0 })
const zoomLayerRef = ref<InstanceType<typeof ZoomLayer> | null>(null)
/** Level the next zoom opens at: the last level used in this run (in memory only). */
const zoomInitialScale = ref(initialZoomLevel(null))
let lastZoomLevel: number | null = null
/** Annotations that were on screen before zoom; drawings made while zoomed are discarded. */
let zoomScene: DrawingSceneSnapshot | null = null
/** Overlay mode before the zoom shortcut, handed back to Rust on exit. */
let zoomRestoreMode: ZoomRestoreMode = 'drawing'
/** Between the zoom shortcut and the frozen frame landing (the fresh session skips whiteboard entry). */
const zoomEntryPending = ref(false)
/** Leaving zoom back to a non-drawing mode; keeps the drawing cursor hidden until Rust finishes the mode change. */
const zoomExitRestoring = ref(false)
/** Bumped to cancel an in-flight zoom start (or exit animation). */
let zoomStartToken = 0
/** The zoom-out animation is running; input waits for it. */
let zoomExiting = false
/** Something was drawn on a zoomed view (baked or still editable); it is dropped on exit. */
let zoomHadDrawings = false
/** The zoom tucked the toolbar away; a pinned panel comes back when the view returns. */
let toolbarHiddenForZoom = false

const toolLabelMap = computed<Record<Tool, string>>(() => ({
  select: t('tools.select'),
  pen: t('tools.pen'),
  highlighter: t('tools.highlighter'),
  laser: t('tools.laser'),
  arrow: t('tools.arrow'),
  rect: t('tools.rect'),
  ellipse: t('tools.ellipse'),
  line: t('tools.line'),
  eraser: t('tools.eraser'),
  text: t('tools.text'),
  stamp: t('tools.stamp'),
}))

const colorNameMap = computed<Record<string, string>>(() => ({
  '#FF3B30': t('colors.#FF3B30'),
  '#FF6B35': t('colors.#FF6B35'),
  '#FFCC02': t('colors.#FFCC02'),
  '#34C759': t('colors.#34C759'),
  '#007AFF': t('colors.#007AFF'),
  '#5856D6': t('colors.#5856D6'),
  '#FFFFFF': t('colors.#FFFFFF'),
  '#000000': t('colors.#000000'),
}))

const {
  state: tooltip,
  showTool: showToolTip,
  showColor: showColorTip,
  showWidth: showWidthTip,
  showMessage: showTip,
  dispose: disposeTooltip,
} = useTooltip({ toolLabelMap, colorNameMap })

const toolTip = tooltip.text
const toolTipTool = tooltip.tool
const toolTipColor = tooltip.color
const toolTipWidth = tooltip.width

const showQuickColors = ref(false)
const quickColorsPos = ref({ x: 0, y: 0 })
/** Active screen eyedropper target triggered from the toolbar ('stroke' | 'fill'). */
const eyedropperTarget = ref<'stroke' | 'fill' | null>(null)
watch(
  [active, penetrationMode, () => props.captureActive, whiteboardMode, zoomActive],
  ([isActive, pen, cap, wb, zoom]) => {
    if (!isActive || pen || cap || wb || zoom) {
      eyedropperTarget.value = null
    }
  },
)

/** Double right-click while editing text commits (issue #32). */
let textRmbClick: TextRmbClickState = { ...EMPTY_TEXT_RMB_CLICK }
/** Swallow trailing contextmenu after text confirm so the palette does not open. */
let suppressQuickColorsUntil = 0

let rmbEraseGesture: RmbEraseGesture = IDLE_RMB_ERASE
let rmbErasePointerId: number | null = null

function resetTextRmbDoubleClick() {
  textRmbClick = { ...EMPTY_TEXT_RMB_CLICK }
}

/**
 * While a text box is open: first RMB arms a timer; second nearby RMB commits.
 * Returns true when the event was handled for text editing (do not open quick colors).
 */
function handleTextBoxContextMenu(e: MouseEvent): boolean {
  if (performance.now() < suppressQuickColorsUntil) return true
  if (!active.value || penetrationMode.value || !textBoxPos.value) return false
  // macOS maps Control+click to right-click; skip after a Control+drag.
  if (isMacOS() && e.ctrlKey && pointerMovedSinceDown) return true

  const { isDouble, next } = noteTextRmbClick(textRmbClick, e.clientX, e.clientY, performance.now())
  textRmbClick = next
  if (!isDouble) return true

  hideToolbarPopupForCanvasInteraction()
  showQuickColors.value = false
  commitCurrentTextBox(false)
  // Double-RMB often delivers an extra contextmenu after the box is gone; block palette briefly.
  suppressQuickColorsUntil = performance.now() + TEXT_RMB_DOUBLE_MS + 150
  logActionEvent('text committed', { reason: 'double-right-click' })
  return true
}

/** Preset swatches in the user's order (drag in the toolbar); drives Q / E. */
const colorPalette = ref<string[]>([...COLOR_PALETTE])

function applyColorOrderFromConfig(general?: AppConfig['general']) {
  colorPalette.value = resolveColorPalette(general)
}

function cycleColor(direction: number) {
  const step: 1 | -1 = direction < 0 ? -1 : 1
  if (colorTarget.value === 'fill' && canEditFillColor.value) {
    cycleShapeFillColor(step, 'keyboard')
    return
  }
  // A selection wins over the session color: Q / E recolors the selected shapes.
  // Skip it while a gesture owns the canvas — right-button erase keeps the
  // selection alive, so a mid-erase Q / E must not recolor the selected shapes.
  if (!isDrawing.value && cycleSelectedColor(step, colorPalette.value)) {
    showColorTip(currentColor.value)
    schedulePersistDrawingStyle()
    logActionEvent('color cycled', { reason: 'keyboard', direction, target: 'selection' })
    return
  }
  setColor(stepPaletteColor(colorPalette.value, currentColor.value, direction))
  showColorTip(currentColor.value)
  schedulePersistDrawingStyle()
}

function onRmbPointerDown(e: PointerEvent) {
  if (rmbEraseGesture.active) return
  if (
    !canStartRmbErase({
      active: active.value,
      penetration: penetrationMode.value,
      textBoxOpen: !!textBoxPos.value,
    })
  ) {
    return
  }
  if (isMacOS() && e.ctrlKey && pointerMovedSinceDown) return

  // Drop in-progress select gestures so RMB erase receives moves; keep selectedActions.
  cancelSelectGestures()

  rmbEraseGesture = beginRmbErase(currentTool.value)
  rmbErasePointerId = e.pointerId
  pointerDownClient = { x: e.clientX, y: e.clientY }
  pointerMovedSinceDown = false
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  invalidateCopyModifierForPointerInteraction()
  hideToolbarPopupForCanvasInteraction()
  currentTool.value = 'eraser'
  capturePointer(e)
  startDraw({
    x: e.clientX,
    y: e.clientY,
    pressure: normalizePressure(e.pressure),
    pointerType: e.pointerType,
    timeStamp: e.timeStamp,
  })
  logActionEvent('rmb erase start', { toolBefore: rmbEraseGesture.toolBefore })
}

function finishRmbErasePointerUp(e: PointerEvent): boolean {
  if (rmbErasePointerId === null || e.pointerId !== rmbErasePointerId) return false

  const end = endRmbErase(rmbEraseGesture)
  rmbEraseGesture = end.next
  rmbErasePointerId = null

  const wasDrawing = isDrawing.value
  releaseCapturedPointer()
  if (wasDrawing) {
    // The release point is the last place the eraser actually touched (same as the
    // left-button path).
    if (e.type === 'pointerup' && currentTool.value === 'eraser' && eraserMode.value === 'object') {
      ingestDrawingPointer(e)
    }
    endDraw()
  }
  if (end.restoreTool !== null) {
    currentTool.value = end.restoreTool as Tool
  }
  markPointerInteractionEnded()
  resetPointerGestureState()
  if (end.wasActive && wasDrawing) {
    logDiagnostic('pointer', 'stroke end', {
      pointerType: e.pointerType,
      button: e.button,
      reason: 'rmb-erase',
    })
  }
  return true
}

function resetRmbEraseGesture() {
  if (!rmbEraseGesture.active && rmbErasePointerId === null) return
  const end = endRmbErase(rmbEraseGesture)
  rmbEraseGesture = end.next
  rmbErasePointerId = null
  if (end.restoreTool !== null) {
    currentTool.value = end.restoreTool as Tool
  }
}

function onContextMenu(e: MouseEvent) {
  e.preventDefault()
  if (handleTextBoxContextMenu(e)) return
  // Right-click is erase-on-hold; never open the old quick-color panel.
}

function onWheel(e: WheelEvent) {
  // Drawing on a frozen zoom view: a plain wheel bakes the ink into the frame and goes
  // back to zooming (Ctrl / ⌘ + wheel still changes the stroke width).
  if (zoomPhase.value === 'draw' && !e.ctrlKey && !e.metaKey) {
    if (!isDrawing.value && !textBoxPos.value) {
      e.preventDefault()
      resumeZoomPanning('wheel', e)
    }
    return
  }
  if (!active.value || !e.ctrlKey) return
  e.preventDefault()
  const tool = currentTool.value
  const dir = e.deltaY < 0 ? 1 : -1
  const idx = WIDTH_PRESETS.indexOf(lineWidth.value)
  const cur =
    idx !== -1
      ? idx
      : Math.max(
          0,
          WIDTH_PRESETS.findIndex((v) => v >= lineWidth.value),
        )
  const next = Math.max(0, Math.min(WIDTH_PRESETS.length - 1, cur + dir))
  // A selection wins over the session width: the preset resizes the selected shapes.
  // Skip mid-gesture so an eraser resize never mutates unrelated shapes.
  if (!isDrawing.value) setSelectedLineWidth(WIDTH_PRESETS[next])
  // Pass current pointer so mid-gesture eraser resize splits at the cursor (not old path points).
  setLineWidth(WIDTH_PRESETS[next], { x: lastPointerX, y: lastPointerY })
  const presetIndex = WIDTH_PRESETS.indexOf(lineWidth.value)
  const sizeKey = widthPresetLabelKey(presetIndex)
  const labelKey = tool === 'text' || tool === 'stamp' ? `textSizes.${sizeKey}` : `widths.${sizeKey}`
  showWidthTip(lineWidth.value, t(labelKey))
  schedulePersistLineWidths()
  // Wheel often does not fire pointermove; re-anchor cursor so eraser scales from center.
  updateCursorEl(lastPointerX, lastPointerY)
}

const {
  currentTool,
  currentColor,
  setColor,
  lineWidth,
  lineWidths,
  setLineWidths,
  setLineWidth,
  setAngleSnapStep,
  setReverseArrowDirection,
  setInkTaper,
  eraserMode,
  setEraserMode,
  setLaserMode,
  shapeDashStyle,
  setShapeDashStyle,
  cycleSelectedDashStyle,
  shapeFill,
  setShapeFill,
  shapeFillMode,
  setShapeFillMode,
  shapeFillColor,
  setShapeFillColor,
  cycleSelectedFill,
  shapeBorderless,
  setShapeBorderless,
  toggleSelectedBorder,
  toggleShapeMosaic,
  setSelectedColor,
  cycleSelectedColor,
  setSelectedFillColor,
  cycleSelectedFillColor,
  setSelectedLineWidth,
  nudgeSelected,
  isDrawing,
  snapAnchor,
  startDraw,
  draw,
  drawBatch,
  endDraw,
  getActiveStrokePointCount,
  getStrokeSamplingStats,
  addTextAction,
  addStampAction,
  findActionAt,
  findActionsInRect,
  findActionsInLasso,
  removeAction,
  removeSelected,
  copySelection,
  pasteClipboard,
  hasCopiedActions,
  selectedActions,
  selectionMode,
  setSelectionMode,
  cycleSelectionMode,
  clearSelection,
  setSelection,
  setSelectionHover,
  pushSelectionUndo,
  selectAll,
  toggleSelectAll,
  toggleInSelection,
  isActionSelected,
  findSelectedActionAt,
  setMarqueeRect,
  setLassoPath,
  setLassoHits,
  undo,
  redo,
  canUndo,
  canRedo,
  canClear,
  clearAll,
  exportClipboardPng,
  exportCaptureInkLayer,
  prepareExportBackground,
  hardReset,
  stashScene,
  restoreScene,
  redrawAll,
  beginDrag,
  beginDragMany,
  updateDragOffset,
  endDrag,
  cancelDrag,
  findReshapeHandleAt,
  findGroupReshapeHandleAt,
  isPointInsideSelectionGroup,
  beginReshape,
  beginGroupReshape,
  updateReshape,
  endReshape,
  destroy,
} = useDrawing(historyCanvasRef, previewCanvasRef, { sampleDesktop: sampleDesktopForMosaic })

const textFontSize = computed(() => textSizeForLineWidth(lineWidth.value))
const eraserCursorSize = computed(() => eraserCursorDiameter(lineWidth.value))
const textOutline = ref<TextOutlineStyle>(createDefaultTextOutline())
const colorTarget = ref<ColorTarget>('stroke')
const hasFillableSelection = computed(() => selectedActions.value.some((action) => isFillableTool(action.tool)))
const canEditFillColor = computed(
  () =>
    currentTool.value === 'pen' ||
    isFillableTool(currentTool.value) ||
    (currentTool.value === 'select' && hasFillableSelection.value),
)
let toolBeforeModifier: string | null = null
watch(
  [currentTool, canEditFillColor],
  ([tool, editable], [previous]) => {
    // Temporary tools hide the fill controls without changing the underlying target.
    if (rmbEraseGesture.active || toolBeforeModifier !== null) return
    // Only a held RMB eraser can still have a fill target when returning to the pen.
    const enteringPen = tool === 'pen' && previous !== 'pen' && previous !== 'eraser'
    if (!editable || enteringPen) colorTarget.value = 'stroke'
  },
  // Observe the modifier before restoreToolAfterStroke clears it.
  { flush: 'sync' },
)

const activeTextBoxColor = ref('#FF0000')
const activeTextBoxFontSize = ref(24)
/** Radians — keeps a rotated text editable in place. */
const activeTextBoxRotation = ref(0)
/** Free-form horizontal stretch and frame width of the text being edited. */
const activeTextBoxStretchX = ref(1)
const activeTextBoxWidth = ref(0)
const activeTextBoxInitialText = ref('')
const activeTextBoxOutline = ref<TextOutlineStyle>(createDefaultTextOutline())
const editingOriginalAction = shallowRef<DrawAction | null>(null)

function applyToolbarFromConfig(general?: AppConfig['general']) {
  const nextVisibility = resolveToolbarVisibility(general)
  toolbarVisibility.value = nextVisibility
  if (isToolbarPinned(nextVisibility)) {
    showToolbarPopup.value = false
    toolbarPanelDragging.value = false
    // The magnified view owns the screen; the zoom exit puts the panel back.
    if (sessionActive.value && !zoomActive.value && !zoomEntryPending.value) {
      void invoke('set_toolbar_visible', { visible: true })
    }
  } else if (sessionActive.value) {
    showToolbarPopup.value = false
    toolbarPanelDragging.value = false
    void invoke('set_toolbar_visible', { visible: false })
  }
}

async function ensureOverlayLayoutReady(): Promise<void> {
  if (overlayLayoutReady.value) return
  await scheduleOverlayResize()
}

async function openToolbarPopupAtPointer(): Promise<void> {
  await ensureOverlayLayoutReady()
  await seedPointerPosition()

  // Overlay client coords and the toolbar panel size are CSS px; placement is Tauri logical px.
  const cssToLogical = await resolveCssToLogicalRatio()
  const panelW = TOOLBAR_PANEL_WIDTH * cssToLogical
  const panelH = getToolbarPanelHeight() * cssToLogical
  const pointerX = lastPointerX * cssToLogical
  const pointerY = lastPointerY * cssToLogical
  let monitorBounds: MonitorLogicalBounds | null = null
  try {
    monitorBounds = await invoke<MonitorLogicalBounds | null>('get_overlay_monitor_logical_bounds')
  } catch {
    // non-fatal for positioning; still log client-side coords
  }
  // Esc or a canvas press can close the popup while positioning IPC is pending.
  if (!showToolbarPopup.value || toolbarPinned.value) return
  const { left, top } = toolbarPopupScreenPosition(pointerX, pointerY, panelW, panelH, monitorBounds, {
    width: window.innerWidth * cssToLogical,
    height: window.innerHeight * cssToLogical,
  })
  const anchorScreen = monitorBounds ? { x: monitorBounds.left + pointerX, y: monitorBounds.top + pointerY } : null
  logActionEvent('toolbar popup opened', {
    pointerClient: { x: lastPointerX, y: lastPointerY },
    pointerScreen: pointerScreenKnown ? { x: lastScreenX, y: lastScreenY } : null,
    anchorScreen,
    panel: { left, top, width: panelW, height: panelH },
    overlayViewport: { width: window.innerWidth, height: window.innerHeight },
    monitorBounds,
    devicePixelRatio: window.devicePixelRatio,
    cssToLogical,
  })
  await invoke('set_toolbar_popup', { visible: true, x: left, y: top, width: panelW, height: panelH })
}

async function setToolbarPopupVisible(visible: boolean) {
  if (toolbarPinned.value) return
  if (showToolbarPopup.value === visible) return
  showToolbarPopup.value = visible
  if (!visible) {
    toolbarPanelHovered.value = false
    toolbarPanelDragging.value = false
    await invoke('set_toolbar_popup', { visible: false, x: null, y: null })
    return
  }
  await openToolbarPopupAtPointer()
}

function toggleToolbarPopupVisible() {
  if (toolbarPinned.value) return
  void setToolbarPopupVisible(!showToolbarPopup.value)
}

function hideToolbarPopupForCanvasInteraction() {
  if (!toolbarPinned.value && showToolbarPopup.value) {
    void setToolbarPopupVisible(false)
  }
}

/**
 * Take the toolbar off the screen the zoom is about to freeze.
 *
 * A space popup only needs closing (it never comes back by itself); a pinned panel is
 * put back by [`restoreToolbarAfterZoom`] once the magnified view is gone.
 */
async function hideToolbarForZoom(): Promise<void> {
  if (toolbarHiddenForZoom) return
  toolbarHiddenForZoom = true
  // Nothing of ours is on screen: no need to create the toolbar window just to hide it.
  if (!toolbarPinned.value && !showToolbarPopup.value) return
  showToolbarPopup.value = false
  try {
    await invoke('set_toolbar_visible', { visible: false })
  } catch (error) {
    console.error('Failed to hide toolbar for zoom:', error)
  }
}

/** Bring a pinned toolbar back after the zoom ended while the session stays on screen. */
function restoreToolbarAfterZoom(): void {
  if (!toolbarHiddenForZoom) return
  // A zoom that is still up (or a capture that discarded only the pending entry) keeps
  // the panel away; the zoom exit / capture end that actually ends it restores it.
  if (zoomActive.value || zoomEntryPending.value) return
  toolbarHiddenForZoom = false
  if (toolbarPinned.value && sessionActive.value && !hideUiForCapture.value) {
    void invoke('set_toolbar_visible', { visible: true })
  }
}

async function toggleToolbarPin() {
  const nextVisibility: ToolbarVisibility = toolbarPinned.value ? 'space' : 'always'
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general) return
    cfg.general.toolbarVisibility = nextVisibility
    await invoke('save_general', { general: cfg.general })
    logActionEvent('toolbar pin toggled', { reason: 'toolbar', visibility: nextVisibility })
  } catch (error) {
    console.error('Failed to toggle toolbar pin:', error)
    logActionEvent('toolbar pin toggle failed', { reason: 'toolbar', error: String(error) }, 'error')
  }
}

async function syncOpenToolbarPopupWindow() {
  if (toolbarPinned.value || !showToolbarPopup.value || zoomActive.value || zoomEntryPending.value) return
  await openToolbarPopupAtPointer()
}

function applyDefaultEntryFromConfig(general?: AppConfig['general']) {
  defaultEntryMode.value = resolveDefaultEntryMode(general)
}

function applyWhiteboardBackgroundFromConfig(general?: AppConfig['general']) {
  whiteboardBackground.value = resolveWhiteboardBackground(general)
  whiteboardPattern.value = resolveWhiteboardPattern(general)
}

function applyEraserModeFromConfig(general?: AppConfig['general']) {
  setEraserMode(resolveEraserMode(general))
}

function applyLaserModeFromConfig(general?: AppConfig['general']) {
  setLaserMode(resolveLaserMode(general))
}

function applyPenCursorStyleFromConfig(general?: AppConfig['general']) {
  penCursorStyle.value = resolvePenCursorStyle(general)
}

function applyPenCursorRotationFromConfig(general?: AppConfig['general']) {
  penCursorRotation.value = resolvePenCursorRotation(general)
}

function applyCrosshairCursorStyleFromConfig(general?: AppConfig['general']) {
  crosshairCursorStyle.value = resolveCrosshairCursorStyle(general)
}

let selectionModeSaveTimer: ReturnType<typeof setTimeout> | null = null
let selectionModePendingSave = false
let selectionModeSaveGeneration = 0

function applySelectionModeFromConfig(general?: AppConfig['general']) {
  // A local toggle is waiting to be written; ignore an older config echo meanwhile.
  if (selectionModePendingSave) return
  setSelectionMode(resolveSelectionMode(general))
}
function applyCursorScaleFromConfig(general?: AppConfig['general']) {
  cursorScale.value = resolveCursorScale(general)
}

const autoRevertToPen = ref(false)

function applyAutoRevertToPenFromConfig(general?: AppConfig['general']) {
  autoRevertToPen.value = resolveAutoRevertToPen(general)
}

function applyInkTaperFromConfig(general?: AppConfig['general']) {
  setInkTaper(resolveInkTaper(general))
}

/**
 * Restore a real modifier-temp tool, or optionally snap one-shot shapes back to pen.
 * Abort paths pass `allowAutoRevert: false` so interrupted sticky shapes stay selected.
 */
function restoreToolAfterStroke(options?: { allowAutoRevert?: boolean }) {
  const next = toolAfterShapeStroke({
    autoRevertToPen: autoRevertToPen.value,
    toolBeforeModifier,
    currentTool: currentTool.value,
    allowAutoRevert: options?.allowAutoRevert !== false,
  })
  if (next !== null) currentTool.value = next
  toolBeforeModifier = null
}

function applyLineWidthsFromConfig(general?: AppConfig['general']) {
  setLineWidths(resolveLineWidths(general?.lineWidths))
}

let persistLineWidthsTimer: ReturnType<typeof setTimeout> | null = null

function schedulePersistLineWidths() {
  if (persistLineWidthsTimer !== null) clearTimeout(persistLineWidthsTimer)
  persistLineWidthsTimer = setTimeout(() => {
    persistLineWidthsTimer = null
    void persistLineWidths()
  }, 250)
}

/** Cancel debounce and persist immediately (exit drawing / unmount). */
function flushPersistLineWidths() {
  if (persistLineWidthsTimer === null) return
  clearTimeout(persistLineWidthsTimer)
  persistLineWidthsTimer = null
  void persistLineWidths()
}

async function persistLineWidths() {
  try {
    // Dedicated IPC patches only lineWidths under the Rust config lock —
    // avoids read-modify-write races with settings `save_general`.
    await invoke('save_line_widths', { lineWidths: toStoredLineWidths(lineWidths.value) })
  } catch (error) {
    console.error('Failed to save line widths:', error)
  }
}

function applyDrawingStyleFromConfig(general?: AppConfig['general']) {
  const style = resolveDrawingStyle(general)
  if (style.drawingColor) setColor(style.drawingColor)
  // Apply fill color before fill opacity: setShapeFillColor bumps 0 -> 0.25,
  // so calling setShapeFill second preserves an explicit 0 (outline-only) with a saved fill color.
  setShapeFillColor(style.shapeFillColor)
  setShapeFill(style.shapeFill)
}

let persistDrawingStyleTimer: ReturnType<typeof setTimeout> | null = null

function schedulePersistDrawingStyle() {
  if (persistDrawingStyleTimer !== null) clearTimeout(persistDrawingStyleTimer)
  persistDrawingStyleTimer = setTimeout(() => {
    persistDrawingStyleTimer = null
    void persistDrawingStyle()
  }, 250)
}

/** Cancel debounce and persist immediately (exit drawing / unmount). */
function flushPersistDrawingStyle() {
  if (persistDrawingStyleTimer === null) return
  clearTimeout(persistDrawingStyleTimer)
  persistDrawingStyleTimer = null
  void persistDrawingStyle()
}

async function persistDrawingStyle() {
  try {
    // Dedicated IPC patches only drawing style fields under the Rust config lock —
    // avoids read-modify-write races with settings `save_general`.
    await invoke('save_drawing_style', {
      drawingColor: currentColor.value,
      shapeFillColor: shapeFillColor.value,
      // Mosaic mode temporarily forces shapeFill to 1; leave the persisted opacity alone.
      shapeFill: shapeFillMode.value === 'mosaic' ? null : shapeFill.value,
    })
  } catch (error) {
    console.error('Failed to save drawing style:', error)
  }
}

function applyDefaultEntryOnActivate() {
  if (defaultEntryMode.value === 'whiteboard') {
    void enterWhiteboardMode({ fromDefaultEntry: true })
  } else {
    whiteboardMode.value = false
    void syncWhiteboardMode(false)
  }
}

async function syncWhiteboardMode(active: boolean) {
  try {
    await invoke('set_whiteboard_mode', { active })
  } catch (error) {
    console.error('Failed to sync whiteboard mode:', error)
  }
}

async function enterWhiteboardMode(options?: { fromDefaultEntry?: boolean }) {
  if (whiteboardMode.value) return
  await resumeDrawingFromToolbar()
  if (
    shouldClearWhiteboardOnEntry({
      whiteboardPreserveDrawings: whiteboardPreserveDrawings.value,
      preserveDrawings: preserveDrawings.value,
      fromDefaultEntry: options?.fromDefaultEntry ?? false,
      hasDrawings: canClear.value,
    })
  ) {
    hardReset()
    logActionEvent('canvas hard reset', { reason: 'whiteboard-entry' })
  }
  whiteboardMode.value = true
  // The board covers the desktop, so a mosaic armed earlier could never sample here and
  // would silently degrade to a solid block; drop the mode so the next M reads as new.
  setShapeFillMode('color')
  showQuickColors.value = false
  textBoxPos.value = null
  void syncWhiteboardMode(true)
  if (!options?.fromDefaultEntry) {
    currentTool.value = 'pen'
  }
  logSessionEvent('whiteboard entered', {
    fromDefaultEntry: options?.fromDefaultEntry ?? false,
  })
  showTip(t('overlay.whiteboardReady'))
}

function exitWhiteboardMode() {
  if (!whiteboardMode.value) return
  whiteboardMode.value = false
  void syncWhiteboardMode(false)
  showQuickColors.value = false
  textBoxPos.value = null
  if (!whiteboardPreserveDrawings.value) {
    hardReset()
    logActionEvent('canvas hard reset', { reason: 'whiteboard-exit' })
  }
  logSessionEvent('whiteboard exited')
  showTip(t('overlay.whiteboardExit'))
}

const hoveredActionInfo = shallowRef<{ action: DrawAction; index: number } | null>(null)
// Multi-selection: reveal only the member under the pointer, instead of every member.
// Watch the object (not just the action): every hover pass mirrors what is painted.
watch(hoveredActionInfo, (info) => setSelectionHover(info?.action ?? null))
/** Select tool: pointer is inside a selected action's bbox (drag-from-frame). */
const pointerOverSelectionBbox = ref(false)
/** Select tool: pointer over a reshape handle (endpoint / corner). */
const pointerOverReshapeHandle = ref(false)
const reshapeHandleCursor = ref('default')
const isMoving = ref(false)
const isReshaping = ref(false)
/** Handle that started the current reshape; only meaningful while isReshaping. */
const reshapeHandleId = ref<ReshapeHandleId | null>(null)
const dragMode = ref<DragMode>('off')
const penCursorStyle = ref<PenCursorStyle>('pen')
const penCursorRotation = ref(DEFAULT_PEN_CURSOR_ROTATION)
const crosshairCursorStyle = ref<CrosshairCursorStyle>('crosshair')
/** Settings: full-screen dashed guides through the pointer (see utils/guideLines). */
const guideLinesEnabled = ref(false)
const cursorScale = ref<CursorScalePercent>(100)
const pointerModDown = ref(false)
const preserveDrawings = ref(false)
const whiteboardPreserveDrawings = ref(true)
let hoverRafId: number | null = null
let isDragging = false
let isMarqueeSelecting = false
let marqueeAdditive = false
/** This marquee gesture is a free-form lasso instead of a corner-to-corner rectangle. */
let marqueeLasso = false
let lassoPoints: Point[] = []
/** Throttle the live hit preview to one exact scan per animation frame. */
let lassoHitRafId: number | null = null
/** Selection before a plain blank-area marquee, so a no-move click can be undone. */
let selectionBeforeMarquee: DrawAction[] = []
let marqueeStartX = 0
let marqueeStartY = 0
let dragStartX = 0
let dragStartY = 0
let capturedPointerId: number | null = null
// Only the latest press may resume once the viewport has settled.
let pendingPress: { pointerId: number; button: number; released: boolean } | null = null
/** Suppress Control+click context menu after Control+drag (macOS maps ctrl+click to right-click). */
let pointerDownClient: { x: number; y: number } | null = null
let pointerMovedSinceDown = false
const CONTEXT_MENU_DRAG_THRESHOLD_PX = 5
let lastPointerX = 0
let lastPointerY = 0
let lastScreenX = 0
let lastScreenY = 0
let pointerScreenKnown = false
/** Gate custom SVG cursor until OS pointer is seeded (avoids flash at 0,0). */
const customCursorPositionReady = ref(true)

watch(currentTool, (tool, prev) => {
  if (prev === 'select' && tool !== 'select') {
    setSelectionHover(null)
    // RMB hold-erase temporarily swaps to eraser: gestures already cancelled in
    // onRmbPointerDown; keep selectedActions for when select is restored.
    if (rmbEraseGesture.active) return
    cancelSelectGestures()
    clearSelection()
    clearSelectionHover()
  }
})

function cancelLassoHitPreview() {
  if (lassoHitRafId !== null) {
    cancelAnimationFrame(lassoHitRafId)
    lassoHitRafId = null
  }
}

/**
 * Preview hits on the next animation frame with the same exact scan used on release,
 * so what the user sees highlighted is always what they will get on pointer-up.
 */
function scheduleLassoHitPreview() {
  if (lassoHitRafId !== null) return
  lassoHitRafId = requestAnimationFrame(() => {
    lassoHitRafId = null
    if (!marqueeLasso || !isMarqueeSelecting) return
    setLassoHits(lassoPoints.length >= 3 ? findActionsInLasso(lassoPoints) : [])
  })
}

function cancelMarqueeSelection() {
  if (isMarqueeSelecting) {
    isMarqueeSelecting = false
    // A replacement marquee clears selection on press. Cancellation is not an edit.
    if (!marqueeAdditive) setSelection(selectionBeforeMarquee)
  }
  cancelLassoHitPreview()
  marqueeLasso = false
  lassoPoints = []
  selectionBeforeMarquee = []
  setMarqueeRect(null)
  setLassoPath(null)
  setLassoHits([])
}

function clearSelectionHover() {
  pointerOverSelectionBbox.value = false
  pointerOverReshapeHandle.value = false
  reshapeHandleCursor.value = 'default'
}

function cancelSelectGestures() {
  let cancelled = false
  if (isReshaping.value || isDragging) {
    isReshaping.value = false
    isDragging = false
    isMoving.value = false
    cancelDrag()
    cancelled = true
  }
  if (isMarqueeSelecting) {
    cancelMarqueeSelection()
    cancelled = true
  }
  return cancelled
}

/** macOS transparent overlay may not receive pointermove until click — poll OS cursor via Rust. */
let macPointerPollRafId: number | null = null
let macPointerPollBusy = false

function stopMacPointerPoll() {
  if (macPointerPollRafId !== null) {
    cancelAnimationFrame(macPointerPollRafId)
    macPointerPollRafId = null
  }
}

function scheduleMacPointerPollFrame() {
  if (macPointerPollRafId !== null) return
  macPointerPollRafId = requestAnimationFrame(() => {
    macPointerPollRafId = null
    void runMacPointerPollTick()
  })
}

async function runMacPointerPollTick() {
  if (!isMacOS() || !active.value || penetrationMode.value) return
  if (!macPointerPollBusy) {
    macPointerPollBusy = true
    try {
      const pos = await invoke<{
        x: number
        y: number
        screenX: number
        screenY: number
      } | null>('get_overlay_pointer_position')
      if (pos && active.value && !penetrationMode.value) {
        lastPointerX = pos.x
        lastPointerY = pos.y
        lastScreenX = pos.screenX
        lastScreenY = pos.screenY
        pointerScreenKnown = true
        mousePos.value = { x: pos.x, y: pos.y }
        if (!toolbarPanelDragging.value) {
          try {
            toolbarPanelHovered.value = await invoke<boolean>('is_pointer_over_toolbar_panel')
          } catch {
            // keep previous hover state
          }
        }
        if (!toolbarPanelHovered.value && !toolbarPanelDragging.value) {
          updateCursorEl(pos.x, pos.y)
        }
      }
    } catch {
      // ignore transient IPC failures
    } finally {
      macPointerPollBusy = false
    }
  }
  if (active.value && !penetrationMode.value) {
    scheduleMacPointerPollFrame()
  }
}

function startMacPointerPoll() {
  if (!isMacOS()) return
  scheduleMacPointerPollFrame()
}

async function seedPointerPosition() {
  try {
    const pos = await invoke<{
      x: number
      y: number
      screenX: number
      screenY: number
    } | null>('get_overlay_pointer_position')
    if (!pos) return
    // Backend reports Tauri logical px; overlay client coords are CSS px.
    const cssToLogical = await resolveCssToLogicalRatio()
    const x = pos.x / cssToLogical
    const y = pos.y / cssToLogical
    lastPointerX = x
    lastPointerY = y
    lastScreenX = pos.screenX
    lastScreenY = pos.screenY
    pointerScreenKnown = true
    mousePos.value = { x, y }
  } catch (error) {
    console.error('Failed to seed pointer position:', error)
  }
}

function onGlobalPointerUp(e: PointerEvent) {
  if (e.pointerId !== capturedPointerId && e.pointerId !== pendingPress?.pointerId) return
  onPointerUp(e)
}

function onGlobalPointerMove(e: PointerEvent) {
  // A real overlay event proves the pointer returned, even if a pin was
  // destroyed without sending leave. An OS cursor poll does not prove that.
  if (hoveredPin.value !== null) hoveredPin.value = null
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  lastScreenX = e.screenX
  lastScreenY = e.screenY
  pointerScreenKnown = true
  // Cross-window: leaving the toolbar webview may not fire pointerleave; clear stale
  // hover so the custom pen cursor is not suppressed while drawing on the overlay.
  if (!isMacOS() && active.value && !penetrationMode.value && toolbarPanelHovered.value) {
    toolbarPanelHovered.value = false
  }
  if (isMacOS()) return
  // Events targeting previewCanvas already updated the cursor in onPointerMove; avoid
  // duplicate style writes on every raw pointer sample during drawing.
  if (
    e.target !== previewCanvasRef.value &&
    active.value &&
    !penetrationMode.value &&
    !toolbarPanelHovered.value &&
    !toolbarPanelDragging.value
  ) {
    updateCursorEl(e.clientX, e.clientY)
  }
}

watch(
  () => [active.value, penetrationMode.value] as const,
  ([isDrawing, isPenetrating]) => {
    if (!isMacOS()) return
    if (isDrawing && !isPenetrating) {
      startMacPointerPoll()
    } else {
      stopMacPointerPoll()
    }
  },
  { immediate: true },
)

watch(
  sessionActive,
  (isLive) => {
    if (isLive) {
      window.addEventListener('pointermove', onGlobalPointerMove, { passive: true })
      window.addEventListener('pointerup', onGlobalPointerUp)
      window.addEventListener('pointercancel', onGlobalPointerUp)
    } else {
      window.removeEventListener('pointermove', onGlobalPointerMove)
      window.removeEventListener('pointerup', onGlobalPointerUp)
      window.removeEventListener('pointercancel', onGlobalPointerUp)
    }
  },
  { immediate: true },
)

// Cap total canvas bitmap pixels to keep drawImage / clearRect fast on
// high-resolution displays with low scale factors (e.g. 4K @ 150% → 2560×1440
// CSS viewport, 8.3M bitmap pixels). The budget is set so that typical laptop
// displays (e.g. 2880×1800 @ 200%) are unaffected.
const MAX_CANVAS_PIXELS = 9_000_000

function getEffectiveDpr(): number {
  const rawDpr = window.devicePixelRatio || 1
  const cssW = window.innerWidth
  const cssH = window.innerHeight
  const rawPixels = cssW * rawDpr * cssH * rawDpr
  if (rawPixels <= MAX_CANVAS_PIXELS) return rawDpr
  return Math.max(1, Math.sqrt(MAX_CANVAS_PIXELS / (cssW * cssH)))
}

function overlayCanvasLayoutSize(): { bitmapW: number; bitmapH: number; cssW: string; cssH: string } | null {
  if (window.innerWidth <= 0 || window.innerHeight <= 0) return null
  const dpr = getEffectiveDpr()
  return {
    bitmapW: Math.round(window.innerWidth * dpr),
    bitmapH: Math.round(window.innerHeight * dpr),
    cssW: window.innerWidth + 'px',
    cssH: window.innerHeight + 'px',
  }
}

function overlayCanvasMatchesLayout(): boolean {
  const historyCanvas = historyCanvasRef.value
  const previewCanvas = previewCanvasRef.value
  const next = overlayCanvasLayoutSize()
  if (!historyCanvas || !previewCanvas || !next) return false
  return [historyCanvas, previewCanvas].every(
    (canvas) =>
      canvas.width === next.bitmapW &&
      canvas.height === next.bitmapH &&
      canvas.style.width === next.cssW &&
      canvas.style.height === next.cssH,
  )
}

function resizeCanvas() {
  const historyCanvas = historyCanvasRef.value
  const previewCanvas = previewCanvasRef.value
  const next = overlayCanvasLayoutSize()
  if (!historyCanvas || !previewCanvas || !next) return

  let bitmapChanged = false
  let cssChanged = false
  for (const canvas of [historyCanvas, previewCanvas]) {
    if (canvas.width !== next.bitmapW || canvas.height !== next.bitmapH) {
      canvas.width = next.bitmapW
      canvas.height = next.bitmapH
      bitmapChanged = true
    }
    if (canvas.style.width !== next.cssW || canvas.style.height !== next.cssH) {
      canvas.style.width = next.cssW
      canvas.style.height = next.cssH
      cssChanged = true
    }
  }

  const dpr = getEffectiveDpr()
  const surface = overlaySurface.value
  if (surface?.width !== next.bitmapW || surface.height !== next.bitmapH || surface.dpr !== dpr) {
    overlaySurface.value = { width: next.bitmapW, height: next.bitmapH, dpr }
  }

  // Re-assigning canvas.width to the same value still clears the bitmap in Chromium.
  // Skip that when a deferred geometry pulse did not actually change layout.
  if (bitmapChanged || cssChanged) redrawAll()
}

/** False while overlay canvas is catching up after a monitor move / DPI change. */
const overlayLayoutReady = ref(false)

// Ink is anchored to the top-left corner, the grid to the centre of the screen. While the
// scene holds ink the grid keeps the origin it had when the ink appeared, so another screen
// size cannot slide the dots under drawings lined up with them. Cleared or undone ink can
// still come back through undo / redo and must find the dots where it left them, so the grid
// only centres again once the scene is empty and nothing can restore it.
watch([canClear, canUndo, canRedo, overlaySurface, zoomActive], ([hasInk, undoable, redoable, surface, zooming]) => {
  // Static zoom stashes the scene; the real one, and the origin it pinned, come back after it.
  if (zooming) return
  if (!hasInk && !undoable && !redoable) boardGridOrigin.value = null
  else if (hasInk && !boardGridOrigin.value && surface) boardGridOrigin.value = whiteboardGridOrigin(surface)
})

/** Long enough to stay out of the way of the whiteboard entry paint and the first strokes. */
const BOARD_BAKE_DELAY_MS = 250
let boardBakeTimer: ReturnType<typeof setTimeout> | null = null

// Bake the dotted board while the user is idle on it, so Alt+S does not rasterise the
// dot grid inside Rust's ink wait. Leaving the board (or going plain) frees the bake.
// The bake is sized to the canvas, so every settled resize / DPI change re-arms it.
// It blocks the main thread for a moment, so a stroke in progress postpones it to its end.
watch([whiteboardMode, whiteboardBoardFill, overlayLayoutReady, isDrawing], ([onBoard, fill, layoutReady, drawing]) => {
  if (boardBakeTimer !== null) {
    clearTimeout(boardBakeTimer)
    boardBakeTimer = null
  }
  if (!onBoard || !fill.dotColor) {
    prepareExportBackground(null)
    return
  }
  // Mid-resize the canvas still has its old size; wait for the layout to settle.
  if (!layoutReady || drawing) return
  boardBakeTimer = setTimeout(() => {
    boardBakeTimer = null
    if (whiteboardMode.value && overlayLayoutReady.value) prepareExportBackground(whiteboardBoardFill.value)
  }, BOARD_BAKE_DELAY_MS)
})
let overlayResizeGeneration = 0
let overlayResizeInFlight: Promise<void> | null = null

/** Wait for Win32/WebView2 to finish DPI relayout after a monitor move. */
function afterLayoutFrames(frameCount = 2): Promise<void> {
  return new Promise((resolve) => {
    const step = (remaining: number) => {
      if (remaining <= 0) {
        resolve()
        return
      }
      let settled = false
      const next = () => {
        if (settled) return
        settled = true
        step(remaining - 1)
      }
      requestAnimationFrame(next)
      // Hidden overlay webviews throttle rAF; keep activation from stalling.
      window.setTimeout(next, 32)
    }
    step(frameCount)
  })
}

function viewportLayoutKey(): string {
  return `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio || 1}`
}

/** Layout key from the last hidden session — reject early "stable" samples after cross-monitor activate. */
let staleViewportKey: string | null = null

/**
 * Wait until CSS viewport + DPR stop changing (WebView2 per-monitor DPI catch-up).
 * @returns true when the viewport held steady for `neededStable` samples.
 */
async function waitForStableViewport(): Promise<boolean> {
  const maxFrames = isMacOS() ? 4 : 16
  const neededStable = isMacOS() ? 1 : 3
  // Reject a few samples of the previous monitor size; keep this short so same-monitor
  // reactivation (common path) does not add ~200ms before strokes are allowed.
  const allowStaleAfterSamples = isMacOS() ? 0 : 3
  let state = { last: '', stable: 0 }
  for (let i = 0; i < maxFrames; i++) {
    await afterLayoutFrames(1)
    if (window.innerWidth <= 0) {
      state = { last: '', stable: 0 }
      continue
    }
    const key = viewportLayoutKey()
    const next = noteStableViewportSample(key, state, {
      neededStable,
      staleKey: staleViewportKey,
      sampleIndex: i,
      allowStaleAfterSamples,
    })
    state = { last: next.last, stable: next.stable }
    if (staleViewportKey && key !== staleViewportKey) {
      staleViewportKey = null
    }
    if (next.accepted) return true
  }
  return false
}

/**
 * Resize overlay canvases after Win32/WebView2 geometry settles.
 *
 * Backend emits `overlay-geometry-changed` (immediate + 50ms + 200ms) so DPI can
 * catch up. Always bump the generation so an in-flight pass re-runs instead of
 * swallowing a deferred notify — otherwise we mark ready with a stale size,
 * which shows up as a black opaque overlay and stroke jump on mouse-up.
 *
 * Every caller awaits until `overlayLayoutReady` is true for the latest generation.
 */
async function scheduleOverlayResize(): Promise<void> {
  overlayLayoutReady.value = false
  overlayResizeGeneration += 1

  if (!overlayResizeInFlight) {
    overlayResizeInFlight = (async () => {
      try {
        let unsettledPasses = 0
        while (true) {
          const generation = overlayResizeGeneration
          const settled = await waitForStableViewport()
          if (generation !== overlayResizeGeneration) continue
          resizeCanvas()

          if (!isMacOS()) {
            await afterLayoutFrames(2)
            if (generation !== overlayResizeGeneration) continue
            resizeCanvas()
          }

          watchDpr()
          if (generation !== overlayResizeGeneration) continue

          // If DPI never settled, avoid marking ready on a mismatched canvas; retry once.
          if (!settled && !overlayCanvasMatchesLayout() && unsettledPasses < 1) {
            unsettledPasses += 1
            continue
          }

          overlayLayoutReady.value = true
          return
        }
      } finally {
        overlayResizeInFlight = null
      }
    })()
  }

  await overlayResizeInFlight

  // A concurrent schedule may have flipped ready back to false after this pass
  // finished; keep waiting so activate / pointer-down never proceed on a stale layout.
  if (!overlayLayoutReady.value) {
    await scheduleOverlayResize()
  }
}

let resizeTimer: ReturnType<typeof setTimeout> | null = null
let dprMediaQuery: MediaQueryList | null = null

function debouncedResize() {
  if (resizeTimer) clearTimeout(resizeTimer)
  // Route through scheduleOverlayResize so DPI/size changes share the same
  // generation + layout-ready gate as activate / geometry-changed (avoids mid-stroke
  // bare resizeCanvas racing preview→history commit).
  resizeTimer = setTimeout(() => {
    void scheduleOverlayResize()
  }, 100)
}

function watchDpr() {
  dprMediaQuery?.removeEventListener('change', onDprChange)
  dprMediaQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
  dprMediaQuery.addEventListener('change', onDprChange)
}

function onDprChange() {
  debouncedResize()
  watchDpr()
}

function commitCurrentTextBox(cancel = false) {
  if (textBoxRef.value && textBoxPos.value) {
    if (cancel && editingOriginalAction.value) {
      // Cancel edit: restore the original text action
      const a = editingOriginalAction.value
      addTextAction(
        a.text!,
        a.points[0].x,
        a.points[0].y,
        0,
        a.fontSize!,
        a.color,
        normalizeTextOutline(a.textOutline),
        a.rotation,
        a.stretchX,
      )
    } else if (!cancel) {
      const text = textBoxRef.value.getText()
      const actualFs = textBoxRef.value.getFontSize()
      if (text.trim()) {
        addTextAction(
          text,
          textBoxPos.value.x,
          textBoxPos.value.y,
          0,
          actualFs,
          activeTextBoxColor.value,
          activeTextBoxOutline.value,
          activeTextBoxRotation.value,
          activeTextBoxStretchX.value,
        )
      }
    }
    textBoxPos.value = null
    activeTextBoxRotation.value = 0
    activeTextBoxStretchX.value = 1
    activeTextBoxWidth.value = 0
    editingOriginalAction.value = null
    resetTextRmbDoubleClick()
  }
}

function applyDragModeFromConfig(general?: AppConfig['general']) {
  dragMode.value = resolveDragMode(general)
}

function canStartElementDrag(e: PointerEvent): boolean {
  if (currentTool.value === 'eraser' || currentTool.value === 'select') return false
  return canStartElementDragGate({
    dragMode: dragMode.value,
    hasHoveredElement: !!hoveredActionInfo.value,
    modifierDown: modDown(e),
  })
}

function wantsHoverHitTest(): boolean {
  return isDragEnabled(dragMode.value) || currentTool.value === 'select'
}

function beginMarqueeSelection(clientX: number, clientY: number, additive: boolean) {
  if (hoverRafId !== null) {
    cancelAnimationFrame(hoverRafId)
    hoverRafId = null
  }
  hoveredActionInfo.value = null
  clearSelectionHover()
  selectionBeforeMarquee = [...selectedActions.value]
  isMarqueeSelecting = true
  marqueeAdditive = additive
  marqueeLasso = selectionMode.value === 'lasso'
  marqueeStartX = clientX
  marqueeStartY = clientY
  cancelLassoHitPreview()
  if (marqueeLasso) {
    lassoPoints = [{ x: clientX, y: clientY }]
    setMarqueeRect(null)
    setLassoPath(lassoPoints)
    setLassoHits([])
  } else {
    lassoPoints = []
    setLassoPath(null)
    setLassoHits([])
    setMarqueeRect({ x1: clientX, y1: clientY, x2: clientX, y2: clientY })
  }
}

/** Append a lasso sample, thinning samples closer than 2px to keep the outline smooth. */
function appendLassoPoint(clientX: number, clientY: number) {
  if (!marqueeLasso || !isMarqueeSelecting) return
  const last = lassoPoints[lassoPoints.length - 1]
  if (last) {
    const dx = clientX - last.x
    const dy = clientY - last.y
    if (dx * dx + dy * dy < 4) return
  }
  lassoPoints.push({ x: clientX, y: clientY })
  setLassoPath(lassoPoints)
  // Exact scan once per frame: same hit test as release, so no stale or missing frames.
  scheduleLassoHitPreview()
}

function finishMarqueeSelection(clientX: number, clientY: number) {
  const rect = {
    x1: marqueeStartX,
    y1: marqueeStartY,
    x2: clientX,
    y2: clientY,
  }
  const dx = clientX - marqueeStartX
  const dy = clientY - marqueeStartY
  let moved = dx * dx + dy * dy > CONTEXT_MENU_DRAG_THRESHOLD_PX * CONTEXT_MENU_DRAG_THRESHOLD_PX
  const selectionBefore = selectionBeforeMarquee
  selectionBeforeMarquee = []

  if (marqueeLasso) {
    appendLassoPoint(clientX, clientY)
    // A lasso that comes back over itself can have both endpoints at the start; measure
    // its spread instead of its start→end distance.
    if (!moved && lassoPoints.length > 0) {
      let minX = lassoPoints[0].x
      let minY = lassoPoints[0].y
      let maxX = minX
      let maxY = minY
      for (const point of lassoPoints) {
        if (point.x < minX) minX = point.x
        if (point.y < minY) minY = point.y
        if (point.x > maxX) maxX = point.x
        if (point.y > maxY) maxY = point.y
      }
      moved = maxX - minX > CONTEXT_MENU_DRAG_THRESHOLD_PX || maxY - minY > CONTEXT_MENU_DRAG_THRESHOLD_PX
    }
  }

  const points = lassoPoints
  const useLasso = marqueeLasso
  cancelLassoHitPreview()
  isMarqueeSelecting = false
  marqueeLasso = false
  lassoPoints = []
  setMarqueeRect(null)
  setLassoPath(null)
  setLassoHits([])

  if (!moved) {
    if (!marqueeAdditive) {
      setSelection([])
      // A plain blank click is a pure deselection — make it undoable on its own.
      pushSelectionUndo(selectionBefore)
    }
    return
  }

  const hits = useLasso ? findActionsInLasso(points) : findActionsInRect(rect)
  if (marqueeAdditive) {
    // setSelection deduplicates while preserving the original selection order.
    setSelection([...selectedActions.value, ...hits])
    // Shift + marquee adds to the selection — also an undoable selection step.
    pushSelectionUndo(selectionBefore)
  } else {
    setSelection(hits)
    // A marquee replaces the selection (possibly with nothing).
    pushSelectionUndo(selectionBefore)
  }
}

function onDoubleClick(e: MouseEvent) {
  if (zoomEntryPending.value) return
  if (e.button !== 0) return
  if (penetrationMode.value || showQuickColors.value) return

  const pos = { x: e.clientX, y: e.clientY }
  const clickedActionInfo = findActionAt(pos)

  if (clickedActionInfo && clickedActionInfo.action.tool === 'text') {
    hideToolbarPopupForCanvasInteraction()
    if (textBoxPos.value) {
      commitCurrentTextBox()
    }

    const { action, index } = clickedActionInfo
    editingOriginalAction.value = action
    removeAction(index)

    activeTextBoxColor.value = action.color
    activeTextBoxFontSize.value = action.fontSize ?? 24
    activeTextBoxRotation.value = action.rotation ?? 0
    activeTextBoxStretchX.value = action.stretchX ?? 1
    activeTextBoxWidth.value = action.textWidth ?? 0
    activeTextBoxInitialText.value = action.text ?? ''
    activeTextBoxOutline.value = normalizeTextOutline(action.textOutline)
    textOutline.value = normalizeTextOutline(action.textOutline)

    currentTool.value = 'text'

    nextTick(() => {
      textBoxPos.value = { x: action.points[0].x, y: action.points[0].y }
    })
  } else if (currentTool.value === 'text') {
    // In text mode, double-click on empty area to create new text
    hideToolbarPopupForCanvasInteraction()
    if (textBoxPos.value) {
      commitCurrentTextBox()
    }
    activeTextBoxColor.value = currentColor.value
    activeTextBoxFontSize.value = textFontSize.value
    activeTextBoxRotation.value = 0
    activeTextBoxStretchX.value = 1
    activeTextBoxWidth.value = 0
    activeTextBoxInitialText.value = ''
    activeTextBoxOutline.value = normalizeTextOutline(textOutline.value)
    nextTick(() => {
      textBoxPos.value = pos
    })
  }
}

async function ensureToolbarAboveOverlay() {
  try {
    await invoke('raise_toolbar')
  } catch (error) {
    console.error('Failed to raise toolbar above overlay:', error)
  }
}

function capturePointer(e: PointerEvent) {
  previewCanvasRef.value?.setPointerCapture(e.pointerId)
  capturedPointerId = e.pointerId
}

function releaseCapturedPointer() {
  if (capturedPointerId === null || !previewCanvasRef.value) return
  try {
    previewCanvasRef.value.releasePointerCapture(capturedPointerId)
  } catch {
    // pointer already released
  }
  capturedPointerId = null
}

/**
 * Prefer high-frequency pen samples via pointerrawupdate when supported.
 * WebKit/WKWebView (macOS Tauri) does not implement it — never gate pointermove
 * on raw updates unless the event is actually available, or pen strokes stall.
 */
const supportsPointerRawUpdate = typeof window !== 'undefined' && 'onpointerrawupdate' in window

let penRawUpdatesActive = false

function pointerSample(e: PointerEvent): InputPointLike {
  // 毛笔字宽度按相邻采样间隔 / 事件时间差算速度，回退路径也必须带上事件时间戳。
  return { x: e.clientX, y: e.clientY, pressure: normalizePressure(e.pressure), timeStamp: e.timeStamp }
}

function ingestDrawingPointer(e: PointerEvent) {
  if (!isDrawing.value) return
  const isPerfect = snapLineModifierDown(e)
  const coalesced = e.getCoalescedEvents?.()
  if (coalesced && coalesced.length > 0) {
    drawBatch(coalesced, isPerfect)
  } else {
    draw(pointerSample(e), isPerfect)
  }
}

/** Hover after lift: no buttons and no pressure. Right-button erase holds a button of its own. */
function isPenLiftWhileDrawing(e: PointerEvent): boolean {
  if (rmbEraseGesture.active) return false
  return isAirPenSample(e)
}

function onPointerRawUpdate(e: Event) {
  if (!(e instanceof PointerEvent)) return
  if (!penRawUpdatesActive || !isDrawing.value) return
  if (capturedPointerId !== null && e.pointerId !== capturedPointerId) return
  if (isPenLiftWhileDrawing(e)) {
    finishDrawingStroke(e, false)
    return
  }
  ingestDrawingPointer(e)
}

function startPenRawUpdates(e: PointerEvent) {
  if (!supportsPointerRawUpdate || e.pointerType !== 'pen' || penRawUpdatesActive) return
  penRawUpdatesActive = true
  window.addEventListener('pointerrawupdate', onPointerRawUpdate)
}

function stopPenRawUpdates() {
  if (!penRawUpdatesActive) return
  penRawUpdatesActive = false
  window.removeEventListener('pointerrawupdate', onPointerRawUpdate)
}

function resetPointerGestureState() {
  pointerDownClient = null
  pointerMovedSinceDown = false
}

function finishActivePointerInteraction() {
  pendingPress = null
  const wasTemporaryErase = rmbEraseGesture.active
  if (hoverRafId !== null) {
    cancelAnimationFrame(hoverRafId)
    hoverRafId = null
  }
  resetRmbEraseGesture()
  releaseCapturedPointer()
  if (isDragging) {
    const wasReshaping = isReshaping.value
    isDragging = false
    isReshaping.value = false
    isMoving.value = false
    if (wasReshaping) {
      endReshape()
    } else {
      endDrag()
    }
  } else if (isMarqueeSelecting) {
    cancelMarqueeSelection()
  } else if (isDrawing.value) {
    endDraw()
    restoreToolAfterStroke({ allowAutoRevert: !wasTemporaryErase })
  }
  stopPenRawUpdates()
  hoveredActionInfo.value = null
  clearSelectionHover()
  pointerModDown.value = false
  markPointerInteractionEnded()
  resetPointerGestureState()
}

async function pickScreenColorAt(clientX: number, clientY: number) {
  const target = eyedropperTarget.value
  if (!target) return
  eyedropperTarget.value = null
  const x = Math.max(0, Math.round(clientX - 2))
  const y = Math.max(0, Math.round(clientY - 2))
  const canvas = await sampleDesktopRegion({ x, y, width: 5, height: 5 })
  if (!canvas) {
    showTip(t('panel.eyedropperFailed'))
    return
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    showTip(t('panel.eyedropperFailed'))
    return
  }
  const cx = Math.min(canvas.width - 1, Math.max(0, Math.floor(canvas.width / 2)))
  const cy = Math.min(canvas.height - 1, Math.max(0, Math.floor(canvas.height / 2)))
  let hex: string
  try {
    const data = ctx.getImageData(cx, cy, 1, 1).data
    hex = rgbToHex({ r: data[0], g: data[1], b: data[2] })
  } catch {
    showTip(t('panel.eyedropperFailed'))
    return
  }
  if (target === 'fill') {
    if (!isDrawing.value && setSelectedFillColor(hex)) {
      showShapeFillColorTip(hex)
      schedulePersistDrawingStyle()
      return
    }
    setShapeFillColor(hex)
    showShapeFillColorTip(hex)
    schedulePersistDrawingStyle()
    return
  }
  setSelectedColor(hex)
  currentColor.value = hex
  showColorTip(hex)
  schedulePersistDrawingStyle()
}

async function onPointerDown(e: PointerEvent) {
  // The zoom shortcut is still swapping the scene: ignore presses that would land on
  // the outgoing canvas and then be swallowed into the stashed pre-zoom scene.
  if (zoomEntryPending.value) return
  if (eyedropperTarget.value) {
    if (e.button === 2) {
      e.preventDefault()
      eyedropperTarget.value = null
      return
    }
    if (e.button === 0) {
      e.preventDefault()
      await pickScreenColorAt(e.clientX, e.clientY)
    }
    return
  }
  if (e.button !== 0 && e.button !== 2) return
  if (!active.value || penetrationMode.value || showQuickColors.value) return
  if (e.button === 2 && (rmbEraseGesture.active || textBoxPos.value)) return

  if (e.button === 0) invalidateCopyModifierForPointerInteraction()
  pendingPress = null
  let released = false
  if (!overlayLayoutReady.value) {
    const press = { pointerId: e.pointerId, button: e.button, released: false }
    pendingPress = press
    await scheduleOverlayResize()
    // The original event's buttons are a snapshot, not the current button state.
    if (pendingPress !== press) return
    pendingPress = null
    if (!active.value || penetrationMode.value || showQuickColors.value || zoomEntryPending.value) {
      markPointerInteractionEnded()
      return
    }
    released = press.released
    if (released && (e.button === 2 || currentTool.value === 'select' || canStartElementDrag(e))) return
  }
  if (e.button === 2) {
    onRmbPointerDown(e)
    return
  }

  pointerDownClient = released ? null : { x: e.clientX, y: e.clientY }
  pointerMovedSinceDown = false

  lastPointerX = e.clientX
  lastPointerY = e.clientY

  if (textBoxPos.value) {
    hideToolbarPopupForCanvasInteraction()
    commitCurrentTextBox()
    return
  }

  // Never regain capture after a quick tap ended during layout.
  if (
    !released &&
    (currentTool.value === 'select' ||
      canStartElementDrag(e) ||
      (currentTool.value !== 'text' && currentTool.value !== 'stamp'))
  ) {
    capturePointer(e)
  }

  // Keep a pinned toolbar (or an un-dismissed text-mode popup) above the overlay without
  // blocking stroke start on IPC. Other tools immediately dismiss the space popup below.
  if (toolbarPinned.value || (showToolbarPopup.value && currentTool.value === 'text')) {
    void ensureToolbarAboveOverlay()
  }

  // Select tool: click/marquee select, reshape handles, drag selected group (ignores dragMode).
  // Priority: reshape handle → stroke/bbox drag → marquee.
  if (currentTool.value === 'select') {
    hideToolbarPopupForCanvasInteraction()
    const pos = { x: e.clientX, y: e.clientY }
    // Always hit-test at down position — hoveredActionInfo can be a frame stale after await.
    // Handle hit wins over Shift multi-select so Shift+drag-handle can constrain from the start.
    const groupHandle = findGroupReshapeHandleAt(pos)
    if (groupHandle) {
      isReshaping.value = true
      isDragging = true
      dragStartX = e.clientX
      dragStartY = e.clientY
      isMoving.value = true
      reshapeHandleCursor.value = groupHandle.cursor
      reshapeHandleId.value = groupHandle.id
      beginGroupReshape(groupHandle.id, pos)
      updateReshape({ x: e.clientX, y: e.clientY }, e.shiftKey, e.altKey)
      return
    }

    const reshapeHandle = findReshapeHandleAt(pos)
    if (reshapeHandle && selectedActions.value.length === 1) {
      const action = selectedActions.value[0]
      isReshaping.value = true
      isDragging = true
      dragStartX = e.clientX
      dragStartY = e.clientY
      isMoving.value = true
      reshapeHandleCursor.value = reshapeHandle.cursor
      reshapeHandleId.value = reshapeHandle.id
      beginReshape(action, reshapeHandle.id, pos)
      updateReshape({ x: e.clientX, y: e.clientY }, e.shiftKey, e.altKey)
      return
    }

    const strokeHit = findActionAt(pos)
    const selectedBboxHit = findSelectedActionAt(pos)

    if (e.shiftKey) {
      if (strokeHit) {
        const selectionBefore = [...selectedActions.value]
        toggleInSelection(strokeHit.action)
        pushSelectionUndo(selectionBefore)
        return
      }
      // Deselect by clicking anywhere in a selected action's bbox (not only the stroke).
      if (selectedBboxHit) {
        const selectionBefore = [...selectedActions.value]
        toggleInSelection(selectedBboxHit)
        pushSelectionUndo(selectionBefore)
        return
      }
      // Shift + empty: additive marquee (rectangle or lasso)
      setSelectionHover(null)
      beginMarqueeSelection(e.clientX, e.clientY, true)
      return
    }

    if (strokeHit && !isActionSelected(strokeHit.action)) {
      const selectionBefore = [...selectedActions.value]
      setSelection([strokeHit.action])
      pushSelectionUndo(selectionBefore)
      isDragging = true
      dragStartX = e.clientX
      dragStartY = e.clientY
      isMoving.value = true
      beginDragMany([strokeHit.action])
      return
    }

    // Multi-selection: the whole group frame is draggable, including the gaps
    // between members. Unselected strokes above still win so they can be picked.
    if (isPointInsideSelectionGroup(pos)) {
      isDragging = true
      dragStartX = e.clientX
      dragStartY = e.clientY
      isMoving.value = true
      beginDragMany(selectedActions.value)
      return
    }

    if (selectedBboxHit || strokeHit) {
      isDragging = true
      dragStartX = e.clientX
      dragStartY = e.clientY
      isMoving.value = true
      beginDragMany(
        selectedActions.value.length > 0 ? selectedActions.value : strokeHit ? [strokeHit.action] : [selectedBboxHit!],
      )
      return
    }

    beginMarqueeSelection(e.clientX, e.clientY, false)
    setSelection([])
    return
  }

  // Drag when over an element; optional: require Ctrl/Command (scheme A — modifier on element wins over rect draw)
  if (canStartElementDrag(e)) {
    hideToolbarPopupForCanvasInteraction()
    isDragging = true
    dragStartX = e.clientX
    dragStartY = e.clientY
    isMoving.value = true
    beginDrag(hoveredActionInfo.value!.action)
    return
  }

  // In text mode, single-click is a no-op (text creation is handled by double-click)
  if (currentTool.value === 'text') {
    return
  }

  // Stamp: single click places the next number/letter badge
  if (currentTool.value === 'stamp') {
    hideToolbarPopupForCanvasInteraction()
    placeStampAt(e.clientX, e.clientY)
    return
  }

  hideToolbarPopupForCanvasInteraction()

  {
    const tempTool = resolveModifierTempTool(currentTool.value, {
      mod: modDown(e),
      shift: e.shiftKey,
      alt: e.altKey,
    })
    if (tempTool !== null) {
      toolBeforeModifier = currentTool.value
      currentTool.value = tempTool
    }
  }

  if (!released) startPenRawUpdates(e)
  startDraw({
    x: e.clientX,
    y: e.clientY,
    pressure: normalizePressure(e.pressure),
    pointerType: e.pointerType,
    timeStamp: e.timeStamp,
  })
  if (released) {
    // The press already ended: keep the contact dot, then close before hover samples arrive.
    finishDrawingStroke(e, false)
  }
}

function onPointerMove(e: PointerEvent) {
  lastPointerX = e.clientX
  lastPointerY = e.clientY
  if (pointerDownClient) {
    const dx = e.clientX - pointerDownClient.x
    const dy = e.clientY - pointerDownClient.y
    if (dx * dx + dy * dy > CONTEXT_MENU_DRAG_THRESHOLD_PX * CONTEXT_MENU_DRAG_THRESHOLD_PX) {
      pointerMovedSinceDown = true
    }
  }
  lastScreenX = e.screenX
  lastScreenY = e.screenY
  pointerScreenKnown = true
  pointerModDown.value = modDown(e)
  if (!isMacOS() && !toolbarPanelHovered.value) {
    updateCursorEl(e.clientX, e.clientY)
  }

  if (isDragging) {
    if (isReshaping.value) {
      updateReshape({ x: e.clientX, y: e.clientY }, e.shiftKey, e.altKey)
    } else {
      updateDragOffset(e.clientX - dragStartX, e.clientY - dragStartY)
    }
    return
  }

  if (isMarqueeSelecting) {
    if (marqueeLasso) {
      appendLassoPoint(e.clientX, e.clientY)
    } else {
      setMarqueeRect({
        x1: marqueeStartX,
        y1: marqueeStartY,
        x2: e.clientX,
        y2: e.clientY,
      })
    }
    return
  }

  if (!isDrawing.value) {
    mousePos.value.x = e.clientX
    mousePos.value.y = e.clientY

    if (active.value && !penetrationMode.value && !showQuickColors.value && !textBoxPos.value && wantsHoverHitTest()) {
      if (hoverRafId === null) {
        hoverRafId = requestAnimationFrame(() => {
          hoverRafId = null
          if (
            active.value &&
            !penetrationMode.value &&
            !showQuickColors.value &&
            !textBoxPos.value &&
            !isDragging &&
            !isMarqueeSelecting &&
            wantsHoverHitTest()
          ) {
            // Select and Ctrl/Command drag grab a filled block anywhere inside; hover drag
            // keeps the outline so plain strokes can land on top of the block.
            hoveredActionInfo.value = findActionAt(
              mousePos.value,
              0,
              elementHoverGrabsFill({ isSelectTool: currentTool.value === 'select', dragMode: dragMode.value }),
            )
            if (currentTool.value === 'select') {
              const handle =
                selectedActions.value.length > 1
                  ? findGroupReshapeHandleAt(mousePos.value)
                  : findReshapeHandleAt(mousePos.value)
              if (handle) {
                pointerOverReshapeHandle.value = true
                reshapeHandleCursor.value = handle.cursor
                pointerOverSelectionBbox.value = false
              } else {
                pointerOverReshapeHandle.value = false
                reshapeHandleCursor.value = 'default'
                pointerOverSelectionBbox.value =
                  !!findSelectedActionAt(mousePos.value) || isPointInsideSelectionGroup(mousePos.value)
              }
            } else {
              pointerOverReshapeHandle.value = false
              pointerOverSelectionBbox.value = false
            }
          }
        })
      }
    } else {
      hoveredActionInfo.value = null
      pointerOverSelectionBbox.value = false
      pointerOverReshapeHandle.value = false
    }
    return
  }

  // Tip left the surface while the pen is still inside hover range. Close the stroke
  // so later in-range moves are not ink. Raw updates carry the contact samples;
  // this move is only the lift signal when that path is active.
  if (isPenLiftWhileDrawing(e) && (capturedPointerId === null || e.pointerId === capturedPointerId)) {
    finishDrawingStroke(e, false)
    return
  }

  // Pen high-rate samples come from pointerrawupdate when that path is active.
  if (penRawUpdatesActive) return

  ingestDrawingPointer(e)
}

function onPointerUp(e: PointerEvent) {
  if (finishRmbErasePointerUp(e)) return
  if (capturedPointerId !== null && e.pointerId !== capturedPointerId) return
  if (pendingPress?.pointerId === e.pointerId) {
    if (e.type === 'pointercancel') pendingPress = null
    else if (e.type === 'pointerup' && e.button === pendingPress.button) pendingPress.released = true
  }
  // Text-tool / commit-textbox clicks invalidate the copy modifier on pointerdown but
  // never capture — still clear gesture state so Ctrl+C works after the press.
  if (capturedPointerId === null && !isDrawing.value && !isDragging && !isMarqueeSelecting) {
    markPointerInteractionEnded()
    resetPointerGestureState()
    return
  }
  releaseCapturedPointer()

  if (isDragging) {
    const wasReshaping = isReshaping.value
    isDragging = false
    isReshaping.value = false
    isMoving.value = false
    if (wasReshaping) {
      endReshape()
    } else {
      endDrag()
    }
    stopPenRawUpdates()
    markPointerInteractionEnded()
    resetPointerGestureState()
    return
  }

  if (isMarqueeSelecting) {
    if (e.type === 'pointercancel') cancelMarqueeSelection()
    else finishMarqueeSelection(e.clientX, e.clientY)
    stopPenRawUpdates()
    markPointerInteractionEnded()
    resetPointerGestureState()
    return
  }

  finishDrawingStroke(e, e.type !== 'pointercancel')
}

/**
 * Commit the stroke that is in progress.
 * `includeReleasePoint` feeds object-erase the pointerup position. A pen that has
 * already left the surface passes false so the hover sample is not ink.
 */
function finishDrawingStroke(e: PointerEvent, includeReleasePoint: boolean) {
  const wasDrawing = isDrawing.value
  const pointCount = wasDrawing ? getActiveStrokePointCount() : 0
  const sampling = wasDrawing ? getStrokeSamplingStats() : null
  releaseCapturedPointer()

  // The eraser only sees the samples above; the release point is the last place it
  // actually touched, so feed it before the gesture commits.
  if (includeReleasePoint && isDrawing.value && currentTool.value === 'eraser' && eraserMode.value === 'object') {
    ingestDrawingPointer(e)
  }
  endDraw()
  if (wasDrawing && sampling) {
    const effectiveDpr = getEffectiveDpr()
    const rawDpr = window.devicePixelRatio || 1
    const previewCanvas = previewCanvasRef.value
    const cssW = previewCanvas ? parseFloat(previewCanvas.style.width) : 0
    const canvasDpr = previewCanvas && cssW > 0 ? previewCanvas.width / cssW : null
    logDiagnostic('pointer', 'stroke end', {
      pointerType: e.pointerType,
      button: e.button,
      pressure: e.pressure,
      pointerId: e.pointerId,
      pointCount,
      minDistSq: sampling.minDistSq,
      rawDpr,
      effectiveDpr,
      dprCapped: effectiveDpr < rawDpr - 1e-6,
      viewport: sampling.viewport,
      canvas: previewCanvas
        ? {
            bitmapW: previewCanvas.width,
            bitmapH: previewCanvas.height,
            cssW,
            cssH: parseFloat(previewCanvas.style.height) || 0,
            canvasDpr,
          }
        : null,
      overlayLayoutReady: overlayLayoutReady.value,
    })
  }
  stopPenRawUpdates()
  if (wasDrawing) {
    restoreToolAfterStroke()
  } else {
    toolBeforeModifier = null
  }
  markPointerInteractionEnded()
  resetPointerGestureState()
}

function abortActivePointerInteraction() {
  pendingPress = null
  if (hoverRafId !== null) {
    cancelAnimationFrame(hoverRafId)
    hoverRafId = null
  }
  resetRmbEraseGesture()
  releaseCapturedPointer()
  if (isDragging) {
    const wasReshaping = isReshaping.value
    isDragging = false
    isReshaping.value = false
    isMoving.value = false
    if (wasReshaping) {
      cancelDrag()
    } else {
      endDrag()
    }
  }
  if (isMarqueeSelecting) {
    cancelMarqueeSelection()
  }
  if (isDrawing.value) {
    endDraw()
  }
  // Abort: restore real modifier-temp tools only — never auto-revert to pen.
  restoreToolAfterStroke({ allowAutoRevert: false })
  hoveredActionInfo.value = null
  clearSelectionHover()
  pointerModDown.value = false
  markPointerInteractionEnded()
  resetPointerGestureState()
}

function onTextCommit() {
  commitCurrentTextBox(false)
}

function onTextCancel() {
  commitCurrentTextBox(true)
}

function showStampTip() {
  const kind = getStampKind()
  showTip(t(kind === 'number' ? 'tools.stampNumber' : 'tools.stampLetter'))
}

function cycleStampKind() {
  cycleStampKindState()
  showStampTip()
}

function eraserModeTipLabel(mode: EraserMode) {
  return t(mode === 'stroke' ? 'settings.eraserModeStroke' : 'settings.eraserModeObject')
}

function showEraserTip() {
  showTip(`${t('tools.eraser')} · ${eraserModeTipLabel(eraserMode.value)}`)
}

async function cycleEraserMode(reason: 'keyboard' | 'toolbar' = 'keyboard') {
  const next = nextEraserMode(eraserMode.value)
  setEraserMode(next)
  showEraserTip()
  logActionEvent('eraser mode cycled', { mode: next, reason })
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general) return
    cfg.general.eraserMode = next
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save eraser mode:', error)
    logActionEvent('eraser mode save failed', { mode: next, error: String(error) }, 'error')
  }
}

function penCursorTipLabel(style: PenCursorStyle) {
  return t(style === 'pen' ? 'tools.penCursorPen' : 'tools.penCursorDot')
}

function showPenTip() {
  showTip(`${t('tools.pen')} · ${penCursorTipLabel(penCursorStyle.value)}`)
}

async function cyclePenCursorStyle(reason: 'keyboard' | 'toolbar' = 'keyboard') {
  const next = nextPenCursorStyle(penCursorStyle.value)
  penCursorStyle.value = next
  showPenTip()
  logActionEvent('pen cursor style cycled', { style: next, reason })
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general) return
    cfg.general.penCursorStyle = next
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save pen cursor style:', error)
    logActionEvent('pen cursor style save failed', { style: next, error: String(error) }, 'error')
  }
}

function crosshairCursorTipLabel(style: CrosshairCursorStyle) {
  return t(style === 'crosshair' ? 'tools.crosshairCursorCrosshair' : 'tools.crosshairCursorDot')
}

function showCrosshairTip() {
  const tool = currentTool.value
  const name = usesCrosshairCursor(tool) ? t(`tools.${tool}`) : t('tools.arrow')
  showTip(`${name} · ${crosshairCursorTipLabel(crosshairCursorStyle.value)}`)
}

async function cycleCrosshairCursorStyle(reason: 'keyboard' | 'toolbar' = 'keyboard') {
  const next = nextCrosshairCursorStyle(crosshairCursorStyle.value)
  crosshairCursorStyle.value = next
  showCrosshairTip()
  logActionEvent('crosshair cursor style cycled', { style: next, reason })
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general) return
    cfg.general.crosshairCursorStyle = next
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save crosshair cursor style:', error)
    logActionEvent('crosshair cursor style save failed', { style: next, error: String(error) }, 'error')
  }
}

function shapeDashTipLabel(style: StrokeDashStyle) {
  if (style === 'dashed') return t('tools.strokeDashed')
  if (style === 'dotted') return t('tools.strokeDotted')
  return t('tools.strokeSolid')
}

function showShapeDashTip() {
  showTip(shapeDashTipLabel(shapeDashStyle.value))
}

function cycleShapeDash(direction: 1 | -1 = 1, reason: 'keyboard' = 'keyboard') {
  // A selection wins over the session style: D edits the selected shapes instead
  // of only preparing the next stroke.
  if (cycleSelectedDashStyle(direction)) {
    showShapeDashTip()
    logActionEvent('shape dash cycled', {
      style: shapeDashStyle.value,
      direction,
      reason,
      target: 'selection',
    })
    return
  }
  // Any tool may set the session style: a pen user still draws modifier-held
  // temporary shapes (Ctrl → rect, Shift → ellipse, Alt → line) with it.
  const next = nextStrokeDashStyle(shapeDashStyle.value, direction)
  setShapeDashStyle(next)
  showShapeDashTip()
  logActionEvent('shape dash cycled', { style: next, direction, reason })
}

function showShapeFillTip() {
  const fill = shapeFill.value
  if (fill <= 0) showTip(t('tools.shapeOutline'))
  else if (fill >= 1) showTip(t('tools.shapeFilled'))
  else showTip(t('tools.shapeFillLevel', { percent: String(Math.round(fill * 100)) }))
}

/**
 * Mosaic fill reads the desktop under the shape. The whiteboard paints its own opaque
 * background over that desktop, so a sample there would paste the user's real screen onto
 * the board — refuse it and let the block keep its flat fill instead.
 */
async function sampleDesktopForMosaic(rect: MosaicRect, mode: MosaicSampleMode): Promise<HTMLCanvasElement | null> {
  if (whiteboardMode.value) return null
  // Inside the static zoom the overlay shows a magnified frozen frame, while a desktop
  // read only sees what is *behind* the overlay: the sample would not match the pixels
  // under the shape. Keep the flat fill instead of painting unrelated content.
  if (zoomPhase.value !== 'off') return null
  // The live preview runs while the pointer is down, so it must never hide the overlay.
  return sampleDesktopRegion(rect, { requireExclusion: mode === 'preview' })
}

/** A press that is still sampling owns the arm; a second press must not queue another read. */
let mosaicTogglePending = false

async function toggleShapeMosaicFill(reason: 'keyboard' = 'keyboard') {
  // The whiteboard covers the desktop, so refusing here keeps M from arming a mode that
  // could only ever fall back to a flat block (and would never read the real screen).
  if (whiteboardMode.value) {
    showTip(t('tools.shapeMosaicUnsupported'))
    logActionEvent('shape mosaic refused', { reason, whiteboard: true })
    return
  }
  if (mosaicTogglePending) return
  mosaicTogglePending = true
  try {
    const result = await toggleShapeMosaic()
    if (result === 'none') return
    if (result === 'unsupported') {
      showTip(t('tools.shapeMosaicUnsupported'))
      logActionEvent('shape mosaic refused', { reason })
      return
    }
    // M is one-way: it only arms the mask. F is the way back to a color fill.
    showTip(t('tools.shapeMosaicOn'))
    logActionEvent('shape mosaic armed', { reason })
  } finally {
    mosaicTogglePending = false
  }
}

function cycleShapeFill(direction: 1 | -1 = 1, reason: 'keyboard' = 'keyboard') {
  // A selection wins over the session fill: F edits the selected shapes instead
  // of only preparing the next one. Skip it while a gesture owns the canvas —
  // right-button erase keeps the selection alive, so a mid-erase F must not edit
  // the hidden shapes.
  if (!isDrawing.value) {
    if (cycleSelectedFill(direction)) {
      showShapeFillTip()
      schedulePersistDrawingStyle()
      logActionEvent('shape fill cycled', { fill: shapeFill.value, direction, reason, target: 'selection' })
      return
    }
    // A selection without rect / ellipse: do nothing. Changing the next shape's fill
    // here would read as an edit of the selection.
    if (selectedActions.value.length > 0) return
  }
  // F is the color-fill control: on an armed mosaic it returns to a solid color fill;
  // further presses step the usual opacity levels.
  if (shapeFillMode.value === 'mosaic') {
    setShapeFill(1)
    showShapeFillTip()
    schedulePersistDrawingStyle()
    logActionEvent('shape fill cycled', { fill: shapeFill.value, direction, reason, target: 'mosaic' })
    return
  }
  // Any tool may set the session fill: Ctrl / Shift + drag draws a temporary
  // rect / ellipse from every drawing tool.
  setShapeFill(nextShapeFill(shapeFill.value, direction))
  showShapeFillTip()
  schedulePersistDrawingStyle()
  logActionEvent('shape fill cycled', { fill: shapeFill.value, direction, reason })
}

function showShapeBorderTip(borderless: boolean) {
  showTip(borderless ? t('tools.shapeBorderOff') : t('tools.shapeBorderOn'))
}

function showShapeFillColorTip(color: string | null) {
  if (!color) {
    showTip(t('tools.shapeFillColorReset'))
    return
  }
  const label = colorNameMap.value[color.toUpperCase()] ?? color
  showTip(t('tools.shapeFillColorTip', { color: label }))
}

function showColorTargetTip(target: ColorTarget) {
  showTip(target === 'fill' ? t('tools.colorTargetFill') : t('tools.colorTargetStroke'))
}

function toggleColorTarget(reason: 'keyboard' = 'keyboard') {
  if (!canEditFillColor.value) return
  colorTarget.value = colorTarget.value === 'fill' ? 'stroke' : 'fill'
  showColorTargetTip(colorTarget.value)
  logActionEvent('color target toggled', { reason, target: colorTarget.value })
}

function cycleShapeFillColor(direction: 1 | -1 = 1, reason: 'keyboard' = 'keyboard') {
  if (!isDrawing.value) {
    if (cycleSelectedFillColor(direction, colorPalette.value)) {
      showShapeFillColorTip(shapeFillColor.value)
      schedulePersistDrawingStyle()
      syncOverlayStateToToolbar()
      logActionEvent('shape fill color cycled', {
        color: shapeFillColor.value,
        direction,
        reason,
        target: 'selection',
      })
      return
    }
    // Same as F: a selection without rect / ellipse ignores the key.
    if (selectedActions.value.length > 0) return
  }
  const base = shapeFillColor.value ?? currentColor.value
  const next = stepPaletteColor(colorPalette.value, base, direction)
  setShapeFillColor(next)
  showShapeFillColorTip(next)
  schedulePersistDrawingStyle()
  logActionEvent('shape fill color cycled', { color: next, direction, reason })
}

function toggleShapeBorder(reason: 'keyboard' = 'keyboard') {
  // Same precedence as F: a selection is edited directly, never mid-gesture.
  if (!isDrawing.value) {
    const result = toggleSelectedBorder()
    if (result === 'needsFill') {
      showTip(t('tools.shapeBorderNeedsFill'))
      return
    }
    if (result !== 'none') {
      showShapeBorderTip(result === 'borderless')
      logActionEvent('shape border toggled', { borderless: result === 'borderless', reason, target: 'selection' })
      return
    }
    // Same as F: a selection without rect / ellipse ignores B.
    if (selectedActions.value.length > 0) return
  }
  // Any tool may set the session border, like F. Without a session fill the
  // border cannot go (the next shape would be invisible), so say how to get one.
  if (!setShapeBorderless(!shapeBorderless.value)) {
    showTip(t('tools.shapeBorderNeedsFill'))
    return
  }
  showShapeBorderTip(shapeBorderless.value)
  logActionEvent('shape border toggled', { borderless: shapeBorderless.value, reason })
}

function resetStampCounter() {
  const label = resetActiveStampCounter()
  showTip(t('tools.stampReset', { label }))
  logActionEvent('stamp counter reset', { kind: getStampKind(), next: label })
}

function placeStampAt(x: number, y: number) {
  const label = takeStampLabel()
  addStampAction(label, x, y, stampFontSizeFromWidth(lineWidth.value), currentColor.value)
  logActionEvent('stamp placed', { kind: getStampKind(), label })
}

const handleDrawingKeyDown = createKeyDownHandler(
  {
    active,
    penetrationMode,
    preservedMode,
    showToolbarPopup,
    toolbarPinned,
    showQuickColors,
    quickColorsPos,
    textBoxPos,
    currentTool,
    whiteboardMode,
    isDrawing,
    lastPointerX: () => lastPointerX,
    lastPointerY: () => lastPointerY,
    mousePos,
  },
  {
    cycleColor,
    showToolTip,
    showSelectionTip: showSelectionModeTip,
    showStampTip,
    cycleStampKind,
    resetStampCounter,
    cycleEraserMode,
    showEraserTip,
    cyclePenCursorStyle,
    showPenTip,
    cycleCrosshairCursorStyle,
    showCrosshairTip,
    cycleShapeDash,
    cycleShapeFill,
    toggleShapeBorder,
    toggleShapeMosaic: () => {
      void toggleShapeMosaicFill('keyboard')
    },
    toggleColorTarget,
    nudgeSelected,
    selectAll: () => {
      selectAllAnnotations('keyboard')
    },
    toggleSelectAll: () => {
      toggleSelectAllAnnotations('keyboard')
    },
    cycleSelectionMode: () => {
      return cycleSelectionModeAndTip('keyboard')
    },
    undo,
    redo,
    removeSelected: () => {
      cancelSelectGestures()
      removeSelected()
      clearSelectionHover()
    },
    hasSelection: () =>
      selectedActions.value.length > 0 || isMarqueeSelecting || (isDragging && currentTool.value === 'select'),
    clearSelection: () => {
      cancelSelectGestures()
      const before = [...selectedActions.value]
      clearSelection()
      pushSelectionUndo(before)
      clearSelectionHover()
    },
    togglePenetrationMode,
    exitPenetrationMode: () => invoke('exit_penetration_mode'),
    enterWhiteboardMode,
    exitWhiteboardMode,
    copyScreen: () => {
      void copyScreen('keyboard')
    },
    copyWhiteboard: () => {
      void copyWhiteboard('keyboard')
    },
    copySelection: () => copySelectionOrScreen('keyboard'),
    paste: () => {
      pasteFromClipboard('keyboard')
    },
    toggleToolbarPopupVisible,
    commitCurrentTextBox,
    exitDrawing: () => {
      exitDrawing('keyboard')
    },
  },
)

async function togglePenetrationMode() {
  if (whiteboardMode.value) return
  await invoke('toggle_penetration_mode')
}

// Custom cursor element ref — position updated directly in pointermove for performance
const cursorEl = ref<HTMLDivElement | null>(null)

const activeCursorGlyph = computed(() =>
  cursorGlyph(currentTool.value, penCursorStyle.value, crosshairCursorStyle.value),
)
/** Rendered box of the active glyph; the user's cursor size setting scales it (eraser excluded). */
const cursorGlyphPx = computed(() => {
  const glyph = activeCursorGlyph.value
  return glyph === 'eraser' ? 0 : cursorGlyphSize(glyph, cursorScale.value)
})
/** Pen / highlighter shadow grows with the glyph so it keeps the same look at every size. */
const cursorGlyphFilter = computed(() => {
  const glyph = activeCursorGlyph.value
  return glyph === 'eraser' ? undefined : cursorDropShadowFilter(glyph, cursorScale.value)
})
function getCursorHotspot(): { x: number; y: number } {
  const glyph = activeCursorGlyph.value
  // The eraser glyph uses CSS translate(-50%, -50%) so size changes stay centered on the pointer.
  if (glyph === 'eraser') return { x: 0, y: 0 }
  return cursorHotspot(glyph, cursorScale.value)
}

function updateCursorEl(x: number, y: number) {
  updateGuideLineEls(x, y)
  if (!cursorEl.value) return
  if (currentTool.value === 'eraser') {
    // The glyph stays centered under the pointer when Ctrl+wheel resizes the eraser.
    cursorEl.value.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`
    return
  }
  const { x: hx, y: hy } = getCursorHotspot()
  cursorEl.value.style.transform = `translate(${x - hx}px, ${y - hy}px)`
}

async function refreshCustomCursorPosition() {
  await nextTick()
  if (!showCustomCursor.value) return
  if (cursorEl.value) {
    updateCursorEl(lastPointerX, lastPointerY)
    return
  }
  requestAnimationFrame(() => updateCursorEl(lastPointerX, lastPointerY))
}

const showDragCursor = computed(
  () =>
    !pointerOverReshapeHandle.value &&
    !isReshaping.value &&
    ((currentTool.value === 'select' &&
      (isMoving.value ||
        pointerOverSelectionBbox.value ||
        (!!hoveredActionInfo.value && !isDrawing.value && !isMarqueeSelecting))) ||
      (isDragEnabled(dragMode.value) &&
        (isMoving.value ||
          (hoveredActionInfo.value && !isDrawing.value && dragMode.value === 'modifier' && pointerModDown.value)))),
)

const wantsCustomCursor = computed(
  () =>
    active.value &&
    customCursorPositionReady.value &&
    zoomPhase.value !== 'pan' &&
    !zoomEntryPending.value &&
    !zoomExitRestoring.value &&
    !penetrationMode.value &&
    !textBoxPos.value &&
    !hideUiForCapture.value &&
    !showQuickColors.value &&
    !toolbarPanelHovered.value &&
    !toolbarPanelDragging.value &&
    !pointerOverReshapeHandle.value &&
    !isReshaping.value &&
    !showDragCursor.value &&
    currentTool.value !== 'text' &&
    currentTool.value !== 'stamp',
)

// Use system cursor as fallback whenever the SVG overlay cursor is suppressed.
const canvasCursor = computed(() => {
  if (pointerThrough.value) return 'default'
  if (zoomPhase.value === 'pan' || zoomEntryPending.value) return 'zoom-in'
  if (zoomExitRestoring.value) return 'default'
  if (isReshaping.value || pointerOverReshapeHandle.value) {
    return isReshaping.value && reshapeHandleCursor.value === 'grab' ? 'grabbing' : reshapeHandleCursor.value
  }
  if (showDragCursor.value) return 'move'
  if (currentTool.value === 'text') return 'text'
  if (currentTool.value === 'stamp') return 'crosshair'
  if (showQuickColors.value) return 'default'
  if (showCustomCursor.value) return isMacOS() ? MAC_HIDDEN_CURSOR : 'none'
  return 'default'
})

const showCustomCursor = computed(() => wantsCustomCursor.value && hoveredPin.value === null)

// Guide lines: positioned via transform next to the cursor, never painted into a canvas,
// so undo, copy, capture and zoom never see them.
const guideHorizontalEl = ref<HTMLDivElement | null>(null)
const guideVerticalEl = ref<HTMLDivElement | null>(null)

const showGuideLines = computed(() =>
  shouldShowGuideLines({
    enabled: guideLinesEnabled.value,
    tool: currentTool.value,
    reshapeHandle: isReshaping.value ? reshapeHandleId.value : null,
    textBoxOpen: !!textBoxPos.value,
    suppressed:
      !active.value ||
      !customCursorPositionReady.value ||
      zoomPhase.value === 'pan' ||
      zoomEntryPending.value ||
      zoomExitRestoring.value ||
      penetrationMode.value ||
      !!props.captureActive ||
      hideUiForCapture.value ||
      showQuickColors.value ||
      toolbarPanelHovered.value ||
      toolbarPanelDragging.value ||
      hoveredPin.value !== null ||
      !!showDragCursor.value,
  }),
)

function updateGuideLineEls(x: number, y: number) {
  if (!showGuideLines.value) return
  const dpr = window.devicePixelRatio || 1
  if (guideHorizontalEl.value) guideHorizontalEl.value.style.transform = `translateY(${snapToDevicePixel(y, dpr)}px)`
  if (guideVerticalEl.value) guideVerticalEl.value.style.transform = `translateX(${snapToDevicePixel(x, dpr)}px)`
}

/**
 * Guides stay hidden until their position is fresh. They often reappear after the
 * pointer was over a pin or the toolbar (separate windows), where the overlay saw no
 * pointermove, so lastPointerX/Y can be stale; re-read the OS pointer first.
 */
const guidePositionReady = ref(false)
let guideSeedToken = 0
watch(showGuideLines, async (visible) => {
  const token = ++guideSeedToken
  guidePositionReady.value = false
  if (!visible) return
  await seedPointerPosition()
  if (token !== guideSeedToken || !showGuideLines.value) return
  updateGuideLineEls(lastPointerX, lastPointerY)
  guidePositionReady.value = true
})

// Fix cursor offset when switching tools/colors via shortcut while pointer is stationary
watch([currentTool, currentColor, penCursorStyle, crosshairCursorStyle, cursorScale], () => {
  void refreshCustomCursorPosition()
})

// Eraser glyph grows with Ctrl+wheel; keep it centered on the pointer.
watch(eraserCursorSize, () => {
  if (currentTool.value === 'eraser' && showCustomCursor.value) {
    updateCursorEl(lastPointerX, lastPointerY)
  }
})

watch(showCustomCursor, (visible) => {
  setMacOverlaySystemCursorHidden(visible)
  if (visible) void refreshCustomCursorPosition()
})

// Keep the existing drawing-mode focus handoff, but never activate the
// overlay just because the pointer moved out of a pin. Go through the backend:
// the webview's setFocus() activates MarkerOn, which drops the user out of a
// fullscreen app's Space on macOS (issue #83).
watch(wantsCustomCursor, (wanted) => {
  if (wanted && isMacOS() && hoveredPin.value === null) void invoke('focus_overlay').catch(() => {})
})

/** Let the toolbar receive hover/clicks while the cursor is over the panel (macOS). */
async function syncMacOverlayCursorPassthrough() {
  if (!isMacOS() || !active.value || penetrationMode.value) return
  const passThrough = toolbarPanelHovered.value || toolbarPanelDragging.value
  try {
    await invoke('set_overlay_ignore_cursor_events', { ignore: passThrough })
  } catch {
    // non-fatal
  }
}

watch([toolbarPanelHovered, toolbarPanelDragging, penetrationMode], () => {
  void syncMacOverlayCursorPassthrough()
})

function syncOverlayStateToToolbar() {
  if (!sessionActive.value) return
  const firstFillable = selectedActions.value.find((action) => isFillableTool(action.tool))
  emitOverlayState({
    currentTool: currentTool.value,
    currentColor: currentColor.value,
    lineWidth: lineWidth.value,
    textOutline: textOutline.value,
    whiteboardMode: whiteboardMode.value,
    penetrationMode: penetrationMode.value,
    canUndo: canUndo.value,
    canRedo: canRedo.value,
    canClear: canClear.value,
    zoomActive: zoomActive.value,
    selectionMode: selectionMode.value,
    shapeFillColor: firstFillable ? (firstFillable.fillColor ?? null) : shapeFillColor.value,
    hasFillableSelection: firstFillable !== undefined,
    selectionHasFillColor: selectedActions.value.some((action) => isFillableTool(action.tool) && !!action.fillColor),
    colorTarget: canEditFillColor.value ? colorTarget.value : 'stroke',
  })
}

async function resumeDrawingFromToolbar() {
  if (penetrationMode.value) {
    await invoke('exit_penetration_mode')
  }
}

function logToolbarAction(action: ToolbarAction) {
  const reason = 'toolbar' as const
  switch (action.type) {
    case 'selectTool':
      logActionEvent('tool selected', { reason, tool: action.tool })
      break
    case 'selectAll':
      logActionEvent('selection all requested', { reason })
      break
    case 'selectColor':
      logActionEvent('color selected', { reason, color: action.color })
      break
    case 'selectFillColor':
      logActionEvent('shape fill color selected', { reason, color: action.color })
      break
    case 'selectColorTarget':
      logActionEvent('color target selected', { reason, target: action.target })
      break
    case 'startEyedropper':
      logActionEvent('eyedropper started', { reason, target: action.target })
      break
    case 'updateLineWidth':
      logActionEvent('line width changed', { reason, width: action.width })
      break
    case 'updateTextOutline':
      logActionEvent('text outline changed', { reason, textOutline: action.textOutline })
      break
    case 'undo':
      logActionEvent('undo', { reason })
      break
    case 'redo':
      logActionEvent('redo', { reason })
      break
    case 'clearAll':
      logActionEvent('canvas cleared', { reason })
      break
    case 'toggleWhiteboard':
      logActionEvent('whiteboard toggle requested', { reason })
      break
    case 'copy':
      logActionEvent('copy requested', { reason, mode: whiteboardMode.value ? 'whiteboard' : 'screen' })
      break
    case 'copyShortcut':
      logActionEvent('copy requested', { reason, mode: 'selection-or-screen' })
      break
    case 'paste':
      logActionEvent('paste requested', { reason, mode: 'keyboard' })
      break
    case 'togglePenetration':
      logActionEvent('toggle penetration requested', { reason })
      break
    case 'togglePin':
      logActionEvent('toolbar pin toggle requested', { reason })
      break
    case 'exitDrawing':
      logActionEvent('exit drawing requested', { reason })
      break
  }
}

async function handleToolbarAction(action: ToolbarAction) {
  logToolbarAction(action)
  switch (action.type) {
    case 'selectAll':
      // A live stroke, marquee, drag, or reshape owns the selection until pointer-up.
      if (isDrawing.value || isDragging || isMarqueeSelecting) break
      await resumeDrawingFromToolbar()
      selectAllAnnotations('toolbar')
      break
    case 'selectTool': {
      // Stroke locks action.tool at pointer-down; ignore UI/tool changes until release.
      const effect = resolveToolbarSelectTool({
        isDrawing: isDrawing.value,
        currentTool: currentTool.value,
        nextTool: action.tool,
      })
      if (effect.type === 'ignore') break
      await resumeDrawingFromToolbar()
      switch (effect.type) {
        case 'cycleStampKind':
          cycleStampKind()
          break
        case 'cyclePenCursor':
          await cyclePenCursorStyle('toolbar')
          break
        case 'cycleEraserMode':
          await cycleEraserMode('toolbar')
          break
        case 'cycleCrosshairCursor':
          await cycleCrosshairCursorStyle('toolbar')
          break
        case 'cycleSelectionMode':
          cycleSelectionModeAndTip('toolbar')
          break
        case 'select':
          currentTool.value = effect.tool
          if (effect.tool === 'select') showSelectionModeTip()
          else if (effect.tip === 'stamp') showStampTip()
          else if (effect.tip === 'pen') showPenTip()
          else if (effect.tip === 'eraser') showEraserTip()
          else if (effect.tip === 'crosshair') showCrosshairTip()
          else showToolTip(effect.tool)
          break
      }
      break
    }
    case 'selectColor':
      await resumeDrawingFromToolbar()
      // A selection wins over the session color: the swatch recolors the selected shapes.
      setSelectedColor(action.color)
      currentColor.value = action.color
      showColorTip(action.color)
      schedulePersistDrawingStyle()
      break
    case 'selectFillColor':
      await resumeDrawingFromToolbar()
      if (!isDrawing.value && setSelectedFillColor(action.color)) {
        if (action.color) showShapeFillColorTip(action.color)
        schedulePersistDrawingStyle()
        break
      }
      setShapeFillColor(action.color)
      if (action.color) showShapeFillColorTip(action.color)
      schedulePersistDrawingStyle()
      break
    case 'selectColorTarget':
      colorTarget.value = canEditFillColor.value ? action.target : 'stroke'
      break
    case 'startEyedropper':
      await resumeDrawingFromToolbar()
      eyedropperTarget.value = action.target
      showTip(t('panel.eyedropperHint'))
      break
    case 'updateLineWidth':
      await resumeDrawingFromToolbar()
      // A selection wins over the session width: the preset resizes the selected shapes.
      setSelectedLineWidth(action.width)
      lineWidth.value = action.width
      schedulePersistLineWidths()
      break
    case 'updateTextOutline':
      await resumeDrawingFromToolbar()
      textOutline.value = normalizeTextOutline(action.textOutline)
      if (textBoxPos.value) {
        activeTextBoxOutline.value = normalizeTextOutline(action.textOutline)
      }
      break
    case 'undo':
      undo()
      break
    case 'redo':
      redo()
      break
    case 'clearAll':
      if (isDrawing.value || isDragging || capturedPointerId !== null) {
        finishActivePointerInteraction()
      }
      clearAll()
      break
    case 'toggleWhiteboard':
      // The zoomed view is its own temporary scene; W is blocked there as well.
      if (zoomActive.value) break
      await toggleWhiteboardFromToolbar()
      break
    case 'copy':
      copyFromToolbar()
      break
    case 'copyShortcut':
      copySelectionOrScreen('toolbar')
      break
    case 'paste':
      pasteFromClipboard('toolbar')
      break
    case 'togglePenetration':
      await togglePenetrationMode()
      break
    case 'togglePin':
      await toggleToolbarPin()
      break
    case 'exitDrawing':
      exitDrawing('toolbar')
      break
  }
  syncOverlayStateToToolbar()
}

watch(
  [
    currentTool,
    currentColor,
    lineWidth,
    textOutline,
    whiteboardMode,
    penetrationMode,
    canUndo,
    canRedo,
    canClear,
    sessionActive,
    zoomActive,
    selectionMode,
    shapeFillColor,
    colorTarget,
    selectedActions,
  ],
  () => syncOverlayStateToToolbar(),
)

function onWindowBlur() {
  resetCopyModifierState()
  finishActivePointerInteraction()
}

function onKeyDown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229 || (e.key === 'Escape' && e.repeat)) return
  if (props.captureActive || hideUiForCapture.value) return
  if (eyedropperTarget.value && e.key === 'Escape') {
    e.preventDefault()
    eyedropperTarget.value = null
    return
  }
  if (
    e.key === 'Escape' &&
    showToolbarPopup.value &&
    !toolbarPinned.value &&
    !showQuickColors.value &&
    !textBoxPos.value
  ) {
    e.preventDefault()
    void setToolbarPopupVisible(false)
    return
  }
  if (zoomActive.value && handleZoomKeyDown(e)) return
  syncPointerModFromKey(e)
  syncReshapeConstraintFromKey(e)
  handleDrawingKeyDown(e)
}

/** Zoom-owned keys; returns true when the key must not reach the drawing shortcuts. */
function handleZoomKeyDown(e: KeyboardEvent): boolean {
  if (zoomExiting) return true
  const toolDef = e.key.length === 1 ? TOOL_DEFS.find((def) => def.key === e.key.toUpperCase()) : undefined
  const intent = zoomKeyIntent(e, {
    phase: zoomPhase.value,
    localEscape: !!textBoxPos.value || showQuickColors.value || selectedActions.value.length > 0,
    toolKey: toolDef ? (toolDef.id === currentTool.value ? 'current' : 'other') : null,
  })
  switch (intent) {
    case 'exit':
      e.preventDefault()
      void exitZoom('keyboard')
      return true
    case 'resumePan':
      e.preventDefault()
      resumeZoomPanning('keyboard')
      return true
    case 'zoomIn':
    case 'zoomOut':
      e.preventDefault()
      zoomLayerRef.value?.zoomBy(intent === 'zoomIn' ? 1 : -1)
      return true
    case 'copy':
      e.preventDefault()
      if (!e.repeat) void copyZoomView('keyboard')
      return true
    case 'lock':
      e.preventDefault()
      zoomLayerRef.value?.lockAtPointer()
      return true
    case 'lockAndPass':
      // Freeze first, then let the drawing shortcuts switch to the pressed tool.
      zoomLayerRef.value?.lockAtPointer()
      return false
    case 'block':
      e.preventDefault()
      return true
    case 'pass':
      return false
  }
}

function syncPointerModFromKey(e: KeyboardEvent) {
  if (e.key === 'Control' || e.key === 'Meta' || modDown(e)) {
    pointerModDown.value = modDown(e)
  }
}

/** Re-apply reshape when Shift/Alt is pressed/released mid-drag (no pointer move needed). */
function syncReshapeConstraintFromKey(e: KeyboardEvent) {
  if (!isReshaping.value) return
  const isShift = e.key === 'Shift' || e.key === 'ShiftLeft' || e.key === 'ShiftRight'
  const isAlt = e.key === 'Alt' || e.key === 'AltLeft' || e.key === 'AltRight'
  if (!isShift && !isAlt) return
  updateReshape({ x: lastPointerX, y: lastPointerY }, e.shiftKey, e.altKey)
}

function onKeyUp(e: KeyboardEvent) {
  trackCopyModifierKeyUp(e)
  if (e.key === 'Alt') {
    e.preventDefault()
  }
  if (e.key === 'Control' || e.key === 'Meta') {
    pointerModDown.value = false
  }
  if (!props.captureActive && !hideUiForCapture.value) syncReshapeConstraintFromKey(e)
}

const unlisteners: UnlistenFn[] = []
let disposed = false

// Native event registrations are independent. Do not serialize overlay startup on
// every IPC round trip, and release a late subscription if its window already closed.
function registerListener(subscription: Promise<UnlistenFn>) {
  void subscription
    .then((unlisten) => {
      if (disposed) unlisten()
      else unlisteners.push(unlisten)
    })
    .catch((error) => console.error('Overlay listener registration failed:', error))
}
let currentTheme: ThemePreference = 'dark'
let stopThemeWatch: (() => void) | null = null

function resolveThemePref(general?: AppConfig['general']): ThemePreference {
  const value = general?.theme
  return value === 'light' || value === 'system' || value === 'dark' ? value : 'dark'
}

onMounted(async () => {
  void scheduleOverlayResize()
  window.addEventListener('resize', debouncedResize)
  window.addEventListener('blur', onWindowBlur)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  watchDpr()

  const overlayWindow = getCurrentWindow()
  registerListener(
    overlayWindow.onResized(() => {
      debouncedResize()
    }),
  )
  registerListener(
    overlayWindow.onScaleChanged(() => {
      watchDpr()
      debouncedResize()
    }),
  )
  registerListener(
    listen('overlay-geometry-changed', () => {
      // 50ms/200ms pulses must not drop overlayLayoutReady or wipe canvases
      // when DPI has already settled (would flash ink on the first stroke).
      if (overlayLayoutReady.value && overlayCanvasMatchesLayout()) return
      overlayLayoutReady.value = false
      void scheduleOverlayResize()
    }),
  )

  // Fetch initial config
  try {
    const cfg = await invoke<AppConfig>('get_config')
    applyDragModeFromConfig(cfg.general)
    applyToolbarFromConfig(cfg.general)
    applyDefaultEntryFromConfig(cfg.general)
    applyWhiteboardBackgroundFromConfig(cfg.general)
    applyEraserModeFromConfig(cfg.general)
    applyLaserModeFromConfig(cfg.general)
    applyPenCursorStyleFromConfig(cfg.general)
    applyPenCursorRotationFromConfig(cfg.general)
    applyCrosshairCursorStyleFromConfig(cfg.general)
    applySelectionModeFromConfig(cfg.general)
    applyCursorScaleFromConfig(cfg.general)
    applyColorOrderFromConfig(cfg.general)
    applyAutoRevertToPenFromConfig(cfg.general)
    applyInkTaperFromConfig(cfg.general)
    applyLineWidthsFromConfig(cfg.general)
    applyDrawingStyleFromConfig(cfg.general)
    preserveDrawings.value = cfg.general?.preserveDrawings ?? false
    whiteboardPreserveDrawings.value = cfg.general?.whiteboardPreserveDrawings ?? true
    setAngleSnapStep(cfg.general?.angleSnapStep ?? 15)
    setReverseArrowDirection(cfg.general?.reverseArrowDirection ?? false)
    guideLinesEnabled.value = cfg.general?.guideLines ?? false
    currentTheme = resolveThemePref(cfg.general)
    await applyTheme(currentTheme)
    if (disposed) return
    stopThemeWatch = watchSystemTheme(() => currentTheme)
  } catch (error) {
    console.error('Failed to get initial config:', error)
  }

  if (disposed) return
  // Listen to config changes
  registerListener(
    listen<AppConfig>('config-changed', (event) => {
      applyDragModeFromConfig(event.payload.general)
      applyToolbarFromConfig(event.payload.general)
      applyDefaultEntryFromConfig(event.payload.general)
      applyWhiteboardBackgroundFromConfig(event.payload.general)
      applyEraserModeFromConfig(event.payload.general)
      applyLaserModeFromConfig(event.payload.general)
      applyPenCursorStyleFromConfig(event.payload.general)
      applyPenCursorRotationFromConfig(event.payload.general)
      applyCrosshairCursorStyleFromConfig(event.payload.general)
      applySelectionModeFromConfig(event.payload.general)
      applyCursorScaleFromConfig(event.payload.general)
      applyColorOrderFromConfig(event.payload.general)
      applyAutoRevertToPenFromConfig(event.payload.general)
      applyInkTaperFromConfig(event.payload.general)
      // lineWidths & drawing style: overlay is the sole writer; skip echo from our own saves
      preserveDrawings.value = event.payload.general?.preserveDrawings ?? false
      whiteboardPreserveDrawings.value = event.payload.general?.whiteboardPreserveDrawings ?? true
      setAngleSnapStep(event.payload.general?.angleSnapStep ?? 15)
      setReverseArrowDirection(event.payload.general?.reverseArrowDirection ?? false)
      guideLinesEnabled.value = event.payload.general?.guideLines ?? false
      currentTheme = resolveThemePref(event.payload.general)
      void applyTheme(currentTheme)
    }),
  )

  registerListener(
    listen(OVERLAY_STATE_REQUEST_EVENT, () => {
      syncOverlayStateToToolbar()
    }),
  )

  // Alt+S: hide pen chrome, export the canvas PNG for software compositing
  // (BitBlt cannot reliably capture WebView2 ink), then let Rust bake it in.
  let capturePrepareInFlight = false
  const submitCaptureInk = async () => {
    if (capturePrepareInFlight) return
    capturePrepareInFlight = true
    try {
      // Never let a previous capture's zoom frame stand in for this one.
      clearLocalCaptureFrame()
      // A zoom still waiting for its frame cannot be shown in the screenshot; drop it.
      if (zoomEntryPending.value && !zoomActive.value) discardZoom('capture')
      hideUiForCapture.value = true
      commitCurrentTextBox()
      // Finish (do not drop) an in-progress stroke so Alt+D includes it.
      finishActivePointerInteraction()
      cancelSelectGestures()
      clearSelection()
      textBoxPos.value = null
      showQuickColors.value = false
      disposeTooltip()
      // Alt+S while zoomed captures what is on screen: the magnified view and its ink.
      // The zoom stays on, so Esc in the capture UI returns to it.
      if (zoomActive.value && (await submitZoomCaptureFrame())) return
      // Overlay is excluded from BitBlt — export a tight ink bounds payload
      // immediately so Rust can publish the pin buffer without a full-screen PNG.
      let payload: {
        pngBase64?: string | null
        rgbaBase64?: string | null
        width?: number
        height?: number
        offsetX?: number
        offsetY?: number
      } = { pngBase64: null }
      try {
        const layer = exportCaptureInkLayer(whiteboardMode.value ? whiteboardBoardFill.value : undefined)
        if (layer) {
          payload = {
            pngBase64: layer.pngBase64 ?? null,
            rgbaBase64: layer.rgbaBase64 ?? null,
            width: layer.width,
            height: layer.height,
            offsetX: layer.offsetX,
            offsetY: layer.offsetY,
          }
        }
      } catch (err) {
        console.error('Failed to export capture ink:', err)
      }
      // Never submit an explicit empty layer on IPC failure: that unblocks Rust
      // with "confirmed empty" and Alt+D pins a bare desktop while the hold
      // still shows live ink. Retry once; if both fail, let the wait time out.
      try {
        await invoke('submit_capture_ink', payload)
      } catch (err) {
        console.error('Failed to submit capture ink:', err)
        try {
          await invoke('submit_capture_ink', payload)
        } catch (retryErr) {
          console.error('Retry submit capture ink failed:', retryErr)
        }
      }
    } finally {
      capturePrepareInFlight = false
    }
  }
  registerListener(
    listen('capture-prepare', () => {
      void submitCaptureInk()
    }),
  )
  const onDomCapturePrepare = () => {
    void submitCaptureInk()
  }
  window.addEventListener('marketon-capture-prepare', onDomCapturePrepare)
  unlisteners.push(() => {
    window.removeEventListener('marketon-capture-prepare', onDomCapturePrepare)
  })
  registerListener(
    listen('capture-ended', () => {
      hideUiForCapture.value = false
      zoomExitRestoring.value = false
      clearLocalCaptureFrame()
      // Alt+S can end a pending zoom entry; the session continues without the zoom,
      // so the panel it hid has to come back. A capture taken *inside* the zoom leaves
      // the zoom up, and `restoreToolbarAfterZoom` keeps the panel hidden for it.
      restoreToolbarAfterZoom()
    }),
  )

  registerListener(
    listenForOverlayMode((mode, revision) => {
      const previousMode = lastOverlayMode
      lastOverlayMode = mode
      zoomExitRestoring.value = false
      // Leaving the drawing session in any way (Esc, toolbar exit, click-through, global
      // shortcut) ends zoom first, so the hide / preserve logic below sees the real scene.
      if (mode !== 'drawing' && (zoomActive.value || zoomEntryPending.value)) {
        discardZoom('mode-change')
        // Click-through keeps the session on screen, so the pinned panel comes back;
        // hidden / preserved take both away and wait for the next drawing entry.
        if (mode === 'penetration') restoreToolbarAfterZoom()
        else toolbarHiddenForZoom = false
      }
      logSessionEvent('overlay mode changed', { from: previousMode, to: mode })
      penetrationMode.value = mode === 'penetration'
      preservedMode.value = mode === 'preserved'
      // Keeping the ink on screen ends the session exactly like hiding the overlay does;
      // only the window stays visible (and click-through) instead of being hidden.
      const sessionEnded = mode === 'hidden' || mode === 'preserved'
      if (mode === 'drawing') {
        customCursorPositionReady.value = false
        overlayLayoutReady.value = false
      } else if (sessionEnded) {
        customCursorPositionReady.value = true
      }
      active.value = mode === 'drawing'
      showQuickColors.value = false
      // A shortcut-driven exit can leave an open text box behind. When the ink is kept, the
      // typed text belongs on that canvas instead of vanishing with the editor (Esc commits
      // it in `exitDrawing` before the mode change).
      if (mode === 'preserved') commitCurrentTextBox()
      textBoxPos.value = null
      if (sessionEnded) {
        // Remember this session's CSS size so the next activate does not treat a
        // stale WebView2 viewport (previous monitor) as already settled.
        if (window.innerWidth > 0 && window.innerHeight > 0) {
          staleViewportKey = viewportLayoutKey()
        }
        abortActivePointerInteraction()
        resetSelectAllPress()
        flushPersistLineWidths()
        flushPersistDrawingStyle()
        whiteboardMode.value = false
        void syncWhiteboardMode(false)
        toolbarPanelHovered.value = false
        toolbarPanelDragging.value = false
        showToolbarPopup.value = false
        toolbarHiddenForZoom = false
        if (!preserveDrawings.value) {
          hardReset()
          logActionEvent('canvas hard reset', { reason: 'exit-drawing' })
        } else {
          cancelSelectGestures()
          clearSelection()
        }
      } else if (mode === 'drawing') {
        toolbarPanelHovered.value = false
        toolbarPanelDragging.value = false
        const freshEntry = previousMode === 'hidden' || previousMode === 'preserved'
        if (!toolbarPinned.value && freshEntry) {
          showToolbarPopup.value = false
        }
        if (freshEntry) {
          // With auto-revert enabled, every entry starts from the pen instead of
          // the tool left over from the previous drawing session.
          const entryTool = toolOnDrawingEntry(autoRevertToPen.value)
          if (entryTool !== null) {
            toolBeforeModifier = null
            currentTool.value = entryTool
          }
          // A session opened by the zoom shortcut magnifies the screen, never the whiteboard.
          if (!zoomEntryPending.value) applyDefaultEntryOnActivate()
        }
        void (async () => {
          await scheduleOverlayResize()
          if (disposed || revision !== modeRevision) return
          void syncModeIpc('confirm_drawing_entry', revision)
          await seedPointerPosition()
          if (disposed || revision !== modeRevision) return
          customCursorPositionReady.value = true
          await refreshCustomCursorPosition()
          // Keep the open space-popup where it is when toggling click-through.
          if (previousMode !== 'penetration') {
            await syncOpenToolbarPopupWindow()
          }
        })()
      } else if (mode === 'penetration') {
        abortActivePointerInteraction()
        clearSelection()
      }
      syncOverlayStateToToolbar()
    }),
  )

  registerListener(
    listen<ToolbarAction>(TOOLBAR_ACTION_EVENT, (event) => {
      void handleToolbarAction(event.payload)
    }),
  )

  registerListener(
    listen<boolean>('clear-drawing', (event) => {
      // Finish in-progress stroke/drag so clearAll is not a no-op on an empty history
      // (first stroke still in currentAction) and pointer state is not left stuck.
      if (event.payload === true) {
        if (isDrawing.value || isDragging || isMarqueeSelecting || capturedPointerId !== null) {
          finishActivePointerInteraction()
        }
        clearAll()
        logActionEvent('canvas cleared', { reason: 'clear-drawing-event' })
      } else {
        if (isDrawing.value || isDragging || isMarqueeSelecting || capturedPointerId !== null) {
          abortActivePointerInteraction()
        }
        hardReset()
        logActionEvent('canvas hard reset', { reason: 'clear-drawing-event' })
      }
      syncOverlayStateToToolbar()
    }),
  )

  registerListener(
    listen<{ restoreMode?: string }>('zoom-toggle', (event) => {
      if (zoomActive.value || zoomEntryPending.value) {
        logActionEvent('zoom exit requested', { reason: 'global-shortcut' })
        void exitZoom('shortcut')
        return
      }
      logActionEvent('zoom requested', { reason: 'global-shortcut', from: event.payload?.restoreMode })
      void startZoom(normalizeZoomRestoreMode(event.payload?.restoreMode))
    }),
  )

  registerListener(
    listen('toolbar-window-closed', () => {
      toolbarPanelHovered.value = false
      toolbarPanelDragging.value = false
      showToolbarPopup.value = false
    }),
  )

  registerListener(
    listen<PinHover>(PIN_HOVER_EVENT, ({ payload: { label, hovered } }) => {
      if (hovered) hoveredPin.value = label
      else if (hoveredPin.value === label) hoveredPin.value = null
    }),
  )

  registerListener(
    listen<boolean>(TOOLBAR_PANEL_HOVER_EVENT, (event) => {
      if (isMacOS()) return
      if (!event.payload && toolbarPanelDragging.value) return
      toolbarPanelHovered.value = event.payload
    }),
  )

  registerListener(
    listen<boolean>(TOOLBAR_DRAGGING_EVENT, (event) => {
      toolbarPanelDragging.value = event.payload
      if (event.payload) {
        toolbarPanelHovered.value = true
      }
    }),
  )

  registerListener(
    listen(TOOLBAR_POINTER_UP_EVENT, () => {
      // A toolbar click between two V presses is not a double-press.
      resetSelectAllPress()
      if (pendingPress || isDrawing.value || isDragging || isMarqueeSelecting || capturedPointerId !== null) {
        finishActivePointerInteraction()
      }
    }),
  )

  registerListener(
    listen<number>(TOOLBAR_PANEL_HEIGHT_EVENT, (event) => {
      rememberToolbarPanelHeight(event.payload)
    }),
  )
})

onUnmounted(() => {
  disposed = true
  pendingPress = null
  resetRmbEraseGesture()
  cancelLassoHitPreview()
  flushPersistSelectionMode()
  stopPenRawUpdates()
  window.removeEventListener('pointermove', onGlobalPointerMove)
  window.removeEventListener('pointerup', onGlobalPointerUp)
  window.removeEventListener('pointercancel', onGlobalPointerUp)
  window.removeEventListener('resize', debouncedResize)
  stopThemeWatch?.()
  stopThemeWatch = null
  if (resizeTimer) {
    clearTimeout(resizeTimer)
    resizeTimer = null
  }
  flushPersistLineWidths()
  flushPersistDrawingStyle()
  dprMediaQuery?.removeEventListener('change', onDprChange)
  dprMediaQuery = null
  window.removeEventListener('blur', onWindowBlur)
  window.removeEventListener('keydown', onKeyDown)
  window.removeEventListener('keyup', onKeyUp)
  if (hoverRafId !== null) {
    cancelAnimationFrame(hoverRafId)
    hoverRafId = null
  }
  stopMacPointerPoll()
  setMacOverlaySystemCursorHidden(false)
  if (isMacOS()) {
    void invoke('set_overlay_ignore_cursor_events', { ignore: false }).catch(() => {})
  }
  unlisteners.forEach((fn) => fn())
  resetCopyModifierState()
  disposeTooltip()
  if (boardBakeTimer !== null) clearTimeout(boardBakeTimer)
  destroy()
})

let isCopying = false

async function toggleWhiteboardFromToolbar() {
  if (whiteboardMode.value) {
    exitWhiteboardMode()
  } else {
    await enterWhiteboardMode()
  }
}

function copyFromToolbar() {
  if (whiteboardMode.value) {
    void copyWhiteboard('toolbar')
  } else {
    void copyScreen('toolbar')
  }
}

/** Select every annotation (Ctrl/⌘+A). */
function selectAllAnnotations(reason: 'keyboard' | 'toolbar'): number {
  // A live stroke, marquee, drag, or reshape owns the selection until pointer-up.
  if (isDrawing.value || isMarqueeSelecting || isDragging) return 0
  // A selection only makes sense with the Select tool; Ctrl+A with something selected
  // switches to it so the frames can be dragged, rotated, or deleted straight away.
  const selectionBefore = [...selectedActions.value]
  const count = selectAll()
  if (count > 0 && currentTool.value !== 'select') currentTool.value = 'select'
  pushSelectionUndo(selectionBefore)
  if (count === 0) {
    logActionEvent('selection all', { reason, count: 0 })
    showTip(t('overlay.nothingToSelect'))
    return 0
  }
  logActionEvent('selection all', { reason, count })
  showTip(t('overlay.selectedAll', { count: String(count) }))
  return count
}

/**
 * Double-press V: select every annotation, or clear the selection when every
 * annotation is already selected. Ctrl/⌘+A keeps the plain select-all behaviour.
 */
function toggleSelectAllAnnotations(reason: 'keyboard'): number {
  // A live stroke, marquee, drag, or reshape owns the selection until pointer-up.
  if (isDrawing.value || isMarqueeSelecting || isDragging) return 0
  const selectionBefore = [...selectedActions.value]
  const result = toggleSelectAll()
  pushSelectionUndo(selectionBefore)
  if (result.cleared) {
    clearSelectionHover()
    logActionEvent('selection cleared', { reason, shortcut: 'v v' })
    showTip(t('overlay.selectionCleared'))
    return 0
  }
  if (result.count > 0 && currentTool.value !== 'select') currentTool.value = 'select'
  if (result.count === 0) {
    logActionEvent('selection all', { reason, count: 0 })
    showTip(t('overlay.nothingToSelect'))
    return 0
  }
  logActionEvent('selection all', { reason, count: result.count })
  showTip(t('overlay.selectedAll', { count: String(result.count) }))
  return result.count
}

/** Label for the active Select shape, reused by the entry tip and the V toggle tip. */
function selectionModeLabel(): string {
  return t(selectionMode.value === 'lasso' ? 'overlay.selectionModeLasso' : 'overlay.selectionModeRect')
}

function showSelectionModeTip() {
  showTip(selectionModeLabel())
}

/** Re-press V / re-click Select: switch rectangle box-select ↔ free-form lasso. */
function cycleSelectionModeAndTip(reason: 'keyboard' | 'toolbar'): boolean {
  // A live gesture keeps the shape it started with.
  if (isDrawing.value || isMarqueeSelecting || isDragging) return false
  const mode = cycleSelectionMode()
  logActionEvent('selection mode cycled', { reason, mode })
  showTip(selectionModeLabel())
  schedulePersistSelectionMode(mode)
  return true
}

async function persistSelectionMode(mode: SelectionMode, generation: number) {
  try {
    const cfg = await invoke<AppConfig>('get_config')
    // A newer V press superseded this save while we were reading the config.
    if (generation !== selectionModeSaveGeneration) return
    if (!cfg.general) return
    cfg.general.selectionMode = mode
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save selection mode:', error)
    logActionEvent('selection mode save failed', { mode, error: String(error) }, 'error')
  } finally {
    if (generation === selectionModeSaveGeneration) selectionModePendingSave = false
  }
}

/** Debounce rapid V presses so only the final rectangle/lasso choice hits the config. */
function schedulePersistSelectionMode(mode: SelectionMode) {
  selectionModePendingSave = true
  const generation = ++selectionModeSaveGeneration
  if (selectionModeSaveTimer !== null) clearTimeout(selectionModeSaveTimer)
  selectionModeSaveTimer = setTimeout(() => {
    selectionModeSaveTimer = null
    void persistSelectionMode(mode, generation)
  }, 250)
}

function flushPersistSelectionMode() {
  if (selectionModeSaveTimer === null) return
  clearTimeout(selectionModeSaveTimer)
  selectionModeSaveTimer = null
  void persistSelectionMode(selectionMode.value, selectionModeSaveGeneration)
}

/**
 * Mod+C: a selection copies its vectors (so they can be pasted back 1:1); with
 * nothing selected we keep the original "copy screen / whiteboard" behaviour.
 */
function copySelectionOrScreen(reason: 'keyboard' | 'toolbar'): number {
  const count = copySelection()
  if (count > 0) {
    logActionEvent('selection copied', { reason, count })
    showTip(t('overlay.copiedSelection', { count: String(count) }))
    return count
  }
  if (whiteboardMode.value) {
    void copyWhiteboard(reason)
  } else {
    void copyScreen(reason)
  }
  return 0
}

/**
 * Mod+V: paste the vector clipboard and switch to the select tool so the new
 * copies can be dragged into place straight away.
 */
function pasteFromClipboard(reason: 'keyboard' | 'toolbar') {
  if (!hasCopiedActions()) return
  const count = pasteClipboard()
  if (count === 0) return
  // Only switch once the paste landed, so an empty clipboard cannot yank the tool.
  if (currentTool.value !== 'select') currentTool.value = 'select'
  logActionEvent('selection pasted', { reason, count })
  showTip(t('overlay.pastedSelection', { count: String(count) }))
}

function onPointerLeave(e: PointerEvent) {
  if (isDrawing.value || isDragging || isMarqueeSelecting) return
  setSelectionHover(null)
  onPointerUp(e)
}

async function copyScreen(reason = 'unknown') {
  // The screen under a zoom is not what the user sees; copy the magnified view instead.
  if (zoomActive.value) {
    await copyZoomView(reason)
    return
  }
  if (isCopying) {
    logDiagnostic('copy', 'copyScreen skipped', { reason, cause: 'already-copying' }, 'warn')
    return
  }
  logDiagnostic('copy', 'copyScreen invoked', { reason })
  isCopying = true
  try {
    // Hide overlay-local chrome (cursor tip, quick colors, text box). The independent
    // toolbar window is excluded inside Rust `copy_screen` (hide / display affinity).
    hideUiForCapture.value = true
    showQuickColors.value = false
    disposeTooltip()
    await nextTick()
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 32))),
    )
    await invoke('copy_screen')
    logDiagnostic('copy', 'clipboard tip shown', { type: 'screen', reason })
    showTip(t('overlay.copiedToClipboard'))
  } catch (err) {
    console.error('Copy screen failed:', err)
    logDiagnostic('copy', 'copyScreen failed', { reason, error: String(err) }, 'error')
    showTip(t('overlay.copyFailed'))
  } finally {
    hideUiForCapture.value = false
    isCopying = false
  }
}

async function copyWhiteboard(reason = 'unknown') {
  if (isCopying) {
    logDiagnostic('copy', 'copyWhiteboard skipped', { reason, cause: 'already-copying' }, 'warn')
    return
  }
  isCopying = true
  try {
    const png = await exportClipboardPng(whiteboardBoardFill.value)
    if (!png) {
      logDiagnostic('copy', 'copyWhiteboard skipped', { reason, cause: 'empty-canvas' }, 'warn')
      return
    }

    logDiagnostic('copy', 'copyWhiteboard invoked', { reason })
    await invoke('copy_whiteboard', png)
    logDiagnostic('copy', 'clipboard tip shown', { type: 'whiteboard', reason })
    showTip(t('overlay.copiedToClipboard'))
  } catch (err) {
    console.error('Copy whiteboard failed:', err)
    logDiagnostic('copy', 'copyWhiteboard failed', { reason, error: String(err) }, 'error')
    showTip(t('overlay.copyFailed'))
  } finally {
    isCopying = false
  }
}

/**
 * Alt+S during zoom: hand Rust the opaque magnified view (+ ink) as the layer to bake
 * over the desktop. Raw RGBA over binary IPC: a 4K PNG encode would not fit the
 * capture's ink wait. Returns false when nothing could be exported (plain ink path).
 */
async function submitZoomCaptureFrame(): Promise<boolean> {
  let pixels: Uint8Array<ArrayBuffer> | null = null
  let width = 0
  let height = 0
  try {
    const view = zoomLayerRef.value?.viewCanvas() ?? null
    if (!view || view.width < 1 || view.height < 1) return false
    // GPU canvas: composing the view and the ink stays on the GPU (no readback yet).
    const canvas = document.createElement('canvas')
    canvas.width = view.width
    canvas.height = view.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return false
    ctx.drawImage(view, 0, 0)
    const ink = historyCanvasRef.value
    if (ink && ink.width > 0 && ink.height > 0) ctx.drawImage(ink, 0, 0, canvas.width, canvas.height)
    // Show this frame in the capture UI right away, then let it paint before the
    // full-frame readback below blocks the main thread.
    setLocalCaptureFrame(canvas)
    await nextPaint()
    width = canvas.width
    height = canvas.height
    const data = ctx.getImageData(0, 0, width, height).data
    // A view, not a copy: the dimensions travel in headers instead of a prefix.
    pixels = new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength)
  } catch (err) {
    console.error('Failed to export zoom capture frame:', err)
    clearLocalCaptureFrame()
    return false
  }
  // Same rule as the ink path: retry once, never submit an empty layer on failure.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await invoke('submit_capture_frame', pixels, { headers: captureFrameHeaders(width, height) })
      return true
    } catch (err) {
      console.error('Failed to submit zoom capture frame:', err)
    }
  }
  // The plain-ink fallback would publish the unzoomed desktop with magnified ink on
  // top, so drop the capture instead of handing back a wrong screenshot.
  await abortZoomCapture()
  return true
}

/** Stop an Alt+S whose magnified frame could not reach Rust, and explain why. */
async function abortZoomCapture() {
  clearLocalCaptureFrame()
  try {
    const generation = await invoke<number>('get_capture_generation')
    await invoke('capture_cancel', { generation })
  } catch (err) {
    console.error('Failed to cancel the zoom capture:', err)
  }
  showTip(t('overlay.zoomCaptureFailed'))
}

/** Resolve after the browser had a chance to paint (rAF, with a timer fallback). */
function nextPaint(): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      resolve()
    }
    requestAnimationFrame(() => setTimeout(finish, 0))
    // Hidden or throttled webviews may not run rAF; never stall the capture on it.
    setTimeout(finish, 50)
  })
}

/** Magnified view + the ink drawn on it, as one image on the clipboard. */
async function copyZoomView(reason = 'unknown') {
  if (isCopying) return
  isCopying = true
  try {
    const view = zoomLayerRef.value?.viewCanvas() ?? null
    const png = await exportClipboardPng(undefined, view)
    if (!png) return
    await invoke('copy_whiteboard', png)
    logDiagnostic('copy', 'clipboard tip shown', { type: 'zoom', reason })
    showTip(t('overlay.copiedToClipboard'))
  } catch (err) {
    console.error('Copy zoom view failed:', err)
    logDiagnostic('copy', 'copyZoomView failed', { reason, error: String(err) }, 'error')
    showTip(t('overlay.copyFailed'))
  } finally {
    isCopying = false
  }
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/**
 * Wait until the drawing session the zoom shortcut opened has a settled layout.
 * Polls with timers: a just-shown overlay webview may still throttle rAF.
 */
async function waitForZoomSession(token: number, timeoutMs = 1500): Promise<boolean> {
  const POLL_MS = 16
  for (let waited = 0; waited <= timeoutMs; waited += POLL_MS) {
    if (token !== zoomStartToken) return false
    if (active.value && overlayLayoutReady.value && !props.captureActive && !hideUiForCapture.value) return true
    await delay(POLL_MS)
  }
  return false
}

/** Frozen screen for the zoom: desktop frame (or the whiteboard fill) with the ink on top. */
async function buildZoomSource(): Promise<HTMLCanvasElement> {
  const ink = historyCanvasRef.value
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('2D canvas unavailable')
  if (whiteboardMode.value) {
    // Nothing to read from the desktop: the board is our own fill.
    canvas.width = Math.max(1, ink?.width ?? Math.round(window.innerWidth * (window.devicePixelRatio || 1)))
    canvas.height = Math.max(1, ink?.height ?? Math.round(window.innerHeight * (window.devicePixelRatio || 1)))
    // Same surface as the live grid layer, so the frozen dots land where the live ones were.
    const dpr = ink ? getEffectiveDpr() : window.devicePixelRatio || 1
    paintWhiteboardFill(ctx, whiteboardBoardFill.value, canvas.width, canvas.height, dpr)
  } else {
    const body = await invoke<ArrayBuffer | Uint8Array | number[]>('zoom_capture')
    const frame = parseZoomFrame(body)
    if (!frame) throw new Error('Malformed zoom frame')
    canvas.width = frame.width
    canvas.height = frame.height
    ctx.putImageData(new ImageData(frame.pixels, frame.width, frame.height), 0, 0)
  }
  // The overlay is excluded from the desktop read, so composite our own ink back in.
  if (ink && ink.width > 0 && ink.height > 0) {
    ctx.drawImage(ink, 0, 0, canvas.width, canvas.height)
  }
  return canvas
}

/** Leave every in-progress gesture / panel so the scene can be swapped cleanly. */
function settleUiForZoomSwap() {
  if (isDrawing.value || isDragging || isMarqueeSelecting || capturedPointerId !== null) {
    abortActivePointerInteraction()
  }
  cancelSelectGestures()
  clearSelection()
  showQuickColors.value = false
  showToolbarPopup.value = false
  disposeTooltip()
}

async function startZoom(restoreMode: ZoomRestoreMode) {
  const token = ++zoomStartToken
  zoomExitRestoring.value = false
  zoomEntryPending.value = true
  zoomRestoreMode = restoreMode
  try {
    // The panel would sit on the frozen screen and in the frame the zoom reads.
    await hideToolbarForZoom()
    if (!(await waitForZoomSession(token))) {
      if (token === zoomStartToken) throw new Error('drawing session not ready')
      return
    }
    // Keep typed text: it belongs to the real scene and becomes part of the frozen frame.
    commitCurrentTextBox()
    textBoxPos.value = null
    settleUiForZoomSwap()
    const source = await buildZoomSource()
    if (token !== zoomStartToken || !active.value) return
    zoomScene = stashScene()
    zoomHadDrawings = false
    zoomInitialScale.value = initialZoomLevel(lastZoomLevel)
    zoomSource.value = source
    zoomFocus.value = { x: lastPointerX, y: lastPointerY }
    zoomPhase.value = 'pan'
    logSessionEvent('zoom entered', { from: restoreMode, whiteboard: whiteboardMode.value })
    if (consumeZoomHintShow()) showTip(t('overlay.zoomHint'))
  } catch (err) {
    if (token !== zoomStartToken) return
    console.error('Zoom failed:', err)
    logDiagnostic('zoom', 'zoom start failed', { error: String(err) }, 'error')
    if (zoomRestoreMode !== 'drawing') zoomExitRestoring.value = true
    discardZoom('start-failed')
    finishZoomSession()
    // After the discard: it settles the UI and would clear a tip shown before it.
    showTip(t('overlay.zoomFailed'))
  } finally {
    if (token === zoomStartToken) zoomEntryPending.value = false
  }
}

/** Left click while panning: freeze the magnified view and draw on it. */
function onZoomLock(point: ZoomPoint) {
  if (zoomPhase.value !== 'pan') return
  zoomPhase.value = 'draw'
  lastPointerX = point.x
  lastPointerY = point.y
  logActionEvent('zoom view locked', { reason: 'pointer' })
  void refreshCustomCursorPosition()
}

/**
 * Esc or the wheel while drawing on the frozen view: keep what was drawn by baking it
 * into the frozen frame, then pan / zoom again (the baked ink moves with the content).
 */
function resumeZoomPanning(reason: 'keyboard' | 'wheel', wheel?: WheelEvent) {
  if (zoomPhase.value !== 'draw') return
  settleUiForZoomSwap()
  const baked = bakeZoomDrawings()
  if (baked) zoomHadDrawings = true
  zoomPhase.value = 'pan'
  logActionEvent('zoom panning resumed', { reason, baked })
  if (wheel) zoomLayerRef.value?.zoomByWheel(wheel)
}

/** Paint the temporary zoom scene into the frozen frame at the spot it was drawn on. */
function bakeZoomDrawings(): boolean {
  if (!canClear.value) return false
  const source = zoomSource.value
  const ink = historyCanvasRef.value
  const layer = zoomLayerRef.value
  const ctx = source?.getContext('2d')
  if (!source || !ink || !layer || !ctx || ink.width < 1 || ink.height < 1) return false
  const dest = viewRectToSourcePixels(
    layer.viewRect(),
    { width: window.innerWidth, height: window.innerHeight },
    { width: source.width, height: source.height },
  )
  if (dest.width <= 0 || dest.height <= 0) return false
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(ink, 0, 0, ink.width, ink.height, dest.x, dest.y, dest.width, dest.height)
  // The ink now lives in the frame; the stashed pre-zoom scene is untouched.
  hardReset()
  layer.refresh()
  return true
}

/** Short feedback for every zoom step, so the level and the limits are visible. */
function onZoomChange(change: { scale: number; limit: 'max' | 'min' | null }) {
  lastZoomLevel = change.scale
  const level = formatZoomLevel(change.scale)
  if (change.limit === 'max') showTip(t('overlay.zoomMax', { level }))
  else if (change.limit === 'min') showTip(t('overlay.zoomMin'))
  else showTip(t('overlay.zoomLevel', { level }))
}

/** Drop the zoom (temporary scene included) and bring back the annotations from before. */
function discardZoom(reason: string) {
  zoomStartToken++
  zoomEntryPending.value = false
  zoomExiting = false
  // The frame capture hid the real pins (they are in the frozen frame). Bring them back
  // on every way out, including a start that was cancelled after the capture.
  invoke('zoom_release_pins').catch((err) => {
    console.error('Failed to show pins after zoom:', err)
  })
  if (!zoomActive.value && !zoomScene) return
  settleUiForZoomSwap()
  // Text typed on the zoomed view goes away with it.
  if (textBoxPos.value) commitCurrentTextBox(true)
  textBoxPos.value = null
  zoomPhase.value = 'off'
  zoomSource.value = null
  if (zoomScene) {
    restoreScene(zoomScene)
    zoomScene = null
  }
  logSessionEvent('zoom exited', { reason })
  syncOverlayStateToToolbar()
}

/** Return the session to the mode it had before the zoom shortcut. */
function finishZoomSession() {
  const mode = zoomRestoreMode
  zoomRestoreMode = 'drawing'
  // Called for 'drawing' too: Rust also puts the pins back above the overlay.
  invoke('zoom_finish', { restoreMode: mode }).catch((err) => {
    zoomExitRestoring.value = false
    console.error('Failed to restore overlay mode after zoom:', err)
  })
  // Drawing / click-through keep the session on screen, where a pinned panel belongs;
  // hidden / preserved take it away in Rust right after `zoom_finish`.
  if (mode === 'drawing' || mode === 'penetration') restoreToolbarAfterZoom()
  else toolbarHiddenForZoom = false
}

async function exitZoom(reason: 'keyboard' | 'shortcut') {
  if (zoomExiting) return
  const layer = zoomLayerRef.value
  // Zoom back out to 1x first: the frozen frame then matches the live screen underneath.
  if (zoomPhase.value === 'pan' && layer) {
    const token = zoomStartToken
    zoomExiting = true
    try {
      await layer.animateOut()
    } finally {
      zoomExiting = false
    }
    // A mode change or capture discarded the zoom during the animation.
    if (token !== zoomStartToken) return
  }
  const droppedDrawings = zoomHadDrawings || (zoomPhase.value === 'draw' && canClear.value)
  if (zoomRestoreMode !== 'drawing') zoomExitRestoring.value = true
  discardZoom(reason)
  finishZoomSession()
  if (droppedDrawings) showTip(t('overlay.zoomDrawingsDiscarded'))
}

function exitDrawing(reason: 'keyboard' | 'toolbar' | 'unknown' = 'unknown') {
  logActionEvent('exit drawing', { reason })
  commitCurrentTextBox()
  showQuickColors.value = false
  textBoxPos.value = null
  invoke('exit_drawing')
}
</script>

<template>
  <div
    ref="containerRef"
    class="fixed top-0 left-0 w-screen h-screen z-99999"
    :class="[active ? 'pointer-events-auto' : 'pointer-events-none']"
    :style="[
      active || zoomEntryPending ? { cursor: canvasCursor } : undefined,
      whiteboardMode ? whiteboardColorStyle : undefined,
    ]"
  >
    <!-- Dot grid: one tiled layer under the zoom frame and the ink, so strokes never repaint it.
         Its box is the whole cells of the grid, which the style positions. -->
    <div
      v-if="whiteboardMode && whiteboardGridLayerStyle"
      data-whiteboard-grid
      class="absolute pointer-events-none"
      style="contain: strict"
      :style="whiteboardGridLayerStyle"
    />
    <!-- Static zoom: above the canvases while panning, the still backdrop while drawing. -->
    <ZoomLayer
      v-if="zoomPhase !== 'off' && zoomSource"
      ref="zoomLayerRef"
      :source="zoomSource"
      :phase="zoomPhase"
      :initial-focus="zoomFocus"
      :initial-scale="zoomInitialScale"
      @lock="onZoomLock"
      @zoom-change="onZoomChange"
    />
    <!-- A plain board keeps its opaque ink canvas; a dotted one lets the grid layer show
         through, the way the frozen zoom frame already does. -->
    <canvas
      ref="historyCanvasRef"
      class="absolute top-0 left-0 w-full h-full pointer-events-none"
      style="contain: strict"
      :style="whiteboardMode && !zoomActive && !whiteboardGridLayerStyle ? whiteboardColorStyle : undefined"
    />
    <canvas
      ref="previewCanvasRef"
      class="absolute top-0 left-0 w-full h-full touch-none"
      style="contain: strict"
      :style="{ cursor: canvasCursor }"
      @pointerdown="onPointerDown"
      @dblclick="onDoubleClick"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointerleave="onPointerLeave"
      @contextmenu.prevent="onContextMenu"
      @wheel="onWheel"
    />

    <!-- Custom cursor element: SVG rendered in DOM, positioned via transform -->
    <div
      v-show="showCustomCursor"
      ref="cursorEl"
      class="fixed top-0 left-0 pointer-events-none select-none drop-shadow-md"
      style="z-index: 100010; will-change: transform"
    >
      <!-- Pen: icon or centered color dot (press 1 again / re-click toolbar to cycle).
           Path geometry is pre-rotated so 0° points straight up; the setting rotates directly. -->
      <svg
        v-if="currentTool === 'pen' && penCursorStyle === 'pen'"
        :width="cursorGlyphPx"
        :height="cursorGlyphPx"
        viewBox="0 0 1024 1024"
        xmlns="http://www.w3.org/2000/svg"
        :style="{ display: 'block', overflow: 'visible', filter: cursorGlyphFilter }"
      >
        <g :transform="`rotate(${penCursorRotation} 388 846)`">
          <path
            d="M315.082 276.253L314.986 709.374l87.451 132.893l87.209 -132.884L489.646 276.291z"
            fill="#FFDCB3"
          ></path>
          <path d="M315.013 249.962l174.6 0.003L489.606 683.065l-174.601 -0.003z" fill="#FECD44"></path>
          <path d="M374.151 799.101l28.286 43.166l28.341 -43.134z" fill="#AEABA8"></path>
          <path d="M402.437 842.267l29.03 -132.865l12.068 -42.712l46.111 42.693z" fill="#CC9D71"></path>
          <!-- Pen tip: bound to currentColor -->
          <path d="M411.89 799.196l-9.452 43.072l28.341 -43.134z" :fill="currentColor"></path>
          <path d="M373.26 709.326l29.177 132.941l29.03 -132.865l-14.834 -51.198l-35.449 16.137z" fill="#F0BF92"></path>
          <!-- Pen body stripe: dynamic color for better visibility -->
          <path
            d="M373.26 709.326s-13.01 -11.949 -29.111 -11.997c-16.101 -0.047 -29.067 12.016 -29.067 12.016l0 -433.091l58.178 -0.019l0 433.091z"
            :fill="currentColor"
            opacity="0.6"
          ></path>
          <path
            d="M431.468 709.402s-12.502 -11.998 -29.111 -11.997c-16.609 0.001 -29.067 12.016 -29.067 12.016l0 -433.091l58.178 -0.019l0 433.091z"
            :fill="currentColor"
            opacity="0.8"
          ></path>
          <path
            d="M489.646 709.383s-13.958 -11.976 -29.111 -11.997s-29.067 12.016 -29.067 12.016l0 -433.091L489.646 276.291L489.646 709.383z"
            :fill="currentColor"
          ></path>
          <path d="M392.972 799.163l9.465 43.104l9.452 -43.072z" fill="#63585B"></path>
          <!-- Pen cap: follows currentColor -->
          <path
            d="M489.646 276.291l-174.564 -0.038l0.02 -41.79c-0.049 -48.246 39.122 -87.339 87.301 -87.263c48.246 -0.049 87.31 39.026 87.263 87.301L489.646 276.291z"
            :fill="currentColor"
          ></path>
          <!-- Divider between cap and body: white by default, black when pen color is white -->
          <g
            :fill="currentColor.toUpperCase() === '#FFFFFF' ? '#333333' : '#FFFFFF'"
            :stroke="currentColor.toUpperCase() === '#FFFFFF' ? '#333333' : '#FFFFFF'"
            stroke-width="32"
            stroke-linejoin="round"
          >
            <path d="M305.907 249.978l192.9 0.003l0 26.3l-192.9 -0.003z"></path>
            <path d="M305.875 276.293l0.001 -26.3l64.3 0.001l0 26.3z"></path>
            <path d="M370.189 276.248l0 -26.3l64.3 0.002l0 26.299z"></path>
          </g>
          <path
            d="M447.741 181.456c10.907 9.137 16.731 20.122 18.27 18.3s-1.762 -15.868 -12.765 -24.976c-10.907 -9.137 -25.247 -9.925 -26.786 -8.103c-1.443 1.794 10.374 5.642 21.281 14.779z"
            fill="#FFFFFF"
          ></path>
          <path d="M373.253 293.159l0.008 -16.925l-58.178 0.019l-0.088 25.306z" fill="#7898E3"></path>
          <path d="M431.387 284.692l0.052 -8.477l-58.178 0.019l-0.008 16.925z" fill="#3463D9"></path>
          <path d="M489.646 276.291l-58.207 -0.076l-0.052 8.477z" fill="#1A46AB"></path>
        </g>
      </svg>
      <svg
        v-else-if="currentTool === 'pen'"
        :width="cursorGlyphPx"
        :height="cursorGlyphPx"
        viewBox="0 0 16 16"
        xmlns="http://www.w3.org/2000/svg"
        style="display: block; overflow: visible"
      >
        <circle cx="8" cy="8" r="4.5" fill="black" fill-opacity="0.35" />
        <circle cx="8" cy="8" r="3.5" :fill="currentColor" />
        <circle
          cx="8"
          cy="8"
          r="3.5"
          fill="none"
          :stroke="currentColor.toUpperCase() === '#FFFFFF' ? '#333333' : '#FFFFFF'"
          stroke-opacity="0.85"
          stroke-width="1"
        />
      </svg>

      <!-- Highlighter: custom SVG icon -->
      <svg
        v-else-if="currentTool === 'highlighter'"
        :width="cursorGlyphPx"
        :height="cursorGlyphPx"
        viewBox="0 0 1024 1024"
        xmlns="http://www.w3.org/2000/svg"
        :style="{ display: 'block', overflow: 'visible', filter: cursorGlyphFilter }"
      >
        <path
          d="M312.32 829.013333a4.266667 4.266667 0 0 0 4.778667-0.853333l40.106666-40.106667a4.266667 4.266667 0 0 0 0-6.016l-114.602666-114.645333a4.266667 4.266667 0 0 0-6.016 0l-83.2 83.114667a4.266667 4.266667 0 0 0 1.28 6.912l157.653333 71.68v-0.042667z m220.288-382.208a32 32 0 0 0 45.226667 45.226667l162.474666-162.432a32 32 0 0 0-45.226666-45.269333l-162.474667 162.474666z"
          :fill="currentColor"
        ></path>
        <path
          d="M384.426667 748.8a40.533333 40.533333 0 0 0 57.301333 0l77.312-77.269333a10.666667 10.666667 0 0 1 3.114667-2.133334l97.450666-44.714666c8.021333-3.712 15.36-8.789333 21.674667-15.061334l231.893333-231.893333a74.666667 74.666667 0 0 0 0-105.6L752.512 151.466667a74.666667 74.666667 0 0 0-105.6 0L415.018667 383.36a74.666667 74.666667 0 0 0-15.061334 21.674667l-44.672 97.450666a10.666667 10.666667 0 0 1-2.133333 3.114667l-77.354667 77.312a40.533333 40.533333 0 0 0 0 57.301333l108.629334 108.629334v-0.042667z m89.386666-122.538667L413.013333 686.976l-75.434666-75.434667 60.714666-60.714666a74.666667 74.666667 0 0 0 15.061334-21.674667l44.672-97.450667a10.666667 10.666667 0 0 1 2.133333-3.114666l231.893333-231.850667a10.666667 10.666667 0 0 1 15.104 0l120.661334 120.661333a10.666667 10.666667 0 0 1 0 15.104l-231.850667 231.850667a10.666667 10.666667 0 0 1-3.114667 2.133333l-97.450666 44.714667a74.794667 74.794667 0 0 0-21.674667 15.061333z"
          :fill="currentColor"
          opacity="0.8"
        ></path>
      </svg>
      <!-- Eraser: same lucide glyph as the toolbar button, sized to the erase diameter.
           Dark drop-shadow acts as the halo that keeps it visible on light pages. -->
      <svg
        v-else-if="currentTool === 'eraser'"
        :width="eraserCursorSize"
        :height="eraserCursorSize"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#FFFFFF"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        xmlns="http://www.w3.org/2000/svg"
        style="display: block; overflow: visible; filter: drop-shadow(0 0 1px rgba(0, 0, 0, 0.9))"
      >
        <path
          d="M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21"
        />
        <path d="m5.082 11.09 8.828 8.828" />
      </svg>
      <!-- Select: distinctive accent pointer + dashed marquee/lasso badge (distinguishes V from click-through X) -->
      <svg
        v-else-if="currentTool === 'select'"
        data-cursor-glyph="select"
        :data-selection-mode="selectionMode"
        :width="cursorGlyphPx"
        :height="cursorGlyphPx"
        viewBox="0 0 28 28"
        xmlns="http://www.w3.org/2000/svg"
        :style="{ display: 'block', overflow: 'visible', filter: cursorGlyphFilter }"
      >
        <!-- Crisp white outer halo keeps the pointer legible on dark surfaces -->
        <path
          d="M3 2L3 17.5L7.2 13.8L14 13.8Z"
          fill="#FFFFFF"
          stroke="#FFFFFF"
          stroke-width="3.2"
          stroke-linejoin="round"
        />
        <path d="M3 2L3 17.5L7.2 13.8L14 13.8Z" fill="#007AFF" />
        <!-- Selection shape badge: dashed lasso loop or dashed marquee rectangle -->
        <g v-if="selectionMode === 'lasso'">
          <path
            d="M18.5 16C22 15.5 25.5 17.5 25 20.5C24.5 23.5 21 25 17.5 24.5C14.5 24 13.5 21.5 15 19C15.8 17.5 16.8 16.3 18.5 16Z"
            fill="#FFFFFF"
            fill-opacity="0.88"
            stroke="#FFFFFF"
            stroke-width="2"
            stroke-linejoin="round"
          />
          <path
            d="M18.5 16C22 15.5 25.5 17.5 25 20.5C24.5 23.5 21 25 17.5 24.5C14.5 24 13.5 21.5 15 19C15.8 17.5 16.8 16.3 18.5 16Z"
            fill="#007AFF"
            fill-opacity="0.16"
            stroke="#007AFF"
            stroke-width="1.5"
            stroke-dasharray="2.5 2"
            stroke-linecap="round"
          />
        </g>
        <g v-else>
          <rect
            x="14.5"
            y="15.5"
            width="10.5"
            height="9.5"
            rx="1.2"
            fill="#FFFFFF"
            fill-opacity="0.88"
            stroke="#FFFFFF"
            stroke-width="2"
          />
          <rect
            x="14.5"
            y="15.5"
            width="10.5"
            height="9.5"
            rx="1.2"
            fill="#007AFF"
            fill-opacity="0.16"
            stroke="#007AFF"
            stroke-width="1.5"
            stroke-dasharray="3 2"
            stroke-linecap="round"
          />
        </g>
      </svg>
      <!-- Shape/laser: crosshair (default) or compact color dot (re-press tool key to cycle) -->
      <svg
        v-else-if="crosshairCursorStyle === 'crosshair'"
        :width="cursorGlyphPx"
        :height="cursorGlyphPx"
        viewBox="0 0 28 28"
        xmlns="http://www.w3.org/2000/svg"
        style="display: block"
      >
        <line
          x1="14"
          y1="2"
          x2="14"
          y2="10"
          stroke="black"
          stroke-opacity="0.4"
          stroke-width="3"
          stroke-linecap="round"
        />
        <line
          x1="14"
          y1="18"
          x2="14"
          y2="26"
          stroke="black"
          stroke-opacity="0.4"
          stroke-width="3"
          stroke-linecap="round"
        />
        <line
          x1="2"
          y1="14"
          x2="10"
          y2="14"
          stroke="black"
          stroke-opacity="0.4"
          stroke-width="3"
          stroke-linecap="round"
        />
        <line
          x1="18"
          y1="14"
          x2="26"
          y2="14"
          stroke="black"
          stroke-opacity="0.4"
          stroke-width="3"
          stroke-linecap="round"
        />
        <line x1="14" y1="2" x2="14" y2="10" :stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        <line x1="14" y1="18" x2="14" y2="26" :stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        <line x1="2" y1="14" x2="10" y2="14" :stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        <line x1="18" y1="14" x2="26" y2="14" :stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
        <circle cx="14" cy="14" r="2.5" fill="black" fill-opacity="0.3" />
        <circle cx="14" cy="14" r="2" :fill="currentColor" />
      </svg>
      <svg
        v-else
        :width="cursorGlyphPx"
        :height="cursorGlyphPx"
        viewBox="0 0 16 16"
        xmlns="http://www.w3.org/2000/svg"
        style="display: block; overflow: visible"
      >
        <circle cx="8" cy="8" r="4.5" fill="black" fill-opacity="0.35" />
        <circle cx="8" cy="8" r="3.5" :fill="currentColor" />
        <circle
          cx="8"
          cy="8"
          r="3.5"
          fill="none"
          :stroke="currentColor.toUpperCase() === '#FFFFFF' ? '#333333' : '#FFFFFF'"
          stroke-opacity="0.85"
          stroke-width="1"
        />
      </svg>
    </div>

    <!-- Guide lines: full-screen 1px dashed crosshair through the pointer (settings toggle) -->
    <div
      v-show="showGuideLines && guidePositionReady"
      ref="guideHorizontalEl"
      class="overlay-guide-line--h fixed top-0 left-0 pointer-events-none"
      style="z-index: 100009; will-change: transform"
    />
    <div
      v-show="showGuideLines && guidePositionReady"
      ref="guideVerticalEl"
      class="overlay-guide-line--v fixed top-0 left-0 pointer-events-none"
      style="z-index: 100009; will-change: transform"
    />
    <!-- Endpoint snap marker: highlights the existing endpoint a line / arrow connected to -->
    <div
      v-show="snapAnchor"
      class="overlay-snap-anchor fixed top-0 left-0 pointer-events-none"
      :style="
        snapAnchor ? { transform: `translate(${snapAnchor.x}px, ${snapAnchor.y}px) translate(-50%, -50%)` } : undefined
      "
    />

    <TextBox
      v-if="active && textBoxPos && !hideUiForCapture"
      ref="textBoxRef"
      :x="textBoxPos.x"
      :y="textBoxPos.y"
      :color="activeTextBoxColor"
      :font-size="activeTextBoxFontSize"
      :rotation="activeTextBoxRotation"
      :stretch-x="activeTextBoxStretchX"
      :box-width-px="activeTextBoxWidth"
      :initial-text="activeTextBoxInitialText"
      :text-outline="activeTextBoxOutline"
      @commit="onTextCommit"
      @cancel="onTextCancel"
      @context-menu="onContextMenu"
    />

    <Transition name="tooltip-fade">
      <div
        v-if="active && toolTip && !hideUiForCapture"
        class="overlay-toast fixed bottom-12 left-1/2 -translate-x-1/2 z-100003"
      >
        <span
          v-if="toolTipColor"
          class="w-4 h-4 rounded-full color-dot-ring shrink-0"
          :style="{ backgroundColor: toolTipColor }"
        />
        <span
          v-else-if="toolTipWidth"
          class="overlay-toast-width-bar shrink-0"
          :style="{ width: '20px', height: Math.max(1.5, toolTipWidth * 1.2) + 'px' }"
        />
        <component v-else-if="toolTipTool" :is="toolIconMap[toolTipTool]" :size="18" color="var(--ui-toast-icon)" />
        <span>{{ toolTip }}</span>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.tooltip-fade-enter-active {
  transition: opacity 0.15s ease;
}
.tooltip-fade-leave-active {
  transition: opacity 0.4s ease;
}
.tooltip-fade-enter-from,
.tooltip-fade-leave-to {
  opacity: 0;
}
</style>
