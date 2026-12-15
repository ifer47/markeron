<script setup lang="ts">
import { ref, nextTick, onMounted, onUnmounted, computed, watch } from 'vue'
import {
  Undo2,
  Redo2,
  Trash2,
  Layout,
  Copy,
  MoreHorizontal,
  ChevronUp,
  SquareDashedMousePointer,
  Pin,
  Pipette,
  X,
  Feather,
  ZoomIn,
  LassoSelect,
} from '@lucide/vue'
import type { Tool } from '../composables/useDrawing'
import type { SelectionMode } from '../composables/drawingTypes'
import { isMacOS } from '../utils/platform'
import { useI18n } from '../i18n'
import {
  DRAWING_TOOL_DEFS,
  SELECT_TOOL_DEF,
  WIDTH_PRESETS,
  WIDTH_PREVIEW_HEIGHTS,
  widthPresetLabelKey,
} from '../constants/tools'
import { COLOR_PALETTE } from '../constants/colors'
import { moveColor, nearestSlotIndex, normalizeHexColor } from '../utils/colorOrder'
import ColorPickerPanel from './ColorPickerPanel.vue'
import {
  TEXT_OUTLINE_WIDTH_LABEL_KEYS,
  TEXT_OUTLINE_WIDTH_PRESETS,
  normalizeTextOutline,
  resolveTextOutlineColor,
  resolveAutoTextOutlineColor,
} from '../constants/textOutline'
import { loadToolbarPosition, saveToolbarPosition, clampToolbarWindowPosition } from '../utils/toolbarPosition'
import {
  fitToolbarWindow,
  measureToolbarPanelHeight,
  fetchOverlayMonitorBounds,
  getToolbarWindowScreenOrigin,
  refreshToolbarWindowScreenOrigin,
  repositionToolbarAfterHeightChange,
  getToolbarPanelHeight,
  getCachedCssToLogicalRatio,
  resolveCssToLogicalRatio,
  TOOLBAR_PANEL_WIDTH,
} from '../utils/toolbarWindow'
import type { MonitorLogicalBounds } from '../utils/toolbarPosition'
import { resolvePointerScreenCss } from '../utils/toolbarDragScreen'
import { LogicalPosition } from '@tauri-apps/api/dpi'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { TextOutlineStyle } from '../composables/drawingTypes'

const { t } = useI18n()
const modKey = computed(() => (isMacOS() ? 'Command' : 'Ctrl'))

/** `Label (Shortcut)` for tooltips; brackets follow the active locale. */
function withShortcut(label: string, shortcut?: string): string {
  return shortcut ? t('toolbar.shortcutTooltip', { label, shortcut }) : label
}

const props = defineProps<{
  pinned: boolean
  standaloneWindow?: boolean
  currentTool: Tool
  /** Select tool shape; drives the lasso icon on the Select button. */
  selectionMode?: SelectionMode
  currentColor: string
  /** Independent fill color for rect / ellipse; null/omitted means follow `currentColor`. */
  shapeFillColor?: string | null
  /** True when the active selection contains at least one fillable shape (rect / ellipse). */
  hasFillableSelection?: boolean
  /** Active color editing target synced from the overlay (stroke outline vs interior fill). */
  colorTarget?: 'stroke' | 'fill'
  lineWidth: number
  textOutline: TextOutlineStyle
  whiteboardMode: boolean
  penetrationMode?: boolean
  canUndo: boolean
  canRedo: boolean
  canClear: boolean
  /** Global "clear annotations" accelerator, e.g. `Ctrl+Shift+C`. */
  clearShortcut?: string
  /** Static zoom is on: the zoom button reads as active (click leaves zoom). */
  zoomActive?: boolean
  /** Global zoom accelerator for the tooltip, e.g. `Alt+Shift+Z`. */
  zoomShortcut?: string
  /** Preset swatches in the user's order; defaults to the built-in palette. */
  colors?: readonly string[]
  /** Most recently confirmed custom colors (newest first, max 8). */
  recentColors?: readonly string[]
  anchorX: number
  anchorY: number
  pointerX: number
  pointerY: number
}>()

const emit = defineEmits<{
  selectTool: [tool: Tool]
  selectColor: [color: string]
  selectFillColor: [color: string | null]
  /** Switch the active color editing target between outline and interior fill. */
  selectColorTarget: [target: 'stroke' | 'fill']
  /** Activate screen eyedropper in the overlay for the active stroke or fill target. */
  startEyedropper: [target: 'stroke' | 'fill']
  /** Dragging a swatch reordered the presets; persist this in the config. */
  reorderColors: [order: string[]]
  /** Replacing a swatch slot with a custom or restored original color. */
  replaceColor: [payload: { index: number; color: string; recordRecent: boolean }]
  /** Remembering a confirmed temporary custom color in recent history. */
  recordRecentColor: [color: string]
  updateLineWidth: [width: number]
  updateTextOutline: [textOutline: TextOutlineStyle]
  close: []
  undo: []
  redo: []
  clearAll: []
  toggleWhiteboard: []
  copy: []
  togglePenetration: []
  togglePin: []
  exitDrawing: []
  toggleZoom: []
  panelHover: [hovering: boolean]
  panelDrag: [dragging: boolean]
}>()

const tools = computed(() => DRAWING_TOOL_DEFS.map((d) => ({ ...d, label: t(`tools.${d.id}`) })))
const zoomTitle = computed(() =>
  withShortcut(props.zoomActive ? t('toolbar.exitZoom') : t('toolbar.zoom'), props.zoomShortcut || undefined),
)
const selectToolLabel = computed(() => t(`tools.${SELECT_TOOL_DEF.id}`))
const selectToolIcon = computed(() =>
  props.currentTool === 'select' && props.selectionMode === 'lasso' ? LassoSelect : SELECT_TOOL_DEF.icon,
)
const selectToolTitle = computed(() => {
  const mode = props.selectionMode === 'lasso' ? t('toolbar.selectLasso') : t('toolbar.selectRect')
  return withShortcut(`${selectToolLabel.value} · ${mode}`, SELECT_TOOL_DEF.key)
})
/** Preset swatches in the user's order, or the live preview while dragging. */
const previewColors = ref<string[] | null>(null)
const draggingColor = ref<string | null>(null)
/** Floating swatch that follows the pointer while dragging. */
const dragGhost = ref<{ color: string; x: number; y: number; size: number } | null>(null)
const displayColors = computed(() => previewColors.value ?? props.colors ?? COLOR_PALETTE)
const recentColors = computed(() => props.recentColors ?? [])
const colorPickerState = ref<{ slotIndex: number | null; initialColor: string } | null>(null)
const showFillColorTarget = computed(
  () =>
    props.currentTool === 'rect' ||
    props.currentTool === 'ellipse' ||
    (props.currentTool === 'select' && props.hasFillableSelection === true),
)
const colorTarget = ref<'stroke' | 'fill'>(props.colorTarget ?? 'stroke')
watch(
  () => props.colorTarget,
  (next) => {
    if (next) colorTarget.value = next
  },
)
watch(showFillColorTarget, (visible) => {
  if (!visible) colorTarget.value = 'stroke'
})

function selectColorTarget(target: 'stroke' | 'fill') {
  colorTarget.value = target
  emit('selectColorTarget', target)
}
const effectiveFillColor = computed(() => props.shapeFillColor ?? props.currentColor)
const isEditingFillColor = computed(() => showFillColorTarget.value && colorTarget.value === 'fill')
const activeTargetColor = computed(() => (isEditingFillColor.value ? effectiveFillColor.value : props.currentColor))
const normalizedCurrentColor = computed(() =>
  (normalizeHexColor(activeTargetColor.value) ?? activeTargetColor.value).toUpperCase(),
)

function applyTargetColor(color: string) {
  if (isEditingFillColor.value) {
    emit('selectFillColor', color)
  } else {
    emit('selectColor', color)
  }
}

function resetFillColorToStroke() {
  if (props.shapeFillColor || props.hasFillableSelection) {
    emit('selectFillColor', null)
  }
}

function isCurrentColor(color: string): boolean {
  return normalizedCurrentColor.value === color.toUpperCase()
}

function colorSwatchTitle(color: string): string {
  const normalized = normalizeHexColor(color) ?? color
  const key = `colors.${normalized}`
  const translated = t(key)
  const label = translated === key ? normalized : translated
  return `${label} · ${t('panel.colorEditHint')}`
}

function syncLayoutAfterPickerToggle() {
  emitPanelHover(true)
  nextTick(() => {
    initPosition()
    scheduleSyncStandaloneWindowSize()
  })
}

function openSlotEditor(index: number) {
  if (draggingColor.value) return
  if (colorPickerState.value?.slotIndex === index) {
    closeColorPicker()
    return
  }
  const color = displayColors.value[index]
  if (!color) return
  colorPickerState.value = { slotIndex: index, initialColor: color }
  syncLayoutAfterPickerToggle()
}

function triggerEyedropper() {
  closeColorPicker()
  emit('startEyedropper', isEditingFillColor.value ? 'fill' : 'stroke')
  if (!props.pinned) emit('close')
}

function toggleTempColorPicker() {
  if (colorPickerState.value && colorPickerState.value.slotIndex === null) {
    closeColorPicker()
    return
  }
  colorPickerState.value = { slotIndex: null, initialColor: activeTargetColor.value }
  syncLayoutAfterPickerToggle()
}

function closeColorPicker() {
  if (!colorPickerState.value) return
  colorPickerState.value = null
  syncLayoutAfterPickerToggle()
}

function isColorPickerOpen(): boolean {
  return colorPickerState.value !== null
}

function onColorPickerConfirm(payload: { color: string; recordRecent: boolean }) {
  const state = colorPickerState.value
  if (!state) return
  if (state.slotIndex !== null) {
    emit('replaceColor', { index: state.slotIndex, color: payload.color, recordRecent: payload.recordRecent })
    applyTargetColor(payload.color)
  } else {
    applyTargetColor(payload.color)
    if (payload.recordRecent) {
      emit('recordRecentColor', payload.color)
    }
  }
  closeColorPicker()
}
function widthLabel(index: number): string {
  return t(`widths.${widthPresetLabelKey(index)}`)
}

function outlineWidthLabel(index: number): string {
  return t(`widths.${TEXT_OUTLINE_WIDTH_LABEL_KEYS[index] ?? TEXT_OUTLINE_WIDTH_LABEL_KEYS[2]}`)
}

const widths = computed(() =>
  WIDTH_PRESETS.map((value, index) => ({
    value,
    label: widthLabel(index),
    previewHeight: WIDTH_PREVIEW_HEIGHTS[index] ?? WIDTH_PREVIEW_HEIGHTS[WIDTH_PREVIEW_HEIGHTS.length - 1],
  })),
)
const outlineWidths = computed(() =>
  TEXT_OUTLINE_WIDTH_PRESETS.map((value, index) => ({ value, label: outlineWidthLabel(index) })),
)
const outlinePreviewColor = computed(() => resolveTextOutlineColor(props.textOutline, props.currentColor))
const customOutlineColor = computed(() => normalizeTextOutline(props.textOutline).color)

const expanded = ref(false)
const showFullPanel = computed(() => expanded.value)

// Keep compact and expanded states the same width so the standalone toolbar never jumps sideways.
const PANEL_WIDTH = TOOLBAR_PANEL_WIDTH
const panelW = computed(() => PANEL_WIDTH)
/** White ✓ on dark swatches; black ✓ on light ones. */
function needsWhiteCheck(color: string): boolean {
  return resolveAutoTextOutlineColor(color) === '#FFFFFF'
}

function selectTool(tool: Tool) {
  emit('selectTool', tool)
}

function selectColor(color: string) {
  // A drag that reordered the swatches must not also select the swatch under the pointer.
  if (suppressColorClick) {
    suppressColorClick = false
    return
  }
  applyTargetColor(color)
}

const COLOR_DRAG_THRESHOLD_PX = 4

interface ColorDragState {
  pointerId: number
  startX: number
  startY: number
  fromIndex: number
  base: string[]
  slotCenters: number[]
  captureTarget: HTMLElement
  /** Row box and the grabbed point inside the swatch, so the ghost stays under the finger. */
  rowRect: DOMRect
  grabOffsetX: number
  grabOffsetY: number
}

let colorDrag: ColorDragState | null = null
let suppressColorClick = false

/** Center x of each swatch slot in the row that started the drag (fixed slot positions). */
function colorSlotCenters(row: Element | null): number[] {
  const slots = row?.querySelectorAll<HTMLElement>('[data-color-slot]') ?? []
  return Array.from(slots, (el) => {
    const rect = el.getBoundingClientRect()
    return rect.left + rect.width / 2
  })
}

/**
 * Drag-to-reorder for the preset swatches (issue #113). Pointer events instead of
 * HTML5 drag-and-drop: Tauri's file-drop handler swallows native DnD in WebView2.
 */
function onColorPointerDown(e: PointerEvent, index: number) {
  if (e.button !== 0 || colorDrag) return
  suppressColorClick = false
  const target = e.currentTarget as HTMLElement
  const row = target.closest<HTMLElement>('[data-color-row]')
  const swatchRect = target.getBoundingClientRect()
  colorDrag = {
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    fromIndex: index,
    base: [...displayColors.value],
    slotCenters: colorSlotCenters(row),
    // Capture on the row, not the swatch: Vue moves swatch nodes while previewing
    // the new order, and moving a captured element would drop the capture.
    captureTarget: row ?? target,
    rowRect: row?.getBoundingClientRect() ?? swatchRect,
    grabOffsetX: e.clientX - (swatchRect.left + swatchRect.width / 2),
    grabOffsetY: e.clientY - (swatchRect.top + swatchRect.height / 2),
  }
  // No pointer capture yet: Chromium (WebView2) sends the click after a captured
  // pointerup to the capture target (the row), so a plain press would never reach
  // the swatch button. Capture starts once the press turns into a drag.
  window.addEventListener('pointermove', onColorPointerMove)
  window.addEventListener('pointerup', onColorPointerUp)
  window.addEventListener('pointercancel', onColorPointerCancel)
}

function onColorPointerMove(e: PointerEvent) {
  if (!colorDrag || e.pointerId !== colorDrag.pointerId) return
  if (!draggingColor.value) {
    if (Math.hypot(e.clientX - colorDrag.startX, e.clientY - colorDrag.startY) < COLOR_DRAG_THRESHOLD_PX) return
    if (colorPickerState.value) closeColorPicker()
    draggingColor.value = colorDrag.base[colorDrag.fromIndex] ?? null
    try {
      colorDrag.captureTarget.setPointerCapture(colorDrag.pointerId)
    } catch {
      // pointer capture is best-effort; the window listeners still track the drag
    }
  }
  e.preventDefault()
  dragGhost.value = {
    color: draggingColor.value ?? colorDrag.base[colorDrag.fromIndex] ?? '',
    x: e.clientX - colorDrag.grabOffsetX - colorDrag.rowRect.left,
    y: e.clientY - colorDrag.grabOffsetY - colorDrag.rowRect.top,
    size: expanded.value && !showFillColorTarget.value ? 24 : 22,
  }
  const slot = nearestSlotIndex(colorDrag.slotCenters, e.clientX)
  if (slot !== -1) previewColors.value = moveColor(colorDrag.base, colorDrag.fromIndex, slot)
}

function onColorPointerUp(e: PointerEvent) {
  if (!colorDrag || e.pointerId !== colorDrag.pointerId) return
  const next = previewColors.value
  const dragged = draggingColor.value !== null
  stopColorDrag()
  if (!dragged) return
  // The click event follows pointerup; clear the guard on the next frame.
  suppressColorClick = true
  requestAnimationFrame(() => {
    suppressColorClick = false
  })
  if (e.type !== 'pointerup' || !next) return
  if (next.every((color, index) => color === props.colors?.[index])) return
  emit('reorderColors', next)
}

function onColorPointerCancel(e: PointerEvent) {
  if (!colorDrag || e.pointerId !== colorDrag.pointerId) return
  stopColorDrag()
}

function stopColorDrag() {
  if (colorDrag && draggingColor.value !== null) {
    try {
      colorDrag.captureTarget.releasePointerCapture(colorDrag.pointerId)
    } catch {
      // pointer already released
    }
  }
  colorDrag = null
  previewColors.value = null
  draggingColor.value = null
  dragGhost.value = null
  window.removeEventListener('pointermove', onColorPointerMove)
  window.removeEventListener('pointerup', onColorPointerUp)
  window.removeEventListener('pointercancel', onColorPointerCancel)
}

function updateWidth(width: number) {
  emit('updateLineWidth', width)
}

function updateTextOutline(patch: Partial<TextOutlineStyle>) {
  emit('updateTextOutline', normalizeTextOutline({ ...props.textOutline, ...patch }))
}

function updateCustomTextOutlineColor(color: string) {
  updateTextOutline({ enabled: true, colorMode: 'fixed', color })
}

function toggleExpanded() {
  expanded.value = !expanded.value
  // Click target is inside the panel — keep overlay custom cursor suppressed during resize.
  emitPanelHover(true)
  nextTick(() => {
    initPosition()
    scheduleSyncStandaloneWindowSize()
  })
}

const panelRef = ref<HTMLDivElement | null>(null)
const panelLeft = ref(0)
const panelTop = ref(0)
const positioned = ref(false)
const isDragging = ref(false)
const dragOffset = ref({ x: 0, y: 0 })

function clampPosition(left: number, top: number, panelH: number) {
  if (props.standaloneWindow) {
    return { left: 0, top: 0 }
  }
  const w = panelW.value
  return {
    left: Math.max(12, Math.min(left, window.innerWidth - w - 12)),
    top: Math.max(12, Math.min(top, window.innerHeight - panelH - 12)),
  }
}

let syncSizeGeneration = 0
let syncSizeRafId: number | null = null
let panelResizeObserver: ResizeObserver | null = null

async function syncStandaloneWindowSize() {
  if (!props.standaloneWindow || !panelRef.value) return
  const generation = ++syncSizeGeneration
  await nextTick()
  if (generation !== syncSizeGeneration || !panelRef.value) return
  const width = panelW.value
  let oldHeight = getToolbarPanelHeight() * getCachedCssToLogicalRatio()
  try {
    const win = getCurrentWindow()
    const [size, scale] = await Promise.all([win.outerSize(), win.scaleFactor()])
    const logicalH = size.toLogical(scale).height
    if (logicalH >= 64) oldHeight = logicalH
  } catch {
    // keep cache
  }
  const height = measureToolbarPanelHeight(panelRef.value)
  await fitToolbarWindow(width, height)
  const newHeight = height * getCachedCssToLogicalRatio()
  await repositionToolbarAfterHeightChange(oldHeight, newHeight, { persist: props.pinned })
  if (isMacOS()) {
    await refreshToolbarWindowScreenOrigin()
  }
  syncPanelHover()
}

let lastPanelHoverEmitted: boolean | null = null

/** Avoid redundant cross-window hover events that flicker the overlay pen cursor. */
function emitPanelHover(hovering: boolean) {
  if (lastPanelHoverEmitted === hovering) return
  lastPanelHoverEmitted = hovering
  emit('panelHover', hovering)
}

let dprMediaQuery: MediaQueryList | null = null

function unwatchDevicePixelRatio() {
  dprMediaQuery?.removeEventListener('change', onDevicePixelRatioChange)
  dprMediaQuery = null
}

function watchDevicePixelRatio() {
  unwatchDevicePixelRatio()
  dprMediaQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
  dprMediaQuery.addEventListener('change', onDevicePixelRatioChange)
}

/**
 * Windows "Text size" changes DPR without resizing the panel's CSS box, so the
 * ResizeObserver never fires. Monitor DPI moves keep the ratio and are left to the OS.
 */
function onDevicePixelRatioChange() {
  watchDevicePixelRatio()
  const previous = getCachedCssToLogicalRatio()
  void resolveCssToLogicalRatio().then((ratio) => {
    if (ratio !== previous) scheduleSyncStandaloneWindowSize()
  })
}

function scheduleSyncStandaloneWindowSize() {
  if (!props.standaloneWindow) return
  if (syncSizeRafId !== null) cancelAnimationFrame(syncSizeRafId)
  syncSizeRafId = requestAnimationFrame(() => {
    syncSizeRafId = null
    void syncStandaloneWindowSize()
  })
}

function syncPanelHover() {
  if (!panelRef.value || !positioned.value) {
    emitPanelHover(false)
    return
  }
  // macOS standalone: client coords go stale once the cursor returns to the overlay window.
  // Hover is driven by pointer enter/leave on the panel element.
  if (props.standaloneWindow && isMacOS()) return
  const r = panelRef.value.getBoundingClientRect()
  const inside =
    props.pointerX >= r.left && props.pointerX <= r.right && props.pointerY >= r.top && props.pointerY <= r.bottom
  emitPanelHover(inside)
}

function initPosition() {
  nextTick(() => {
    const panelH = panelRef.value?.offsetHeight ?? 400
    let left: number
    let top: number
    if (props.pinned) {
      if (!props.standaloneWindow) {
        const saved = loadToolbarPosition(props.standaloneWindow)
        if (saved) {
          left = saved.left
          top = saved.top
        } else {
          left = 12
          top = 12
        }
      } else {
        left = 0
        top = 0
      }
    } else {
      left = props.anchorX - panelW.value / 2
      top = props.anchorY - panelH / 2
    }
    const clamped = clampPosition(left, top, panelH)
    panelLeft.value = clamped.left
    panelTop.value = clamped.top
    positioned.value = true
    if (props.standaloneWindow && isMacOS()) {
      void refreshToolbarWindowScreenOrigin()
    }
    syncPanelHover()
    void syncStandaloneWindowSize()
  })
}

let cachedPanelH = 400
let lastDragX = 0
let lastDragY = 0
let lastScreenX = 0
let lastScreenY = 0
let dragRafId: number | null = null
let dragPointerId: number | null = null
let captureTarget: HTMLElement | null = null
let windowDragOffset = { x: 0, y: 0 }
let dragMonitorBounds: MonitorLogicalBounds | null = null
let dragCssToLogical = 1
/** CSS window origin captured at drag start — used when event screen coords are unusable. */
let dragFallbackOriginCss = { x: 0, y: 0 }

/** Inputs are CSS px (screen coords / panel height); output is Tauri logical px. */
function clampStandaloneWindowPosition(left: number, top: number, panelH: number) {
  const r = dragCssToLogical
  if (!dragMonitorBounds) {
    return { left: left * r, top: top * r }
  }
  return clampToolbarWindowPosition(left * r, top * r, panelW.value * r, panelH * r, dragMonitorBounds)
}

/**
 * Window top-left in CSS px for reconstructing pen/touch screen coords.
 * Windows: live `window.screenX` (lags with setPosition — avoids double-counting).
 * macOS: origin frozen at drag start (WKWebView `window.screenX` is unreliable).
 */
function standaloneDragWindowOriginCss(): { x: number; y: number } {
  if (isMacOS()) return dragFallbackOriginCss
  return { x: window.screenX, y: window.screenY }
}

function readStandaloneWindowOriginCss(): { x: number; y: number } {
  if (isMacOS()) {
    const origin = getToolbarWindowScreenOrigin()
    const r = dragCssToLogical || 1
    return { x: origin.x / r, y: origin.y / r }
  }
  return { x: window.screenX, y: window.screenY }
}

function captureStandalonePointerScreen(e: PointerEvent): void {
  const screen = resolvePointerScreenCss(
    { screenX: e.screenX, screenY: e.screenY, clientX: e.clientX, clientY: e.clientY },
    standaloneDragWindowOriginCss(),
  )
  lastDragX = e.clientX
  lastDragY = e.clientY
  lastScreenX = screen.x
  lastScreenY = screen.y
}

function scheduleDragUpdate() {
  if (dragRafId !== null) return
  dragRafId = requestAnimationFrame(() => {
    dragRafId = null
    if (!isDragging.value) return
    if (props.standaloneWindow) {
      const panelH = panelRef.value ? measureToolbarPanelHeight(panelRef.value) : cachedPanelH
      const rawLeft = lastScreenX - windowDragOffset.x
      const rawTop = lastScreenY - windowDragOffset.y
      const clamped = clampStandaloneWindowPosition(rawLeft, rawTop, panelH)
      void getCurrentWindow().setPosition(new LogicalPosition(clamped.left, clamped.top))
      return
    }
    const w = panelW.value
    panelLeft.value = Math.max(0, Math.min(lastDragX - dragOffset.value.x, window.innerWidth - w))
    panelTop.value = Math.max(0, Math.min(lastDragY - dragOffset.value.y, window.innerHeight - cachedPanelH))
  })
}

function onDrawingModeClick() {
  if (props.whiteboardMode || !props.penetrationMode) return
  emit('togglePenetration')
}

function onPenetrationModeClick() {
  if (props.whiteboardMode || props.penetrationMode) return
  emit('togglePenetration')
}

function startDrag(e: PointerEvent) {
  if (e.button !== 0) return
  isDragging.value = true
  emitPanelHover(true)
  emit('panelDrag', true)
  dragPointerId = e.pointerId
  captureTarget = e.currentTarget as HTMLElement
  captureTarget.setPointerCapture(e.pointerId)
  e.preventDefault()
  if (props.standaloneWindow) {
    windowDragOffset = { x: e.clientX, y: e.clientY }
    dragMonitorBounds = null
    dragCssToLogical = getCachedCssToLogicalRatio()
    dragFallbackOriginCss = readStandaloneWindowOriginCss()
    captureStandalonePointerScreen(e)
    void fetchOverlayMonitorBounds().then((bounds) => {
      dragMonitorBounds = bounds
    })
    void resolveCssToLogicalRatio().then((ratio) => {
      dragCssToLogical = ratio
    })
    if (isMacOS()) {
      void refreshToolbarWindowScreenOrigin().then((origin) => {
        if (!isDragging.value) return
        const r = dragCssToLogical || 1
        dragFallbackOriginCss = { x: origin.x / r, y: origin.y / r }
      })
    }
    return
  }
  lastDragX = e.clientX
  lastDragY = e.clientY
  lastScreenX = e.screenX
  lastScreenY = e.screenY
  cachedPanelH = panelRef.value?.offsetHeight ?? 400
  dragOffset.value = {
    x: e.clientX - panelLeft.value,
    y: e.clientY - panelTop.value,
  }
}

function onPointerMove(e: PointerEvent) {
  if (!isDragging.value) return
  if (dragPointerId !== null && e.pointerId !== dragPointerId) return
  if (props.standaloneWindow) {
    captureStandalonePointerScreen(e)
  } else {
    lastDragX = e.clientX
    lastDragY = e.clientY
    lastScreenX = e.screenX
    lastScreenY = e.screenY
  }
  scheduleDragUpdate()
}

function releaseDragCapture() {
  if (captureTarget && dragPointerId !== null) {
    try {
      captureTarget.releasePointerCapture(dragPointerId)
    } catch {
      // pointer already released
    }
  }
  captureTarget = null
  dragPointerId = null
}

function stopDrag(e?: PointerEvent) {
  if (!isDragging.value) return
  if (e && dragPointerId !== null && e.pointerId !== dragPointerId) return
  isDragging.value = false
  if (dragRafId !== null) {
    cancelAnimationFrame(dragRafId)
    dragRafId = null
  }
  releaseDragCapture()
  emit('panelDrag', false)
  if (props.standaloneWindow) {
    dragMonitorBounds = null
    void (async () => {
      const win = getCurrentWindow()
      const [pos, scale] = await Promise.all([win.outerPosition(), win.scaleFactor()])
      const logical = pos.toLogical(scale)
      saveToolbarPosition(logical.x, logical.y, true)
      await invoke('raise_toolbar')
      if (isMacOS()) {
        await refreshToolbarWindowScreenOrigin()
      }
    })()
    syncPanelHover()
    return
  }
  if (props.pinned) {
    saveToolbarPosition(panelLeft.value, panelTop.value, props.standaloneWindow)
  }
  syncPanelHover()
}

function onPanelPointerLeave() {
  if (isDragging.value) return
  emitPanelHover(false)
}

function stopDragOnBlur() {
  stopDrag()
  // A color drag must not leave a ghost behind if the toolbar loses focus.
  stopColorDrag()
}

defineExpose({ syncPanelHover, syncStandaloneWindowSize, isColorPickerOpen, closeColorPicker })

watch(
  () => [props.pinned, props.standaloneWindow] as const,
  () => {
    expanded.value = false
    positioned.value = false
    initPosition()
  },
)

watch(panelW, () => {
  if (props.standaloneWindow && positioned.value) {
    scheduleSyncStandaloneWindowSize()
  }
})

watch(
  () => [props.pointerX, props.pointerY] as const,
  () => {
    syncPanelHover()
  },
)

onMounted(() => {
  initPosition()
  window.addEventListener('pointermove', onPointerMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
  window.addEventListener('blur', stopDragOnBlur)
  if (props.standaloneWindow && typeof ResizeObserver !== 'undefined') {
    panelResizeObserver = new ResizeObserver(() => scheduleSyncStandaloneWindowSize())
    nextTick(() => {
      if (panelRef.value) panelResizeObserver?.observe(panelRef.value)
    })
  }
  if (props.standaloneWindow) watchDevicePixelRatio()
})

onUnmounted(() => {
  syncSizeGeneration += 1
  if (syncSizeRafId !== null) {
    cancelAnimationFrame(syncSizeRafId)
    syncSizeRafId = null
  }
  panelResizeObserver?.disconnect()
  panelResizeObserver = null
  unwatchDevicePixelRatio()
  emitPanelHover(false)
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', stopDrag)
  window.removeEventListener('pointercancel', stopDrag)
  window.removeEventListener('blur', stopDragOnBlur)
  stopDrag()
  stopColorDrag()
  if (dragRafId !== null) {
    cancelAnimationFrame(dragRafId)
    dragRafId = null
  }
})
</script>

<template>
  <div
    class="z-100001"
    :class="[
      standaloneWindow
        ? 'block w-fit h-fit overflow-hidden'
        : ['fixed top-0 left-0 w-screen h-screen', pinned ? 'pointer-events-none' : ''],
      draggingColor ? 'color-swatch-dragging' : '',
    ]"
    @mousedown.self="!pinned && !standaloneWindow && emit('close')"
  >
    <div
      ref="panelRef"
      :class="standaloneWindow ? 'relative' : 'absolute left-0 top-0'"
      :style="
        standaloneWindow
          ? { width: panelW + 'px' }
          : {
              width: panelW + 'px',
              transform: `translate3d(${panelLeft}px,${panelTop}px,0)`,
              willChange: isDragging ? 'transform' : 'auto',
              opacity: positioned ? 1 : 0,
            }
      "
      @mousedown.stop
      @pointerenter="emitPanelHover(true)"
      @pointerleave="onPanelPointerLeave"
    >
      <div
        class="overlay-panel-surface w-full"
        :class="standaloneWindow ? 'overlay-panel overlay-panel--standalone' : 'overlay-panel'"
      >
        <div
          class="h-2.5 cursor-grab active:cursor-grabbing"
          :class="isDragging ? 'cursor-grabbing' : ''"
          @pointerdown="startDrag"
        />

        <!-- Actions — same size/gap as compact tools row -->
        <div class="px-3 pt-1 pb-2">
          <div class="flex items-center justify-between">
            <!-- Mode pair: Feather (draw/annotate) vs dashed pointer (click-through —
                 dashed reads as "not intercepting"). The select tool to the right uses
                 the plain pointer from SELECT_TOOL_DEF. -->
            <button
              v-if="standaloneWindow"
              type="button"
              class="overlay-toolbar-action"
              :class="!penetrationMode ? 'overlay-toolbar-action--active' : ''"
              :title="withShortcut(t('toolbar.drawingMode'), 'X')"
              :aria-label="withShortcut(t('toolbar.drawingMode'), 'X')"
              :aria-pressed="!penetrationMode"
              :disabled="whiteboardMode"
              @click="onDrawingModeClick"
            >
              <Feather :size="15" />
            </button>
            <button
              v-if="standaloneWindow"
              type="button"
              class="overlay-toolbar-action"
              :class="penetrationMode ? 'overlay-toolbar-action--active' : ''"
              :title="withShortcut(t('toolbar.penetrationMode'), 'X')"
              :aria-label="withShortcut(t('toolbar.penetrationMode'), 'X')"
              :aria-pressed="!!penetrationMode"
              :disabled="whiteboardMode"
              @click="onPenetrationModeClick"
            >
              <SquareDashedMousePointer :size="15" />
            </button>
            <button
              type="button"
              class="overlay-toolbar-action"
              :class="currentTool === 'select' ? 'overlay-toolbar-action--active' : ''"
              :title="selectToolTitle"
              :aria-label="selectToolTitle"
              :aria-pressed="currentTool === 'select'"
              @click="selectTool('select')"
            >
              <component :is="selectToolIcon" :size="15" />
            </button>
            <button
              type="button"
              class="overlay-toolbar-action"
              :disabled="!canUndo"
              :title="withShortcut(t('toolbar.undo'), `${modKey}+Z`)"
              :aria-label="withShortcut(t('toolbar.undo'), `${modKey}+Z`)"
              @click="emit('undo')"
            >
              <Undo2 :size="15" />
            </button>
            <button
              type="button"
              class="overlay-toolbar-action"
              :disabled="!canRedo"
              :title="withShortcut(t('toolbar.redo'), `${modKey}+Shift+Z`)"
              :aria-label="withShortcut(t('toolbar.redo'), `${modKey}+Shift+Z`)"
              @click="emit('redo')"
            >
              <Redo2 :size="15" />
            </button>
            <button
              type="button"
              class="overlay-toolbar-action"
              :disabled="!canClear"
              :title="withShortcut(t('toolbar.clear'), clearShortcut)"
              :aria-label="withShortcut(t('toolbar.clear'), clearShortcut)"
              @click="emit('clearAll')"
            >
              <Trash2 :size="15" />
            </button>
            <button
              type="button"
              class="overlay-toolbar-action"
              :class="whiteboardMode ? 'overlay-toolbar-action--active' : ''"
              :title="withShortcut(whiteboardMode ? t('toolbar.exitWhiteboard') : t('toolbar.whiteboard'), 'W')"
              :aria-label="withShortcut(whiteboardMode ? t('toolbar.exitWhiteboard') : t('toolbar.whiteboard'), 'W')"
              @click="emit('toggleWhiteboard')"
            >
              <Layout :size="15" />
            </button>
            <button
              type="button"
              class="overlay-toolbar-action"
              :title="withShortcut(t('toolbar.copy'), `${modKey}+C`)"
              :aria-label="withShortcut(t('toolbar.copy'), `${modKey}+C`)"
              @click="emit('copy')"
            >
              <Copy :size="15" />
            </button>
            <button
              v-if="standaloneWindow"
              type="button"
              class="overlay-toolbar-action"
              :class="pinned ? 'overlay-toolbar-action--active' : ''"
              :title="pinned ? t('toolbar.unpin') : t('toolbar.pin')"
              :aria-label="pinned ? t('toolbar.unpin') : t('toolbar.pin')"
              :aria-pressed="pinned"
              @click="emit('togglePin')"
            >
              <Pin :size="15" />
            </button>
            <button
              v-if="standaloneWindow"
              type="button"
              class="overlay-toolbar-action"
              :title="withShortcut(t('toolbar.exit'), 'Esc')"
              :aria-label="withShortcut(t('toolbar.exit'), 'Esc')"
              @click="emit('exitDrawing')"
            >
              <X :size="15" />
            </button>
          </div>
        </div>

        <!-- Simple compact tools -->
        <div v-if="!showFullPanel" class="px-3 pb-2">
          <div class="flex items-center justify-between">
            <button
              v-for="tool in tools"
              :key="tool.id"
              :aria-label="withShortcut(tool.label, tool.key)"
              :aria-pressed="currentTool === tool.id"
              class="overlay-toolbar-action"
              :class="currentTool === tool.id ? 'overlay-tool-btn--active' : 'overlay-tool-btn'"
              :title="withShortcut(tool.label, tool.key)"
              @click="selectTool(tool.id)"
            >
              <component :is="tool.icon" :size="15" />
            </button>
          </div>
        </div>

        <!-- Detailed tools -->
        <div v-else class="px-3.5 pt-0 pb-2.5">
          <div class="flex items-center justify-between mb-2 cursor-default" @pointerdown="startDrag">
            <span class="text-[11px] font-semibold overlay-text-section tracking-[0.5px] font-sans">{{
              t('panel.tools')
            }}</span>
            <span class="text-[10px] overlay-text-hint font-sans">{{ t('panel.toolsHint') }}</span>
          </div>
          <div class="grid grid-cols-5 gap-1">
            <button
              v-for="tool in tools"
              :key="tool.id"
              :aria-label="withShortcut(tool.label, tool.key)"
              :aria-pressed="currentTool === tool.id"
              class="flex flex-col items-center gap-0.75 pt-2 px-0.5 pb-1.5 border-none rounded-[10px] cursor-pointer relative transition-all duration-150"
              :class="currentTool === tool.id ? 'overlay-tool-btn--active' : 'overlay-tool-btn'"
              :title="withShortcut(tool.label, tool.key)"
              @click="selectTool(tool.id)"
            >
              <component :is="tool.icon" :size="18" />
              <span class="text-[10px] leading-none font-sans">{{ tool.label }}</span>
              <span
                class="absolute top-0.75 right-1.25 text-[8px] font-sans"
                :class="currentTool === tool.id ? 'overlay-text-key--active' : 'overlay-text-key'"
                >{{ tool.key }}</span
              >
            </button>
          </div>
        </div>

        <!-- Simple colors -->
        <div v-if="!showFullPanel" class="px-3 py-2 ui-divider-h">
          <div class="flex items-center gap-1.5">
            <div v-if="showFillColorTarget" class="color-target-switcher" data-color-target-switcher>
              <button
                type="button"
                data-color-target="stroke"
                class="color-target-chip color-target-chip--stroke"
                :class="{ 'color-target-chip--active': !isEditingFillColor }"
                :style="{ '--target-color': currentColor }"
                :title="t('panel.strokeColorTargetHint')"
                :aria-label="t('panel.strokeColorTarget')"
                :aria-pressed="!isEditingFillColor"
                @click="selectColorTarget('stroke')"
              />
              <button
                type="button"
                data-color-target="fill"
                class="color-target-chip color-target-chip--fill"
                :class="{ 'color-target-chip--active': isEditingFillColor }"
                :style="{ '--target-color': effectiveFillColor }"
                :title="t('panel.fillColorTargetHint')"
                :aria-label="t('panel.fillColorTarget')"
                :aria-pressed="isEditingFillColor"
                @click="selectColorTarget('fill')"
                @contextmenu.prevent="resetFillColorToStroke"
              />
            </div>
            <div class="relative flex-1 min-w-0" :class="{ 'color-row--dragging': draggingColor }" data-color-row>
              <TransitionGroup tag="div" name="color-swatch" class="flex items-center justify-between">
                <button
                  v-for="(color, index) in displayColors"
                  :key="color"
                  class="color-swatch-grab shrink-0 p-0 border-none rounded-full bg-transparent relative flex items-center justify-center transition-transform duration-120"
                  :class="[
                    showFillColorTarget ? 'size-6' : 'w-6.5 h-6.5',
                    isCurrentColor(color) ? 'scale-[1.18]' : draggingColor ? '' : 'hover:scale-[1.18]',
                    draggingColor === color ? 'color-swatch--origin' : '',
                    colorPickerState?.slotIndex === index ? 'color-swatch--editing' : '',
                  ]"
                  :data-color-slot="color"
                  :title="colorSwatchTitle(color)"
                  @pointerdown="onColorPointerDown($event, index)"
                  @click="selectColor(color)"
                  @contextmenu.prevent="openSlotEditor(index)"
                >
                  <span
                    class="rounded-full color-swatch-ring transition-[border-color] duration-120"
                    :class="[
                      showFillColorTarget ? 'w-4.5 h-4.5' : 'w-5 h-5',
                      { 'color-swatch-ring--active': isCurrentColor(color) },
                    ]"
                    :style="{ backgroundColor: color }"
                  />
                </button>
                <button
                  key="custom-color"
                  type="button"
                  data-custom-color-trigger
                  class="shrink-0 p-0 border-none rounded-full bg-transparent cursor-pointer relative flex items-center justify-center transition-transform duration-120 hover:scale-[1.18]"
                  :class="[
                    showFillColorTarget ? 'size-6' : 'w-6.5 h-6.5',
                    { 'color-swatch--editing': colorPickerState && colorPickerState.slotIndex === null },
                  ]"
                  :title="t('panel.customColor')"
                  :aria-label="t('panel.customColor')"
                  :aria-expanded="colorPickerState !== null && colorPickerState.slotIndex === null"
                  @click="toggleTempColorPicker"
                >
                  <span
                    class="rounded-full color-picker-ring pointer-events-none flex items-center justify-center shadow-[inset_0_0_2px_rgba(0,0,0,0.5)]"
                    :class="showFillColorTarget ? 'w-4.5 h-4.5' : 'w-5 h-5'"
                    style="
                      background: conic-gradient(
                        from 90deg,
                        #ff0000,
                        #ff8000,
                        #ffff00,
                        #80ff00,
                        #00ff00,
                        #00ff80,
                        #00ffff,
                        #0080ff,
                        #0000ff,
                        #8000ff,
                        #ff00ff,
                        #ff0080,
                        #ff0000
                      );
                    "
                  >
                    <span
                      class="text-white text-[11px] leading-none font-light"
                      style="text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6)"
                      >+</span
                    >
                  </span>
                </button>
                <button
                  key="eyedropper"
                  type="button"
                  data-eyedropper-trigger
                  class="shrink-0 p-0 border-none rounded-full bg-transparent cursor-pointer relative flex items-center justify-center overlay-tool-btn"
                  :class="showFillColorTarget ? 'size-6' : 'w-6.5 h-6.5'"
                  :title="t('panel.eyedropper')"
                  :aria-label="t('panel.eyedropper')"
                  @click="triggerEyedropper"
                >
                  <Pipette :size="14" />
                </button>
              </TransitionGroup>
              <span
                v-if="dragGhost"
                aria-hidden="true"
                class="color-swatch-ghost"
                :style="{
                  left: `${dragGhost.x}px`,
                  top: `${dragGhost.y}px`,
                  width: `${dragGhost.size}px`,
                  height: `${dragGhost.size}px`,
                  backgroundColor: dragGhost.color,
                }"
              />
            </div>
          </div>
        </div>

        <!-- Detailed colors -->
        <div v-else class="px-3.5 py-2.5 ui-divider-h">
          <div class="flex items-center justify-between mb-2">
            <span class="text-[11px] font-semibold overlay-text-section tracking-[0.5px] font-sans">{{
              showFillColorTarget
                ? isEditingFillColor
                  ? t('panel.fillColorTarget')
                  : t('panel.strokeColorTarget')
                : t('panel.colors')
            }}</span>
            <span class="text-[10px] overlay-text-hint font-sans truncate"
              >{{ t('panel.colorSwitch') }} · {{ t('panel.colorReorder') }} · {{ t('panel.colorEditHint') }}</span
            >
          </div>
          <div class="flex items-center gap-1.5">
            <div v-if="showFillColorTarget" class="color-target-switcher" data-color-target-switcher>
              <button
                type="button"
                data-color-target="stroke"
                class="color-target-chip color-target-chip--stroke"
                :class="{ 'color-target-chip--active': !isEditingFillColor }"
                :style="{ '--target-color': currentColor }"
                :title="t('panel.strokeColorTargetHint')"
                :aria-label="t('panel.strokeColorTarget')"
                :aria-pressed="!isEditingFillColor"
                @click="selectColorTarget('stroke')"
              />
              <button
                type="button"
                data-color-target="fill"
                class="color-target-chip color-target-chip--fill"
                :class="{ 'color-target-chip--active': isEditingFillColor }"
                :style="{ '--target-color': effectiveFillColor }"
                :title="t('panel.fillColorTargetHint')"
                :aria-label="t('panel.fillColorTarget')"
                :aria-pressed="isEditingFillColor"
                @click="selectColorTarget('fill')"
                @contextmenu.prevent="resetFillColorToStroke"
              />
            </div>
            <div class="relative flex-1 min-w-0" :class="{ 'color-row--dragging': draggingColor }" data-color-row>
              <TransitionGroup tag="div" name="color-swatch" class="flex items-center justify-between">
                <button
                  v-for="(color, index) in displayColors"
                  :key="color"
                  class="color-swatch-grab shrink-0 p-0 border-none rounded-full bg-transparent relative flex items-center justify-center transition-transform duration-120"
                  :class="[
                    showFillColorTarget ? 'size-6' : 'w-6.5 h-6.5',
                    isCurrentColor(color) ? 'scale-[1.18]' : draggingColor ? '' : 'hover:scale-[1.18]',
                    draggingColor === color ? 'color-swatch--origin' : '',
                    colorPickerState?.slotIndex === index ? 'color-swatch--editing' : '',
                  ]"
                  :data-color-slot="color"
                  :title="colorSwatchTitle(color)"
                  @pointerdown="onColorPointerDown($event, index)"
                  @click="selectColor(color)"
                  @contextmenu.prevent="openSlotEditor(index)"
                >
                  <span
                    class="rounded-full color-swatch-ring transition-[border-color] duration-120"
                    :class="[
                      showFillColorTarget ? 'w-4.5 h-4.5' : 'w-5.5 h-5.5',
                      { 'color-swatch-ring--active': isCurrentColor(color) },
                    ]"
                    :style="{ backgroundColor: color }"
                  />
                  <span
                    v-if="isCurrentColor(color) && draggingColor !== color"
                    class="absolute text-[11px] font-bold pointer-events-none"
                    :class="
                      needsWhiteCheck(color)
                        ? 'text-white [text-shadow:0_0_2px_rgba(0,0,0,0.5)]'
                        : 'text-black [text-shadow:0_0_2px_rgba(255,255,255,0.5)]'
                    "
                    >✓</span
                  >
                </button>
                <button
                  key="custom-color"
                  type="button"
                  data-custom-color-trigger
                  class="shrink-0 p-0 border-none rounded-full bg-transparent cursor-pointer relative flex items-center justify-center transition-transform duration-120 hover:scale-[1.18]"
                  :class="[
                    showFillColorTarget ? 'size-6' : 'w-6.5 h-6.5',
                    { 'color-swatch--editing': colorPickerState && colorPickerState.slotIndex === null },
                  ]"
                  :title="t('panel.customColor')"
                  :aria-label="t('panel.customColor')"
                  :aria-expanded="colorPickerState !== null && colorPickerState.slotIndex === null"
                  @click="toggleTempColorPicker"
                >
                  <span
                    class="rounded-full color-picker-ring pointer-events-none flex items-center justify-center shadow-[inset_0_0_2px_rgba(0,0,0,0.5)]"
                    :class="showFillColorTarget ? 'w-4.5 h-4.5' : 'w-5.5 h-5.5'"
                    style="
                      background: conic-gradient(
                        from 90deg,
                        #ff0000,
                        #ff8000,
                        #ffff00,
                        #80ff00,
                        #00ff00,
                        #00ff80,
                        #00ffff,
                        #0080ff,
                        #0000ff,
                        #8000ff,
                        #ff00ff,
                        #ff0080,
                        #ff0000
                      );
                    "
                  >
                    <span
                      class="text-white text-sm leading-none font-light"
                      style="text-shadow: 0 1px 2px rgba(0, 0, 0, 0.6)"
                      >+</span
                    >
                  </span>
                </button>
                <button
                  key="eyedropper"
                  type="button"
                  data-eyedropper-trigger
                  class="shrink-0 p-0 border-none rounded-full bg-transparent cursor-pointer relative flex items-center justify-center overlay-tool-btn"
                  :class="showFillColorTarget ? 'size-6' : 'w-6.5 h-6.5'"
                  :title="t('panel.eyedropper')"
                  :aria-label="t('panel.eyedropper')"
                  @click="triggerEyedropper"
                >
                  <Pipette :size="14" />
                </button>
              </TransitionGroup>
              <span
                v-if="dragGhost"
                aria-hidden="true"
                class="color-swatch-ghost"
                :style="{
                  left: `${dragGhost.x}px`,
                  top: `${dragGhost.y}px`,
                  width: `${dragGhost.size}px`,
                  height: `${dragGhost.size}px`,
                  backgroundColor: dragGhost.color,
                }"
              />
            </div>
          </div>
        </div>

        <!-- Inline custom color picker (right-click swatch to edit, or + for temporary custom color) -->
        <ColorPickerPanel
          v-if="colorPickerState"
          :initial-color="colorPickerState.initialColor"
          :editing-slot-index="colorPickerState.slotIndex"
          :recent-colors="recentColors"
          @confirm="onColorPickerConfirm"
          @cancel="closeColorPicker"
        />

        <!-- Stroke width -->
        <div class="py-2.5 ui-divider-h" :class="showFullPanel ? 'px-3.5' : 'px-3'">
          <div v-if="showFullPanel" class="flex items-center justify-between mb-2">
            <span class="text-[11px] font-semibold overlay-text-section tracking-[0.5px] font-sans">{{
              t('panel.strokeWidth')
            }}</span>
          </div>
          <div class="flex gap-1">
            <button
              v-for="w in widths"
              :key="w.value"
              class="group flex-1 flex items-center justify-center h-8 border-none rounded-lg cursor-pointer transition-all duration-120"
              :class="lineWidth === w.value ? 'overlay-width-btn--active' : 'overlay-width-btn'"
              :title="w.label"
              @click="updateWidth(w.value)"
            >
              <span
                class="w-[70%] rounded-full transition-transform duration-120 group-hover:scale-x-110"
                :class="lineWidth === w.value ? 'overlay-width-line--active' : 'overlay-width-line'"
                :style="{ height: w.previewHeight + 'px' }"
              />
            </button>
          </div>
        </div>

        <!-- Text outline -->
        <div v-if="showFullPanel && currentTool === 'text'" class="px-3.5 py-2.5 ui-divider-h">
          <div class="flex items-center justify-between mb-2">
            <span class="text-[11px] font-semibold overlay-text-section tracking-[0.5px] font-sans">{{
              t('panel.textOutline')
            }}</span>
            <button
              type="button"
              role="switch"
              :aria-checked="textOutline.enabled"
              :aria-label="t('panel.textOutline')"
              :title="textOutline.enabled ? t('panel.textOutlineDisable') : t('panel.textOutlineEnable')"
              class="relative w-8 h-4.5 rounded-full transition-colors duration-200 cursor-pointer border-none p-0 outline-none overlay-switch"
              :class="{ 'overlay-switch--on': textOutline.enabled }"
              @click="updateTextOutline({ enabled: !textOutline.enabled })"
            >
              <span
                class="absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white shadow-md transition-transform duration-200"
                :class="textOutline.enabled ? 'translate-x-3.5' : 'translate-x-0'"
              />
            </button>
          </div>
          <div class="flex items-center gap-1.5 mb-2">
            <button
              type="button"
              class="flex-1 h-8 rounded-md ui-segment text-[10.5px] leading-none transition-colors duration-120"
              :class="{ 'ui-segment--active': textOutline.enabled && textOutline.colorMode === 'auto' }"
              :aria-pressed="textOutline.enabled && textOutline.colorMode === 'auto'"
              :title="t('panel.textOutlineAuto')"
              @click="updateTextOutline({ enabled: true, colorMode: 'auto' })"
            >
              {{ t('panel.textOutlineAuto') }}
            </button>
            <label
              class="flex-1 h-8 rounded-md ui-segment text-[10.5px] leading-none transition-colors duration-120 cursor-pointer flex items-center justify-center gap-1.5 relative overflow-hidden"
              :class="{ 'ui-segment--active': textOutline.enabled && textOutline.colorMode === 'fixed' }"
              :title="t('panel.textOutlineCustom')"
            >
              <input
                type="color"
                class="absolute w-0 h-0 opacity-0 pointer-events-none"
                :value="customOutlineColor"
                @input="updateCustomTextOutlineColor(($event.target as HTMLInputElement).value)"
              />
              <span
                class="w-3.5 h-3.5 rounded-full color-swatch-ring color-swatch-ring--compact transition-[border-color] duration-120"
                :class="{
                  'color-swatch-ring--active': textOutline.enabled && textOutline.colorMode === 'fixed',
                }"
                :style="{ backgroundColor: customOutlineColor }"
              />
              <span>{{ t('panel.textOutlineCustom') }}</span>
            </label>
          </div>
          <div class="flex items-center gap-2">
            <div class="flex flex-1 gap-1">
              <button
                v-for="w in outlineWidths"
                :key="w.value"
                type="button"
                class="group flex-1 flex items-center justify-center h-8 border-none rounded-lg cursor-pointer transition-all duration-120"
                :class="
                  textOutline.enabled && textOutline.width === w.value
                    ? 'overlay-width-btn--active'
                    : 'overlay-width-btn'
                "
                :title="w.label"
                @click="updateTextOutline({ enabled: true, width: w.value })"
              >
                <span
                  class="w-[70%] rounded-full transition-transform duration-120 group-hover:scale-x-110"
                  :class="
                    textOutline.enabled && textOutline.width === w.value
                      ? 'overlay-width-line--active'
                      : 'overlay-width-line'
                  "
                  :style="{
                    height: Math.max(1.5, w.value * 1.1) + 'px',
                    backgroundColor: textOutline.enabled ? outlinePreviewColor : undefined,
                  }"
                />
              </button>
            </div>
          </div>
        </div>

        <!-- Zoom + more / collapse: the action row above is already full. -->
        <div class="pb-3 flex items-center gap-1.5" :class="showFullPanel ? 'px-3.5' : 'px-3'">
          <button
            type="button"
            class="overlay-toolbar-action shrink-0"
            :class="zoomActive ? 'overlay-toolbar-action--active' : ''"
            :title="zoomTitle"
            :aria-label="zoomTitle"
            :aria-pressed="!!zoomActive"
            style="width: 32px; height: 32px; border-radius: 8px"
            @click="emit('toggleZoom')"
          >
            <ZoomIn :size="15" />
          </button>
          <button
            type="button"
            class="flex-1 min-w-0 flex items-center justify-center gap-1.5 h-8 border-none rounded-lg cursor-pointer overlay-tool-btn text-[11px] font-sans"
            @click="toggleExpanded"
          >
            <component :is="expanded ? ChevronUp : MoreHorizontal" :size="14" />
            {{ expanded ? t('toolbar.less') : t('toolbar.more') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay-toolbar-action {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 9px;
  cursor: pointer;
  color: var(--ui-control-text);
  background: var(--ui-control-bg);
  transition:
    background 0.12s,
    color 0.12s;
}

.overlay-toolbar-action:hover {
  background: var(--ui-control-bg-strong);
  color: var(--ui-tool-text-hover);
}

.overlay-toolbar-action:disabled {
  opacity: 0.32;
  cursor: default;
  background: var(--ui-bg-subtle-hover);
  color: var(--ui-text-icon);
}

.overlay-toolbar-action:disabled:hover {
  background: var(--ui-bg-subtle-hover);
  color: var(--ui-text-icon);
}

.overlay-toolbar-action--active {
  background: var(--ui-control-bg-strong);
  color: var(--ui-tool-text-hover);
}

/* Compact tools share action geometry; keep tool color tokens. */
.overlay-toolbar-action.overlay-tool-btn {
  background: var(--ui-control-bg-soft);
  color: var(--ui-tool-text);
}

.overlay-toolbar-action.overlay-tool-btn:hover {
  background: var(--ui-control-bg-hover);
  color: var(--ui-tool-text-hover);
}

.overlay-toolbar-action.overlay-tool-btn--active {
  background: var(--ui-accent-bg-active);
  color: var(--ui-tool-text-active);
  box-shadow: inset 0 0 0 1px var(--ui-accent-border);
}

/* Preset swatches: click selects, drag reorders (issue #113). */
.color-swatch-grab {
  cursor: grab;
  touch-action: none;
}

/* The remaining swatches slide toward their new slots while one is dragged. */
.color-row--dragging .color-swatch-move {
  transition: transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
}

/* The slot the swatch will drop into: faint color with a dashed outline. */
.color-swatch-grab.color-swatch--origin,
.color-swatch-grab.color-swatch--origin:hover {
  cursor: grabbing;
  scale: 1;
}

.color-swatch-grab.color-swatch--origin .color-swatch-ring {
  opacity: 0.3;
}

.color-swatch-grab.color-swatch--origin::after {
  content: '';
  position: absolute;
  inset: 1px;
  border-radius: 9999px;
  border: 1.5px dashed var(--ui-text-icon);
  pointer-events: none;
}

/* Swatch currently being edited in the inline color picker. */
.color-swatch--editing::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  border: 1.5px solid var(--ui-accent);
  box-shadow: 0 0 0 2px var(--ui-accent-ring);
  pointer-events: none;
}

/* The lifted swatch that follows the pointer. */
.color-swatch-ghost {
  position: absolute;
  z-index: 20;
  border: 2px solid var(--ui-swatch-ring);
  border-radius: 9999px;
  transform: translate(-50%, -50%) scale(1.12);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.35);
  pointer-events: none;
  animation: color-swatch-lift 0.12s ease-out;
}

@keyframes color-swatch-lift {
  from {
    opacity: 0.5;
    transform: translate(-50%, -50%) scale(0.85);
  }
  to {
    opacity: 1;
    transform: translate(-50%, -50%) scale(1.12);
  }
}

/* Keep the grabbing cursor even when the pointer leaves the swatch bounds. */
.color-swatch-dragging,
.color-swatch-dragging * {
  cursor: grabbing !important;
}
</style>
