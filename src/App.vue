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

if (mode.value === 'settings') {
  document.documentElement.classList.add('settings')
  document.documentElement.dataset.theme = 'dark'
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
    unlisteners.push(
      await listen('capture-started', () => {
        captureActive.value = true
      }),
      await listen('capture-ended', () => {
        captureActive.value = false
      }),
    )
    // The overlay webview can still be loading when the very first shortcut
    // fires; recover the state instead of showing DrawingOverlay over capture.
    try {
      captureActive.value = await invoke<boolean>('capture_is_active')
    } catch {
      /* older host or no capture state */
    }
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
  unlisteners.forEach((unlisten) => unlisten())
  unlisteners.length = 0
})
</script>

<template>
  <component :is="SettingsView" v-if="mode === 'settings' && SettingsView" />
  <ToolbarWindow v-else-if="mode === 'toolbar'" />
  <PinWindow v-else-if="mode === 'pin'" />
  <CaptureOverlay v-else-if="mode === 'overlay' && captureActive" />
  <DrawingOverlay v-else-if="mode === 'overlay'" />
</template>
