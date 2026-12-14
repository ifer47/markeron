<script setup lang="ts">
import { ref, onMounted, onUnmounted, defineAsyncComponent, markRaw, nextTick, shallowRef, type Component } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { useUpdater } from './composables/useUpdater'
import { applyTheme, type ThemePreference } from './composables/useAppTheme'
import type { AppConfig } from './types/app'
import { isInstalledMode } from './utils/portable'
import CaptureOverlay from './components/CaptureOverlay.vue'

const DrawingOverlay = defineAsyncComponent(() => import('./components/DrawingOverlay.vue'))
const ToolbarWindow = defineAsyncComponent(() => import('./components/ToolbarWindow.vue'))
const PinWindow = defineAsyncComponent(() => import('./components/PinWindow.vue'))

type AppMode = 'overlay' | 'settings' | 'toolbar' | 'pin'

type CaptureStartedPayload = {
  generation: number
  bakeInk?: boolean
}

function resolveAppMode(): AppMode {
  if (window.location.hash.startsWith('#settings')) return 'settings'
  if (window.location.hash.startsWith('#toolbar')) return 'toolbar'
  if (window.location.hash.startsWith('#pin')) return 'pin'
  return 'overlay'
}

function resolveThemePref(general?: AppConfig['general']): ThemePreference {
  const value = general?.theme
  return value === 'light' || value === 'system' || value === 'dark' ? value : 'dark'
}

const mode = ref<AppMode>(resolveAppMode())
const SettingsView = shallowRef<Component | null>(null)
const captureActive = ref(false)
const captureGeneration = ref<number>()
/** Keep drawing pixels visible until the freeze preview has painted (avoids Alt+S flash). */
const holdDrawingForCapture = ref(false)
const captureFrameReady = ref(false)
const unlisteners: Array<() => void> = []
let captureSyncTimer: ReturnType<typeof setInterval> | null = null
let captureEventRevision = 0

if (mode.value === 'settings') {
  document.documentElement.classList.add('settings')
  document.documentElement.dataset.theme = 'dark'
}

function setCaptureActive(active: boolean) {
  if (captureActive.value === active) return
  captureActive.value = active
  if (!active) {
    captureGeneration.value = undefined
    holdDrawingForCapture.value = false
    captureFrameReady.value = false
  }
}

function beginCaptureUi(payload?: CaptureStartedPayload | number) {
  captureEventRevision++
  captureGeneration.value = typeof payload === 'number' ? payload : payload?.generation
  const bake = typeof payload === 'object' && payload != null ? !!payload.bakeInk : false
  // Sticky: a later watchdog re-dispatch with bakeInk:false must not clear the hold
  // or the transparent capture layer punches through to the bare desktop.
  if (bake) {
    holdDrawingForCapture.value = true
  } else if (!captureActive.value) {
    holdDrawingForCapture.value = false
  }
  if (!captureActive.value) {
    captureFrameReady.value = false
  }
  setCaptureActive(true)
}

function onCaptureFrameReady() {
  captureFrameReady.value = true
}

/**
 * Poll / DOM recovery: only clear a stale capture UI.
 * Rising edge belongs to capture-started so we do not hide drawing mid-freeze.
 */
async function syncCaptureActiveFromBackend(opts?: { allowStart?: boolean }) {
  const revision = captureEventRevision
  try {
    const active = await invoke<boolean>('capture_is_active')
    // A reply sampled while hidden must not unmount the selection that the
    // shortcut just opened (or revive one that Esc has since dismissed).
    if (revision !== captureEventRevision) return
    if (!active) {
      setCaptureActive(false)
      return
    }
    if (opts?.allowStart || captureActive.value) {
      setCaptureActive(true)
    }
  } catch {
    /* host not ready */
  }
}

function afterAnimationFrame() {
  return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
}

function delay(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms))
}

/** macOS needs Regular activation policy right before show; route through Rust. */
async function revealSettingsWindow() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await invoke('reveal_settings_window')
      return
    } catch (error) {
      if (attempt === 2) {
        console.error('Failed to reveal settings window:', error)
        return
      }
      await delay(40 * (attempt + 1))
    }
  }
}

onMounted(async () => {
  if (mode.value === 'overlay') {
    const onDomCaptureStarted = (event: Event) => {
      const detail = (event as CustomEvent<CaptureStartedPayload | number>).detail
      beginCaptureUi(detail)
    }
    window.addEventListener('marketon-capture-started', onDomCaptureStarted)
    unlisteners.push(() => window.removeEventListener('marketon-capture-started', onDomCaptureStarted))

    try {
      unlisteners.push(
        await listen<CaptureStartedPayload>('capture-started', (event) => {
          beginCaptureUi(event.payload)
        }),
        await listen('capture-ended', () => {
          captureEventRevision++
          setCaptureActive(false)
        }),
      )
    } catch (error) {
      console.error('Failed to arm capture listeners:', error)
    }
    // Recover mid-session after a full reload; do not use the poll for rising edge.
    await syncCaptureActiveFromBackend({ allowStart: true })
    captureSyncTimer = setInterval(() => {
      // Only poll to recover a stale active capture UI; when idle, polling cannot start capture.
      if (!captureActive.value) return
      void syncCaptureActiveFromBackend()
    }, 500)
  }

  if (mode.value === 'settings') {
    try {
      const cfg = await invoke<AppConfig>('get_config')
      await applyTheme(resolveThemePref(cfg.general))
    } catch {
      /* keep FOUC dark guard */
    }
    await revealSettingsWindow()
    try {
      const module = await import('./components/SettingsView.vue')
      SettingsView.value = markRaw(module.default)
      await nextTick()
      await afterAnimationFrame()
      await revealSettingsWindow()
    } catch (error) {
      console.error('Failed to load settings view:', error)
    }

    if (await isInstalledMode()) {
      const { checkForUpdate } = useUpdater()
      checkForUpdate(true)
    }
  }
})

onUnmounted(() => {
  if (captureSyncTimer) {
    clearInterval(captureSyncTimer)
    captureSyncTimer = null
  }
  unlisteners.forEach((unlisten) => unlisten())
  unlisteners.length = 0
})
</script>

<template>
  <component :is="SettingsView" v-if="mode === 'settings' && SettingsView" />
  <ToolbarWindow v-else-if="mode === 'toolbar'" />
  <PinWindow v-else-if="mode === 'pin'" />
  <!-- Keep DrawingOverlay mounted during capture so ink / preserve-drawings state
       survives Alt+S. While baking ink, paint it ABOVE the capture chrome until the
       freeze preview loads — transparent capture pixels punch through the window to
       the desktop, not to siblings underneath. -->
  <template v-else-if="mode === 'overlay'">
    <CaptureOverlay
      v-if="captureActive"
      :generation="captureGeneration"
      :expect-freeze="holdDrawingForCapture"
      @frame-ready="onCaptureFrameReady"
    />
    <div
      v-show="!captureActive || (holdDrawingForCapture && !captureFrameReady)"
      :class="{
        'drawing-capture-hold': captureActive && holdDrawingForCapture && !captureFrameReady,
      }"
    >
      <DrawingOverlay :capture-active="captureActive" />
    </div>
  </template>
</template>

<style scoped>
.drawing-capture-hold {
  position: fixed;
  inset: 0;
  z-index: 2147483646;
  pointer-events: none;
}
/* Children with pointer-events:auto would otherwise steal capture drags. */
.drawing-capture-hold :deep(*) {
  pointer-events: none !important;
}
</style>
