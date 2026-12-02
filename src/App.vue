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
const unlisteners: Array<() => void> = []
let captureSyncTimer: ReturnType<typeof setInterval> | null = null

if (mode.value === 'settings') {
  document.documentElement.classList.add('settings')
  document.documentElement.dataset.theme = 'dark'
}

function setCaptureActive(active: boolean) {
  if (captureActive.value === active) return
  captureActive.value = active
}

/** Prefer live backend state when Tauri event callbacks were dropped by HMR. */
async function syncCaptureActiveFromBackend() {
  try {
    setCaptureActive(await invoke<boolean>('capture_is_active'))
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
    // DOM event does not depend on Tauri's callback map — the Rust watchdog
    // dispatches it when `listen('capture-started')` never fires after HMR.
    // Always re-check the backend so a stale eval after Esc cannot resurrect UI.
    const onDomCaptureStarted = () => {
      void syncCaptureActiveFromBackend()
    }
    window.addEventListener('markeron-capture-started', onDomCaptureStarted)
    unlisteners.push(() => window.removeEventListener('markeron-capture-started', onDomCaptureStarted))

    try {
      unlisteners.push(
        await listen('capture-started', () => {
          void syncCaptureActiveFromBackend()
        }),
        await listen('capture-ended', () => setCaptureActive(false)),
      )
    } catch (error) {
      console.error('Failed to arm capture listeners:', error)
    }
    // The overlay webview can still be loading when the very first shortcut
    // fires; recover the state instead of showing DrawingOverlay over capture.
    await syncCaptureActiveFromBackend()
    // Keep UI in sync if event callbacks die after Vite HMR / webview recycle.
    captureSyncTimer = setInterval(() => {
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
    // Show the settings shell; load tab content afterward.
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
       survives Alt+S. CaptureOverlay sits on top while the session is active. -->
  <template v-else-if="mode === 'overlay'">
    <DrawingOverlay v-show="!captureActive" />
    <CaptureOverlay v-if="captureActive" />
  </template>
</template>
