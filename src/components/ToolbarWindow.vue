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
  OVERLAY_POINTER_SCREEN_EVENT,
  emitToolbarAction,
  type OverlayStateSync,
  type OverlayPointerScreen,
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
import { resolveColorPalette, normalizeColorOrder, isDefaultColorOrder } from '../utils/colorOrder'

const currentTool = ref<Tool>('pen')
const selectionMode = ref<'rect' | 'lasso'>('rect')
const currentColor = ref('#FFCC02')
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
  await emit(TOOLBAR_DRAGGING_EVENT, false)
  await invoke('set_toolbar_popup', { visible: false, x: null, y: null })
  await emit(TOOLBAR_WINDOW_CLOSED_EVENT)
}

/**
 * Persist a drag-reordered palette (issue #113). The built-in order is stored as
 * "no override" so a future palette change still reaches users who never reordered.
 */
async function onReorderColors(order: string[]) {
  const next = normalizeColorOrder(order)
  if (next.every((color, index) => color === colorPalette.value[index])) return
  const previous = colorPalette.value
  colorPalette.value = next
  const saved = isDefaultColorOrder(next) ? [] : next
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: 'off',
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: 15,
      }
    cfg.general.colorOrder = saved
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    // Keep the toolbar and the Q / E order in sync when the write fails.
    if (colorPalette.value === next) colorPalette.value = previous
    console.error('Failed to save color order:', error)
  }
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
  if (isEditableKeyTarget(e.target)) return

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

  if (e.key !== ' ' || toolbarPinned.value) return
  e.preventDefault()
  void onToolbarClose()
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
      currentTheme = resolveThemePref(event.payload.general)
      void applyTheme(currentTheme)
    }),
  )

  unlisteners.push(
    await listen<OverlayPointerScreen>(OVERLAY_POINTER_SCREEN_EVENT, (event) => {
      toolToolbarRef.value?.probePanelHoverAtScreen?.(event.payload.x, event.payload.y)
    }),
  )

  unlisteners.push(
    await listen<string>('overlay-mode-changed', (event) => {
      const mode = event.payload
      const fromHidden = lastOverlayMode === 'hidden'
      lastOverlayMode = mode
      // Kept-behind ink is a desktop layer, not an annotation session: no toolbar either.
      const hidden = mode === 'hidden' || mode === 'preserved'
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
      :anchor-x="pointerX"
      :anchor-y="pointerY"
      :pointer-x="pointerX"
      :pointer-y="pointerY"
      @select-tool="emitToolbarAction({ type: 'selectTool', tool: $event })"
      @select-color="emitToolbarAction({ type: 'selectColor', color: $event })"
      @reorder-colors="onReorderColors"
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
