<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, nextTick } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { emit, listen, type UnlistenFn } from '@tauri-apps/api/event'
import ToolToolbar from './ToolToolbar.vue'
import type { Tool } from '../composables/useDrawing'
import type { TextOutlineStyle } from '../composables/drawingTypes'
import { createDefaultTextOutline, normalizeTextOutline } from '../constants/textOutline'
import {
  OVERLAY_STATE_EVENT,
  OVERLAY_STATE_REQUEST_EVENT,
  TOOLBAR_DRAGGING_EVENT,
  TOOLBAR_WINDOW_CLOSED_EVENT,
  TOOLBAR_PANEL_HOVER_EVENT,
  TOOLBAR_POINTER_UP_EVENT,
  emitToolbarAction,
  type ColorTarget,
  type OverlayStateSync,
  type ModeSnapshot,
} from '../composables/overlayBridge'
import { isToolbarPinned, resolveToolbarVisibility, type ToolbarVisibility } from '../utils/toolbarSettings'
import {
  restoreToolbarWindowPosition,
  refreshToolbarWindowScreenOrigin,
  clampToolbarWindowToOverlay,
} from '../utils/toolbarWindow'
import { isMacOS } from '../utils/platform'
import { DEFAULT_LINE_WIDTH } from '../constants/tools'
import { isCopyShortcut, isPasteShortcut, isSelectAllShortcut } from '../composables/useOverlayKeyboard'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { AppConfig } from '../types/app'
import { applyTheme, watchSystemTheme, type ThemePreference } from '../composables/useAppTheme'
import {
  resolveColorPalette,
  resolveRecentColors,
  normalizeColorOrder,
  isDefaultColorOrder,
  replacePaletteColor,
  pushRecentColor,
} from '../utils/colorOrder'

const currentTool = ref<Tool>('pen')
const selectionMode = ref<'rect' | 'lasso'>('rect')
const currentColor = ref('#FFCC02')
const shapeFillColor = ref<string | null>(null)
const hasFillableSelection = ref(false)
const selectionHasFillColor = ref(false)
const colorTarget = ref<ColorTarget>('stroke')
const lineWidth = ref(DEFAULT_LINE_WIDTH)
const textOutline = ref<TextOutlineStyle>(createDefaultTextOutline())
const whiteboardMode = ref(false)
const penetrationMode = ref(false)
const canUndo = ref(false)
const canRedo = ref(false)
const canClear = ref(false)
const clearShortcut = ref('')
const zoomShortcut = ref('')
const colorPalette = ref<string[]>(resolveColorPalette())
const recentColors = ref<string[]>(resolveRecentColors())
const zoomActive = ref(false)
const toolbarVisibility = ref<ToolbarVisibility>('space')
const toolbarPinned = computed(() => isToolbarPinned(toolbarVisibility.value))
const toolToolbarRef = ref<InstanceType<typeof ToolToolbar> | null>(null)
const pointerX = ref(0)
const pointerY = ref(0)

const unlisteners: UnlistenFn[] = []
let currentTheme: ThemePreference = 'dark'
let stopThemeWatch: (() => void) | null = null
let lastOverlayMode: string = 'hidden'

function resolveThemePref(general?: AppConfig['general']): ThemePreference {
  const value = general?.theme
  return value === 'light' || value === 'system' || value === 'dark' ? value : 'dark'
}

function applyOverlayState(state: OverlayStateSync) {
  currentTool.value = state.currentTool
  selectionMode.value = state.selectionMode ?? 'rect'
  currentColor.value = state.currentColor
  shapeFillColor.value = state.shapeFillColor ?? null
  hasFillableSelection.value = state.hasFillableSelection ?? false
  selectionHasFillColor.value = state.selectionHasFillColor ?? false
  colorTarget.value = state.colorTarget ?? 'stroke'
  lineWidth.value = state.lineWidth
  textOutline.value = normalizeTextOutline(state.textOutline)
  whiteboardMode.value = state.whiteboardMode
  penetrationMode.value = state.penetrationMode
  canUndo.value = state.canUndo
  canRedo.value = state.canRedo
  canClear.value = state.canClear
  zoomActive.value = state.zoomActive ?? false
}

function onPointerMove(e: PointerEvent) {
  pointerX.value = e.clientX
  pointerY.value = e.clientY
  // Client-space hover is synced via pointerX/Y watch → syncPanelHover.
  // Screen-space probe here conflicted with syncPanelHover on macOS (unreliable window.screenX).
}

async function onToolbarClose() {
  toolToolbarRef.value?.closeColorPicker?.()
  await emit(TOOLBAR_DRAGGING_EVENT, false)
  await invoke('set_toolbar_popup', { visible: false, x: null, y: null })
  await emit(TOOLBAR_WINDOW_CLOSED_EVENT)
}

async function persistColorPreferences(nextPalette?: string[], nextRecent?: string[]) {
  const prevPalette = colorPalette.value
  const prevRecent = recentColors.value
  if (nextPalette) colorPalette.value = nextPalette
  if (nextRecent) recentColors.value = nextRecent
  try {
    await invoke('save_color_preferences', {
      colorOrder: nextPalette ? (isDefaultColorOrder(nextPalette) ? [] : nextPalette) : null,
      recentColors: nextRecent ?? null,
    })
  } catch (error) {
    if (nextPalette && colorPalette.value === nextPalette) colorPalette.value = prevPalette
    if (nextRecent && recentColors.value === nextRecent) recentColors.value = prevRecent
    console.error('Failed to save color preferences:', error)
  }
}

/**
 * Persist a drag-reordered palette (issue #113). The built-in order is stored as
 * "no override" so a future palette change still reaches users who never reordered.
 */
async function onReorderColors(order: string[]) {
  const next = normalizeColorOrder(order)
  if (next.every((color, index) => color === colorPalette.value[index])) return
  await persistColorPreferences(next)
}

/** Replace one palette slot with a custom or restored color (issue #117). */
async function onReplaceColor(payload: { index: number; color: string; recordRecent: boolean }) {
  const nextPalette = replacePaletteColor(colorPalette.value, payload.index, payload.color)
  const paletteChanged = !nextPalette.every((c, i) => c === colorPalette.value[i])
  const nextRecent = payload.recordRecent ? pushRecentColor(recentColors.value, payload.color) : undefined
  const recentChanged =
    nextRecent !== undefined &&
    (nextRecent.length !== recentColors.value.length || nextRecent.some((c, i) => c !== recentColors.value[i]))
  if (!paletteChanged && !recentChanged) return
  await persistColorPreferences(paletteChanged ? nextPalette : undefined, recentChanged ? nextRecent : undefined)
}

/** Remember a confirmed temporary custom color in the recent history row. */
async function onRecordRecentColor(color: string) {
  const nextRecent = pushRecentColor(recentColors.value, color)
  if (nextRecent.length === recentColors.value.length && nextRecent.every((c, i) => c === recentColors.value[i])) return
  await persistColorPreferences(undefined, nextRecent)
}

function onToolbarPointerDown() {
  void invoke('suppress_penetration', { durationMs: 1200 })
}

async function onToolbarPointerUp() {
  await emit(TOOLBAR_DRAGGING_EVENT, false)
  // Only notify overlay when a pointer was likely captured there (drawing/dragging).
  // Avoids spurious overlay events on ordinary toolbar clicks.
  await emit(TOOLBAR_POINTER_UP_EVENT)
}

/** Same path as the global zoom shortcut (it also leaves click-through first). */
async function onToggleZoom() {
  // A space popup would sit on top of the magnified view; tuck it away.
  if (!toolbarPinned.value) await onToolbarClose()
  await invoke('toggle_zoom')
}

async function onTogglePenetration() {
  if (whiteboardMode.value) return
  await invoke('toggle_penetration_mode')
}

async function onPanelHover(hovering: boolean) {
  await emit(TOOLBAR_PANEL_HOVER_EVENT, hovering)
}

async function onPanelDrag(dragging: boolean) {
  if (dragging) {
    void invoke('suppress_penetration', { durationMs: 1600 })
  }
  await emit(TOOLBAR_DRAGGING_EVENT, dragging)
}

function isEditableKeyTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
  )
}

function onToolbarKeyDown(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || isEditableKeyTarget(e.target)) return
  // Keep native focus traversal and button activation. Space still toggles the popup.
  if (e.key === 'Tab' || (e.key === 'Enter' && e.target instanceof HTMLButtonElement && !e.repeat)) return

  // macOS WKWebView beeps for keys it consumes but whose default action is not
  // prevented (issue #98). The toolbar has no editable surface outside the guard
  // above, so swallow the default for every key it sees.
  e.preventDefault()

  // Overlay key handlers do not run while this window has OS focus.
  if (isCopyShortcut(e)) {
    e.preventDefault()
    emitToolbarAction({ type: 'copyShortcut' })
    return
  }

  if (isPasteShortcut(e)) {
    e.preventDefault()
    emitToolbarAction({ type: 'paste' })
    return
  }

  if (isSelectAllShortcut(e)) {
    e.preventDefault()
    emitToolbarAction({ type: 'selectAll' })
    return
  }

  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
  if (e.key === 'Escape') {
    if (toolToolbarRef.value?.cancelColorDrag()) return
    if (toolToolbarRef.value?.isColorPickerOpen()) {
      toolToolbarRef.value.closeColorPicker()
      return
    }
  }
  if ((e.key === ' ' || e.key === 'Escape') && !toolbarPinned.value) void onToolbarClose()
}

onMounted(async () => {
  window.addEventListener('pointermove', onPointerMove, { passive: true })
  window.addEventListener('keydown', onToolbarKeyDown)

  try {
    const cfg = await invoke<AppConfig>('get_config')
    toolbarVisibility.value = resolveToolbarVisibility(cfg.general)
    clearShortcut.value = cfg.shortcuts.clearDrawing
    zoomShortcut.value = cfg.shortcuts.zoom ?? ''
    colorPalette.value = resolveColorPalette(cfg.general)
    recentColors.value = resolveRecentColors(cfg.general)
    currentTheme = resolveThemePref(cfg.general)
    await applyTheme(currentTheme)
    stopThemeWatch = watchSystemTheme(() => currentTheme)
    // Space-triggered popup positions the window at the cursor; only restore saved
    // placement when the toolbar is pinned always-on.
    if (isToolbarPinned(toolbarVisibility.value)) {
      await restoreToolbarWindowPosition()
    }
    if (isMacOS()) {
      await refreshToolbarWindowScreenOrigin()
      const toolbarWindow = getCurrentWindow()
      unlisteners.push(
        await toolbarWindow.onMoved(() => {
          void refreshToolbarWindowScreenOrigin()
        }),
      )
      unlisteners.push(
        await toolbarWindow.onResized(() => {
          void refreshToolbarWindowScreenOrigin()
        }),
      )
    }
    await nextTick()
    void toolToolbarRef.value?.syncStandaloneWindowSize?.()
  } catch (error) {
    console.error('Failed to load toolbar config:', error)
  }

  unlisteners.push(
    await listen('toolbar-window-positioned', () => {
      void toolToolbarRef.value?.syncStandaloneWindowSize?.()
    }),
  )

  unlisteners.push(
    await listen<OverlayStateSync>(OVERLAY_STATE_EVENT, (event) => {
      applyOverlayState(event.payload)
    }),
  )

  unlisteners.push(
    await listen<AppConfig>('config-changed', (event) => {
      toolbarVisibility.value = resolveToolbarVisibility(event.payload.general)
      clearShortcut.value = event.payload.shortcuts.clearDrawing
      zoomShortcut.value = event.payload.shortcuts.zoom ?? ''
      colorPalette.value = resolveColorPalette(event.payload.general)
      recentColors.value = resolveRecentColors(event.payload.general)
      currentTheme = resolveThemePref(event.payload.general)
      void applyTheme(currentTheme)
    }),
  )

  unlisteners.push(
    await listen<ModeSnapshot>('overlay-mode-changed', (event) => {
      const { mode } = event.payload
      const fromHidden = lastOverlayMode === 'hidden'
      lastOverlayMode = mode
      // Kept-behind ink is a desktop layer, not an annotation session: no toolbar either.
      const hidden = mode === 'hidden' || mode === 'preserved'
      if (hidden) {
        toolToolbarRef.value?.closeColorPicker?.()
      }
      document.body.style.visibility = hidden ? 'hidden' : 'visible'
      penetrationMode.value = mode === 'penetration'
      // Always-on: re-clamp only when entering drawing from hidden (Ctrl+Shift+D).
      // Click-through toggle must not move a panel the user already placed.
      if (mode === 'drawing' && toolbarPinned.value && fromHidden) {
        void clampToolbarWindowToOverlay()
      }
    }),
  )

  void emit(OVERLAY_STATE_REQUEST_EVENT)
})

onUnmounted(() => {
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('keydown', onToolbarKeyDown)
  stopThemeWatch?.()
  stopThemeWatch = null
  unlisteners.forEach((fn) => fn())
})
</script>

<template>
  <div
    class="fixed inset-0 bg-transparent overflow-hidden"
    @pointerdown.capture="onToolbarPointerDown"
    @pointerup.capture="onToolbarPointerUp"
    @pointercancel.capture="onToolbarPointerUp"
  >
    <ToolToolbar
      ref="toolToolbarRef"
      standalone-window
      :pinned="toolbarPinned"
      :current-tool="currentTool"
      :selection-mode="selectionMode"
      :current-color="currentColor"
      :shape-fill-color="shapeFillColor"
      :has-fillable-selection="hasFillableSelection"
      :selection-has-fill-color="selectionHasFillColor"
      :color-target="colorTarget"
      :line-width="lineWidth"
      :text-outline="textOutline"
      :whiteboard-mode="whiteboardMode"
      :penetration-mode="penetrationMode"
      :can-undo="canUndo"
      :can-redo="canRedo"
      :can-clear="canClear"
      :clear-shortcut="clearShortcut"
      :zoom-active="zoomActive"
      :zoom-shortcut="zoomShortcut"
      :colors="colorPalette"
      :recent-colors="recentColors"
      :anchor-x="pointerX"
      :anchor-y="pointerY"
      :pointer-x="pointerX"
      :pointer-y="pointerY"
      @select-tool="emitToolbarAction({ type: 'selectTool', tool: $event })"
      @select-color="emitToolbarAction({ type: 'selectColor', color: $event })"
      @select-fill-color="emitToolbarAction({ type: 'selectFillColor', color: $event })"
      @select-color-target="emitToolbarAction({ type: 'selectColorTarget', target: $event })"
      @start-eyedropper="emitToolbarAction({ type: 'startEyedropper', target: $event })"
      @reorder-colors="onReorderColors"
      @replace-color="onReplaceColor"
      @record-recent-color="onRecordRecentColor"
      @update-line-width="emitToolbarAction({ type: 'updateLineWidth', width: $event })"
      @update-text-outline="emitToolbarAction({ type: 'updateTextOutline', textOutline: $event })"
      @undo="emitToolbarAction({ type: 'undo' })"
      @redo="emitToolbarAction({ type: 'redo' })"
      @clear-all="emitToolbarAction({ type: 'clearAll' })"
      @toggle-whiteboard="emitToolbarAction({ type: 'toggleWhiteboard' })"
      @copy="emitToolbarAction({ type: 'copy' })"
      @toggle-penetration="onTogglePenetration"
      @toggle-zoom="onToggleZoom"
      @toggle-pin="emitToolbarAction({ type: 'togglePin' })"
      @exit-drawing="emitToolbarAction({ type: 'exitDrawing' })"
      @close="onToolbarClose"
      @panel-hover="onPanelHover"
      @panel-drag="onPanelDrag"
    />
  </div>
</template>
