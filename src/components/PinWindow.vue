<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { LogicalSize } from '@tauri-apps/api/dpi'
import { useI18n } from '../i18n'
import { isMacOS } from '../utils/platform'
import { pinFileName } from '../utils/pinFileName'
import { PIN_HOVER_EVENT, type PinHover } from '../composables/overlayBridge'

type PinPayload = {
  label?: string
  path: string
  width: number
  height: number
  background: string
  pad: number
}

const { t } = useI18n()
const modLabel = computed(() => (isMacOS() ? '⌘' : 'Ctrl'))

const imageUrl = ref('')
const pinBackground = ref('#111111')
const pinPad = ref(12)
const imageWidth = ref(1)
const imageHeight = ref(1)
const error = ref('')
const feedback = ref('')
const resizing = ref(false)
const active = ref(false)

let feedbackTimer: ReturnType<typeof setTimeout> | null = null
let showTimer: ReturnType<typeof setTimeout> | null = null
let unlistenFocus: (() => void) | null = null
let unlistenPinImage: (() => void) | null = null
let pinShown = false
/** After the first warm handoff, ignore further pin-image events so a later
 * Alt+D cannot replace this pin's bitmap / size. */
let warmSealed = false
let resizeStart: { x: number; width: number; height: number } | null = null
let dragStart: { x: number; y: number } | null = null
let resizeFrame = 0
let pendingSize: { width: number; height: number } | null = null

const aspect = computed(() => imageWidth.value / Math.max(1, imageHeight.value))
// The hidden prewarmed window (created when a capture starts) waits for an
// image instead of fetching one on mount.
const warmMode = window.location.hash.endsWith('/warm')
const pinWindow = getCurrentWindow()
let pointerInside = false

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
  if (warmSealed) return
  if (!isPayloadForThisWindow(payload)) return
  pinShown = false
  error.value = ''
  pinBackground.value = payload.background || '#111111'
  pinPad.value = Number.isFinite(payload.pad) && payload.pad >= 0 ? payload.pad : 12
  imageWidth.value = Math.max(1, payload.width)
  imageHeight.value = Math.max(1, payload.height)
  startShowWatchdog()
  void loadPinImage(payload)
}

/** Prefer IPC data URL so pin webviews never depend on markeron BMP decode. */
async function loadPinImage(payload: PinPayload) {
  if (warmSealed) return
  try {
    const dataUrl = await invoke<string>('get_pin_data_url')
    if (warmSealed) return
    imageUrl.value = dataUrl
    return
  } catch (err) {
    console.error('get_pin_data_url failed, falling back to markeron:', err)
  }
  if (!payload.path) {
    error.value = t('pin.failed')
    void showPinWindow()
    return
  }
  imageUrl.value = convertFileSrc(payload.path, 'markeron')
}

function sealWarmPin() {
  if (!warmMode || warmSealed) return
  warmSealed = true
  detachWarmHandoffListeners()
}

async function showPinWindow() {
  if (pinShown) return
  pinShown = true
  // Seal only after we are about to show (successful @load or final failure),
  // so a transient markeron 404 can still retry before the window is locked.
  sealWarmPin()
  if (showTimer) {
    clearTimeout(showTimer)
    showTimer = null
  }
  try {
    await invoke('show_pin_window')
  } catch (err) {
    console.error('Failed to show pin window:', err)
    // The generation-scoped backend watchdog releases this capture. A pin
    // window may outlive it and must never dismiss a newer selection.
  }
}

function onImageError() {
  // Retry once via IPC data URL when the first src was a markeron/file URL.
  if (!warmSealed && !imageUrl.value.startsWith('data:')) {
    void invoke<string>('get_pin_data_url')
      .then((dataUrl) => {
        if (warmSealed) return
        if (!dataUrl) {
          error.value = t('pin.failed')
          void showPinWindow()
          return
        }
        imageUrl.value = ''
        error.value = ''
        queueMicrotask(() => {
          if (!warmSealed) imageUrl.value = dataUrl
        })
      })
      .catch(() => {
        error.value = t('pin.failed')
        void showPinWindow()
      })
    return
  }
  error.value = t('pin.failed')
  void showPinWindow()
}

function showFeedback(text: string) {
  feedback.value = text
  if (feedbackTimer) clearTimeout(feedbackTimer)
  feedbackTimer = setTimeout(() => {
    feedback.value = ''
    feedbackTimer = null
  }, 1200)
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

function onRootPointerDown(event: PointerEvent) {
  if (event.button !== 0 || resizing.value) return
  active.value = true
  dragStart = { x: event.clientX, y: event.clientY }
  // Focus first so Esc / Ctrl+C work after a click without a separate activation.
  void getCurrentWindow()
    .setFocus()
    .catch(() => {})
}

function onRootPointerMove(event: PointerEvent) {
  if (!dragStart || resizing.value) return
  if ((event.buttons & 1) === 0) {
    dragStart = null
    return
  }
  const dx = event.clientX - dragStart.x
  const dy = event.clientY - dragStart.y
  // Wait for a small movement so a click/double-click is not turned into a drag.
  if (dx * dx + dy * dy < 16) return
  dragStart = null
  void getCurrentWindow()
    .startDragging()
    .catch(() => {})
}

function onRootPointerUp() {
  dragStart = null
}

function onRootDoubleClick() {
  void closePin()
}

function onResizePointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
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

function onResizePointerUp(event: PointerEvent) {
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
}

async function onKeyDown(event: KeyboardEvent) {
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
  }
}

async function init() {
  window.addEventListener('pointermove', onResizePointerMove)
  window.addEventListener('pointerup', onResizePointerUp)
  window.addEventListener('pointercancel', onResizePointerUp)
  window.addEventListener('keydown', onKeyDown)
  unlistenFocus = await pinWindow.onFocusChanged(({ payload }) => {
    active.value = payload
  })
  active.value = document.hasFocus()
  if (warmMode) {
    // Global listen + label filter: emit_to delivery is reliable with event.listen,
    // while filtering by window label prevents a later Alt+D from rewriting this pin.
    const stopPinImage = await listen<PinPayload>('pin-image', (event) => {
      configurePin(event.payload)
    })
    // Backend dispatches this when emit_to('pin-image') fails; pull via IPC
    // instead of leaving a blank warm window for schedule_ensure_pin_visible.
    const onPinRetry = () => {
      if (warmSealed) return
      void invoke<PinPayload>('get_pin_image')
        .then((payload) => configurePin(payload))
        .catch((err) => {
          console.error('Warm pin retry failed:', err)
        })
    }
    window.addEventListener('markeron-pin-retry', onPinRetry)
    unlistenPinImage = () => {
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
    console.error('Failed to load pin:', err)
    error.value = t('pin.failed')
    void showPinWindow()
  }
}
onMounted(() => {
  void init()
})

onUnmounted(() => {
  setPinHover(false)
  window.removeEventListener('pointermove', onResizePointerMove)
  window.removeEventListener('pointerup', onResizePointerUp)
  window.removeEventListener('pointercancel', onResizePointerUp)
  window.removeEventListener('keydown', onKeyDown)
  unlistenFocus?.()
  unlistenFocus = null
  unlistenPinImage?.()
  unlistenPinImage = null
  if (feedbackTimer) clearTimeout(feedbackTimer)
  if (showTimer) clearTimeout(showTimer)
  if (resizeFrame) cancelAnimationFrame(resizeFrame)
})
</script>

<template>
  <div
    class="pin-root"
    @pointerenter="setPinHover(true)"
    @pointerleave="setPinHover(false)"
    :style="{ '--pin-background': pinBackground, '--pin-pad': `${pinPad}px` }"
    @pointerdown="onRootPointerDown"
    @pointermove="onRootPointerMove"
    @pointerup="onRootPointerUp"
    @pointercancel="onRootPointerUp"
    @dblclick="onRootDoubleClick"
  >
    <div class="pin-surface" :class="{ 'pin-surface--active': active }">
      <img
        v-if="imageUrl"
        class="pin-image"
        :src="imageUrl"
        alt=""
        draggable="false"
        decoding="sync"
        fetchpriority="high"
        @load="showPinWindow"
        @error="onImageError"
      />
      <div v-else class="pin-loading">{{ error || t('pin.loading') }}</div>

      <div class="pin-actions" @pointerdown.stop @dblclick.stop>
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
        <button type="button" class="pin-action" :title="`${t('pin.close')} (Esc)`" @click="closePin">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 6 12 12M18 6 6 18" />
          </svg>
        </button>
      </div>

      <div class="pin-feedback" :class="{ 'pin-feedback--visible': feedback }">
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
  transition: box-shadow 150ms ease;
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

.pin-actions {
  position: absolute;
  top: 6px;
  right: 6px;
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

.pin-action svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.pin-resize {
  position: absolute;
  right: 0;
  bottom: 0;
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
  bottom: 10px;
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
</style>
