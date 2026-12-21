<script setup lang="ts">
import { ref, watch, computed, onMounted, nextTick } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { enable, disable } from '@tauri-apps/plugin-autostart'
import type { AppConfig } from '../../types/app'
import type { DragMode } from '../../utils/dragMode'
import { DRAG_MODE_OPTIONS } from '../../utils/dragMode'
import type { DefaultEntryMode } from '../../utils/entryMode'
import { DEFAULT_ENTRY_MODE_OPTIONS } from '../../utils/entryMode'
import type { WhiteboardBackground, WhiteboardPattern } from '../../utils/whiteboardBackground'
import { WHITEBOARD_BACKGROUND_OPTIONS, WHITEBOARD_PATTERN_OPTIONS } from '../../utils/whiteboardBackground'
import type { EraserMode } from '../../utils/eraserMode'
import { ERASER_MODE_OPTIONS } from '../../utils/eraserMode'
import { LASER_MODE_OPTIONS, type LaserMode } from '../../utils/laserMode'
import { CURSOR_SCALE_OPTIONS, type CursorScalePercent } from '../../utils/cursorScale'
import {
  PEN_CURSOR_ROTATION_MAX,
  PEN_CURSOR_ROTATION_MIN,
  PEN_CURSOR_ROTATION_STEP,
  normalizePenCursorRotation,
} from '../../utils/penCursor'
import { applyTheme, type ThemePreference } from '../../composables/useAppTheme'
import { useI18n } from '../../i18n'
import { isMacOS } from '../../utils/platform'
import { isInstalledMode, resolvePortableMode, supportsAutostart } from '../../utils/portable'
import HelpTruncateLabel from './HelpTruncateLabel.vue'

const autoStartBusy = ref(false)
const autoStartError = ref<string | null>(null)
let autoStartErrorTimer: ReturnType<typeof setTimeout> | null = null

function showAutoStartError(text: string) {
  autoStartError.value = text
  if (autoStartErrorTimer) clearTimeout(autoStartErrorTimer)
  autoStartErrorTimer = setTimeout(() => {
    autoStartError.value = null
    autoStartErrorTimer = null
  }, 5000)
}

const { t, locale, setLocale, availableLocales } = useI18n()

const portableMode = ref<boolean | null>(null)
const autostartAvailable = ref(false)

const localeLabels: Record<string, string> = {
  en: 'English',
  'zh-CN': '\u7b80\u4f53\u4e2d\u6587',
}

const localeOpen = ref(false)
const localeDropdownRef = ref<HTMLElement | null>(null)

const themeOptions = ['dark', 'light', 'system'] as const
const dragModeOptions = DRAG_MODE_OPTIONS
const defaultEntryModeOptions = DEFAULT_ENTRY_MODE_OPTIONS
const whiteboardStyleOptions = WHITEBOARD_BACKGROUND_OPTIONS.flatMap((background) =>
  WHITEBOARD_PATTERN_OPTIONS.map((pattern) => ({
    key: `${background}-${pattern}`,
    background,
    pattern,
  })),
)

function whiteboardStyleLabelKey(background: WhiteboardBackground, pattern: WhiteboardPattern): string {
  if (background === 'white') {
    return pattern === 'dots' ? 'settings.whiteboardStyleWhiteDots' : 'settings.whiteboardStyleWhitePlain'
  }
  return pattern === 'dots' ? 'settings.whiteboardStyleBlackDots' : 'settings.whiteboardStyleBlackPlain'
}
const eraserModeOptions = ERASER_MODE_OPTIONS
const laserModeOptions = LASER_MODE_OPTIONS
const cursorScaleOptions = CURSOR_SCALE_OPTIONS
const modKeyLabel = computed(() => (isMacOS() ? 'Command' : 'Ctrl'))

/** Esc and the annotation toggle both leave ink behind; spell out what each one does. */
const preserveDrawingsHint = computed(() =>
  t('settings.preserveDrawingsHint', {
    toggle: props.shortcuts.toggleDrawing || t('settings.shortcutNotSet'),
  }),
)

function themeLabelKey(opt: ThemePreference): string {
  if (opt === 'dark') return 'settings.themeDark'
  if (opt === 'light') return 'settings.themeLight'
  return 'settings.themeSystem'
}

const dragModeDescKey = computed(() => {
  switch (props.dragMode) {
    case 'hover':
      return 'settings.dragModeDescHover'
    case 'modifier':
      return 'settings.dragModeDescModifier'
    default:
      return 'settings.dragModeDescOff'
  }
})

const dragModeDesc = computed(() =>
  t(dragModeDescKey.value, props.dragMode === 'modifier' ? { modKey: modKeyLabel.value } : undefined),
)

const laserModeDesc = computed(() =>
  t(props.laserMode === 'trail' ? 'settings.laserModeDescTrail' : 'settings.laserModeDescWriting'),
)

const props = defineProps<{
  theme: ThemePreference
  dragMode: DragMode
  defaultEntryMode: DefaultEntryMode
  whiteboardBackground: WhiteboardBackground
  whiteboardPattern: WhiteboardPattern
  eraserMode: EraserMode
  laserMode: LaserMode
  cursorScale: CursorScalePercent
  penCursorRotation: number
  autoRevertToPen: boolean
  reverseArrowDirection: boolean
  guideLines: boolean
  inkTaper: boolean
  preserveDrawings: boolean
  whiteboardPreserveDrawings: boolean
  autoStartEnabled: boolean
  angleSnapStep: number
  /** Live global shortcuts, so the hint under "Keep ink after exit" shows the user's own keys. */
  shortcuts: AppConfig['shortcuts']
}>()

const emit = defineEmits<{
  'update:theme': [value: ThemePreference]
  'update:dragMode': [value: DragMode]
  'update:defaultEntryMode': [value: DefaultEntryMode]
  'update:whiteboardBackground': [value: WhiteboardBackground]
  'update:whiteboardPattern': [value: WhiteboardPattern]
  'update:eraserMode': [value: EraserMode]
  'update:laserMode': [value: LaserMode]
  'update:cursorScale': [value: CursorScalePercent]
  'update:penCursorRotation': [value: number]
  'update:autoRevertToPen': [value: boolean]
  'update:reverseArrowDirection': [value: boolean]
  'update:guideLines': [value: boolean]
  'update:inkTaper': [value: boolean]
  'update:preserveDrawings': [value: boolean]
  'update:whiteboardPreserveDrawings': [value: boolean]
  'update:autoStartEnabled': [value: boolean]
  'update:angleSnapStep': [value: number]
}>()

async function changeLocale(loc: string) {
  localeOpen.value = false
  if (loc === locale.locale) return
  setLocale(loc)
  try {
    await invoke('save_locale', { locale: loc })
  } catch (error) {
    console.error('Failed to save locale:', error)
  }
}

function toggleLocaleDropdown() {
  localeOpen.value = !localeOpen.value
  if (localeOpen.value) {
    nextTick(() => {
      document.addEventListener('click', closeLocaleDropdown, { once: true })
    })
  }
}

function closeLocaleDropdown(e: MouseEvent) {
  if (localeDropdownRef.value && !localeDropdownRef.value.contains(e.target as Node)) {
    localeOpen.value = false
  } else if (localeOpen.value) {
    nextTick(() => {
      document.addEventListener('click', closeLocaleDropdown, { once: true })
    })
  }
}

async function toggleAutoStart() {
  // Never touch OS autostart unless we confirmed a normal install.
  if (autoStartBusy.value || !autostartAvailable.value || portableMode.value !== false || !(await isInstalledMode()))
    return
  const nextValue = !props.autoStartEnabled
  autoStartBusy.value = true
  autoStartError.value = null
  try {
    if (nextValue) {
      await enable()
    } else {
      await disable()
    }
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
        autoStart: nextValue,
      }
    cfg.general.autoStart = nextValue
    await invoke('save_general', { general: cfg.general })
    emit('update:autoStartEnabled', nextValue)
  } catch (error) {
    console.error('Failed to toggle auto start:', error)
    showAutoStartError(nextValue ? t('settings.autoStartFailedEnable') : t('settings.autoStartFailedDisable'))
  } finally {
    autoStartBusy.value = false
  }
}

onMounted(async () => {
  portableMode.value = await resolvePortableMode()
  autostartAvailable.value = await supportsAutostart()
})

function dragModeLabel(mode: DragMode): string {
  if (mode === 'modifier') return t('settings.dragModeModifier', { modKey: modKeyLabel.value })
  return t(`settings.dragMode${mode === 'off' ? 'Off' : 'Hover'}`)
}

async function setDragMode(mode: DragMode) {
  if (mode === props.dragMode) return
  emit('update:dragMode', mode)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: mode,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.dragMode = mode
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save drag mode:', error)
  }
}

async function setTheme(next: ThemePreference) {
  if (next === props.theme) return
  emit('update:theme', next)
  await applyTheme(next)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        preserveDrawings: props.preserveDrawings,
        whiteboardPreserveDrawings: props.whiteboardPreserveDrawings,
        angleSnapStep: props.angleSnapStep,
        theme: next,
      }
    cfg.general.theme = next
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save theme:', error)
  }
}

async function setEraserMode(mode: EraserMode) {
  if (mode === props.eraserMode) return
  emit('update:eraserMode', mode)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        defaultEntryMode: props.defaultEntryMode,
        eraserMode: mode,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.eraserMode = mode
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save eraser mode:', error)
  }
}

async function setLaserMode(mode: LaserMode) {
  if (mode === props.laserMode) return
  emit('update:laserMode', mode)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        laserMode: mode,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.laserMode = mode
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save laser mode:', error)
  }
}

async function setCursorScale(scale: CursorScalePercent) {
  if (scale === props.cursorScale) return
  emit('update:cursorScale', scale)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        cursorScale: scale,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.cursorScale = scale
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save cursor size:', error)
  }
}

async function toggleAutoRevertToPen() {
  const newValue = !props.autoRevertToPen
  emit('update:autoRevertToPen', newValue)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        autoRevertToPen: newValue,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.autoRevertToPen = newValue
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save auto-revert-to-pen setting:', error)
  }
}

async function toggleReverseArrowDirection() {
  const newValue = !props.reverseArrowDirection
  emit('update:reverseArrowDirection', newValue)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        reverseArrowDirection: newValue,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.reverseArrowDirection = newValue
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save reverse-arrow-direction setting:', error)
  }
}

async function toggleGuideLines() {
  const newValue = !props.guideLines
  emit('update:guideLines', newValue)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        guideLines: newValue,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.guideLines = newValue
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save guide-lines setting:', error)
  }
}

async function toggleInkTaper() {
  const newValue = !props.inkTaper
  emit('update:inkTaper', newValue)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        inkTaper: newValue,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.inkTaper = newValue
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save ink taper setting:', error)
  }
}

async function setDefaultEntryMode(mode: DefaultEntryMode) {
  if (mode === props.defaultEntryMode) return
  emit('update:defaultEntryMode', mode)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        defaultEntryMode: mode,
        whiteboardBackground: props.whiteboardBackground,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.defaultEntryMode = mode
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save default entry mode:', error)
  }
}

async function setWhiteboardStyle(background: WhiteboardBackground, pattern: WhiteboardPattern) {
  const bgChanged = background !== props.whiteboardBackground
  const patternChanged = pattern !== props.whiteboardPattern
  if (!bgChanged && !patternChanged) return
  if (bgChanged) emit('update:whiteboardBackground', background)
  if (patternChanged) emit('update:whiteboardPattern', pattern)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        defaultEntryMode: props.defaultEntryMode,
        whiteboardBackground: background,
        whiteboardPattern: pattern,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.whiteboardBackground = background
    cfg.general.whiteboardPattern = pattern
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save whiteboard style:', error)
  }
}

async function togglePreserveDrawings() {
  const newValue = !props.preserveDrawings
  emit('update:preserveDrawings', newValue)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.preserveDrawings = newValue
    cfg.general.angleSnapStep = props.angleSnapStep
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save preserve drawings setting:', error)
  }
}

async function toggleWhiteboardPreserveDrawings() {
  const newValue = !props.whiteboardPreserveDrawings
  emit('update:whiteboardPreserveDrawings', newValue)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.whiteboardPreserveDrawings = newValue
    cfg.general.angleSnapStep = props.angleSnapStep
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save whiteboard preserve drawings setting:', error)
  }
}

const angleSnapDraft = ref(props.angleSnapStep)
const angleValueFocused = ref(false)

watch(
  () => props.angleSnapStep,
  (value) => {
    angleSnapDraft.value = value
  },
)

function clampAngleSnapStep(value: number): number {
  return Math.min(90, Math.max(1, value))
}

function onAngleSliderInput(e: Event) {
  angleSnapDraft.value = clampAngleSnapStep(Number((e.target as HTMLInputElement).value))
}

async function onAngleSliderChange(e: Event) {
  await commitAngleSnapStep(clampAngleSnapStep(Number((e.target as HTMLInputElement).value)))
}

function onAngleNumberInput(e: Event) {
  const raw = (e.target as HTMLInputElement).value
  if (raw === '') return
  const parsed = Number(raw)
  if (!Number.isNaN(parsed)) angleSnapDraft.value = clampAngleSnapStep(parsed)
}

async function onAngleNumberChange(e: Event) {
  const target = e.target as HTMLInputElement
  const raw = target.value
  const parsed = raw === '' ? props.angleSnapStep : Number(raw)
  const step = Number.isFinite(parsed) ? clampAngleSnapStep(parsed) : props.angleSnapStep
  target.value = String(step)
  await commitAngleSnapStep(step)
}

async function commitAngleSnapStep(step: number) {
  angleSnapDraft.value = step
  if (step === props.angleSnapStep) return
  emit('update:angleSnapStep', step)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.angleSnapStep = step
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save snap step setting:', error)
  }
}

const penCursorRotationDraft = ref(props.penCursorRotation)
const penRotationValueFocused = ref(false)

watch(
  () => props.penCursorRotation,
  (value) => {
    penCursorRotationDraft.value = value
  },
)

function clampPenCursorRotation(value: number): number {
  return Math.min(PEN_CURSOR_ROTATION_MAX, Math.max(PEN_CURSOR_ROTATION_MIN, Math.round(value)))
}

function onPenRotationSliderInput(e: Event) {
  penCursorRotationDraft.value = clampPenCursorRotation(Number((e.target as HTMLInputElement).value))
}

async function onPenRotationSliderChange(e: Event) {
  await commitPenCursorRotation(clampPenCursorRotation(Number((e.target as HTMLInputElement).value)))
}

function onPenRotationNumberInput(e: Event) {
  const raw = (e.target as HTMLInputElement).value
  if (raw === '') return
  const parsed = Number(raw)
  if (!Number.isNaN(parsed)) penCursorRotationDraft.value = clampPenCursorRotation(parsed)
}

async function onPenRotationNumberChange(e: Event) {
  const target = e.target as HTMLInputElement
  const raw = target.value
  const parsed = raw === '' ? props.penCursorRotation : Number(raw)
  const rotation = Number.isFinite(parsed) ? normalizePenCursorRotation(parsed) : props.penCursorRotation
  target.value = String(rotation)
  await commitPenCursorRotation(rotation)
}

async function commitPenCursorRotation(rotation: number) {
  penCursorRotationDraft.value = rotation
  if (rotation === props.penCursorRotation) return
  emit('update:penCursorRotation', rotation)
  try {
    const cfg = await invoke<AppConfig>('get_config')
    if (!cfg.general)
      cfg.general = {
        dragMode: props.dragMode,
        preserveDrawings: false,
        whiteboardPreserveDrawings: true,
        angleSnapStep: props.angleSnapStep,
      }
    cfg.general.penCursorRotation = rotation
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to save pen cursor rotation:', error)
  }
}
</script>

<template>
  <div class="flex-1 flex flex-col px-7 pt-2 pb-6 overflow-y-auto settings-scroll">
    <h2 class="font-semibold settings-text-title mb-4">{{ t('settings.generalTitle') }}</h2>

    <div class="flex flex-col gap-2">
      <div class="settings-card settings-card--popover-host" :class="{ 'relative z-20': localeOpen }">
        <div class="settings-card-row">
          <span class="settings-text-label">{{ t('settings.language') }}</span>
          <div ref="localeDropdownRef" class="relative">
            <button
              class="flex items-center gap-1.5 px-3 py-1.25 rounded-md ui-select cursor-pointer outline-none"
              @click="toggleLocaleDropdown"
            >
              {{ localeLabels[locale.locale] || locale.locale }}
              <svg
                class="w-3 h-3 settings-text-icon transition-transform duration-150"
                :class="localeOpen ? 'rotate-180' : ''"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            <Transition name="dropdown">
              <div
                v-if="localeOpen"
                class="absolute right-0 top-full mt-1 min-w-30 py-1 rounded-lg ui-popover z-50 overflow-hidden"
              >
                <button
                  v-for="loc in availableLocales"
                  :key="loc"
                  class="w-full flex items-center gap-2 px-3 py-1.5 settings-text-value border-none cursor-pointer transition-colors duration-100"
                  :class="locale.locale === loc ? 'settings-locale-item--active' : 'settings-locale-item'"
                  @click="changeLocale(loc)"
                >
                  <svg
                    v-if="locale.locale === loc"
                    class="w-3 h-3 shrink-0"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2.5"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                  <span v-else class="w-3 shrink-0"></span>
                  {{ localeLabels[loc] || loc }}
                </button>
              </div>
            </Transition>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <span class="settings-text-label">{{ t('settings.theme') }}</span>
          <div class="flex items-center gap-1">
            <button
              v-for="opt in themeOptions"
              :key="opt"
              type="button"
              class="px-2 py-1 rounded-md ui-segment leading-none transition-colors duration-120 whitespace-nowrap"
              :class="{ 'ui-segment--active': theme === opt }"
              @click="setTheme(opt)"
            >
              {{ t(themeLabelKey(opt)) }}
            </button>
          </div>
        </div>
      </div>

      <div v-if="autostartAvailable" class="settings-card">
        <div class="settings-card-row">
          <span class="settings-text-label">{{ t('settings.autoStart') }}</span>
          <button
            role="switch"
            :aria-checked="autoStartEnabled"
            :aria-label="t('settings.autoStart')"
            :disabled="autoStartBusy"
            class="relative w-8 h-4.5 rounded-full transition-colors duration-200 cursor-pointer border-none p-0 outline-none shadow-inner disabled:opacity-50 disabled:cursor-wait"
            :class="autoStartEnabled ? 'settings-toggle-on' : 'settings-toggle-off'"
            @click="toggleAutoStart"
          >
            <span
              class="absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white shadow-md transition-transform duration-200"
              :class="autoStartEnabled ? 'translate-x-3.5' : 'translate-x-0'"
            />
          </button>
        </div>
        <Transition name="msg">
          <div v-if="autoStartError" class="px-3.5 pb-2.5 -mt-1">
            <div class="px-3 py-1.5 rounded-md settings-msg-error text-xs leading-snug">
              {{ autoStartError }}
            </div>
          </div>
        </Transition>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <HelpTruncateLabel :text="t('settings.dragMode')" :tip="dragModeDesc" />
          <div class="flex items-center gap-1 shrink-0 flex-wrap justify-end max-w-[62%]">
            <button
              v-for="mode in dragModeOptions"
              :key="mode"
              class="px-2 py-1 rounded-md ui-segment leading-none transition-colors duration-120 whitespace-nowrap"
              :class="{ 'ui-segment--active': dragMode === mode }"
              :aria-pressed="dragMode === mode"
              @click="setDragMode(mode)"
            >
              {{ dragModeLabel(mode) }}
            </button>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <HelpTruncateLabel :text="t('settings.angleSnapStep')" :tip="t('settings.angleSnapStepDesc')" />
          <div class="flex items-center gap-2 shrink-0">
            <input
              type="range"
              class="angle-snap-range"
              min="1"
              max="90"
              step="1"
              :value="angleSnapDraft"
              :aria-label="t('settings.angleSnapStep')"
              @input="onAngleSliderInput"
              @change="onAngleSliderChange"
            />
            <label class="angle-snap-value" :class="{ 'angle-snap-value--focused': angleValueFocused }">
              <input
                type="number"
                class="angle-snap-number"
                min="1"
                max="90"
                step="1"
                :value="angleSnapDraft"
                :aria-label="t('settings.angleSnapStep')"
                @input="onAngleNumberInput"
                @change="onAngleNumberChange"
                @focus="angleValueFocused = true"
                @blur="angleValueFocused = false"
              />
              <span class="angle-snap-degree">°</span>
            </label>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <HelpTruncateLabel :text="t('settings.cursorScale')" :tip="t('settings.cursorScaleDesc')" />
          <div class="flex items-center gap-1 shrink-0 flex-wrap justify-end max-w-[62%]">
            <button
              v-for="scale in cursorScaleOptions"
              :key="scale"
              class="px-2 py-1 rounded-md ui-segment leading-none transition-colors duration-120 whitespace-nowrap"
              :class="{ 'ui-segment--active': cursorScale === scale }"
              :aria-pressed="cursorScale === scale"
              @click="setCursorScale(scale)"
            >
              {{ scale }}%
            </button>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <HelpTruncateLabel :text="t('settings.penCursorRotation')" :tip="t('settings.penCursorRotationDesc')" />
          <div class="flex items-center gap-2 shrink-0">
            <input
              type="range"
              class="angle-snap-range"
              :min="PEN_CURSOR_ROTATION_MIN"
              :max="PEN_CURSOR_ROTATION_MAX"
              :step="PEN_CURSOR_ROTATION_STEP"
              :value="penCursorRotationDraft"
              :aria-label="t('settings.penCursorRotation')"
              @input="onPenRotationSliderInput"
              @change="onPenRotationSliderChange"
            />
            <label class="angle-snap-value" :class="{ 'angle-snap-value--focused': penRotationValueFocused }">
              <input
                type="number"
                class="angle-snap-number angle-snap-number--wide"
                :min="PEN_CURSOR_ROTATION_MIN"
                :max="PEN_CURSOR_ROTATION_MAX"
                :step="PEN_CURSOR_ROTATION_STEP"
                :value="penCursorRotationDraft"
                :aria-label="t('settings.penCursorRotation')"
                @input="onPenRotationNumberInput"
                @change="onPenRotationNumberChange"
                @focus="penRotationValueFocused = true"
                @blur="penRotationValueFocused = false"
              />
              <span class="angle-snap-degree">°</span>
            </label>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <span class="settings-text-label">{{ t('settings.eraserMode') }}</span>
          <div class="flex items-center gap-1 shrink-0 flex-wrap justify-end max-w-[62%]">
            <button
              v-for="mode in eraserModeOptions"
              :key="mode"
              class="px-2 py-1 rounded-md ui-segment leading-none transition-colors duration-120 whitespace-nowrap"
              :class="{ 'ui-segment--active': eraserMode === mode }"
              :aria-pressed="eraserMode === mode"
              @click="setEraserMode(mode)"
            >
              {{ t(`settings.eraserMode${mode === 'stroke' ? 'Stroke' : 'Object'}`) }}
            </button>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <HelpTruncateLabel :text="t('settings.laserMode')" :tip="laserModeDesc" />
          <div class="flex items-center gap-1 shrink-0 flex-wrap justify-end max-w-[62%]">
            <button
              v-for="mode in laserModeOptions"
              :key="mode"
              class="px-2 py-1 rounded-md ui-segment leading-none transition-colors duration-120 whitespace-nowrap"
              :class="{ 'ui-segment--active': laserMode === mode }"
              :aria-pressed="laserMode === mode"
              @click="setLaserMode(mode)"
            >
              {{ t(`settings.laserMode${mode === 'trail' ? 'Trail' : 'Writing'}`) }}
            </button>
          </div>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <HelpTruncateLabel :text="t('settings.autoRevertToPen')" :tip="t('settings.autoRevertToPenDesc')" />
          <button
            role="switch"
            :aria-checked="autoRevertToPen"
            :aria-label="t('settings.autoRevertToPen')"
            class="relative w-8 h-4.5 rounded-full transition-colors duration-200 cursor-pointer border-none p-0 outline-none shadow-inner"
            :class="autoRevertToPen ? 'settings-toggle-on' : 'settings-toggle-off'"
            @click="toggleAutoRevertToPen"
          >
            <span
              class="absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white shadow-md transition-transform duration-200"
              :class="autoRevertToPen ? 'translate-x-3.5' : 'translate-x-0'"
            />
          </button>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <HelpTruncateLabel
            :text="t('settings.reverseArrowDirection')"
            :tip="t('settings.reverseArrowDirectionDesc')"
          />
          <button
            role="switch"
            :aria-checked="reverseArrowDirection"
            :aria-label="t('settings.reverseArrowDirection')"
            class="relative w-8 h-4.5 rounded-full transition-colors duration-200 cursor-pointer border-none p-0 outline-none shadow-inner"
            :class="reverseArrowDirection ? 'settings-toggle-on' : 'settings-toggle-off'"
            @click="toggleReverseArrowDirection"
          >
            <span
              class="absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white shadow-md transition-transform duration-200"
              :class="reverseArrowDirection ? 'translate-x-3.5' : 'translate-x-0'"
            />
          </button>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <HelpTruncateLabel :text="t('settings.guideLines')" :tip="t('settings.guideLinesDesc')" />
          <button
            role="switch"
            :aria-checked="guideLines"
            :aria-label="t('settings.guideLines')"
            class="relative w-8 h-4.5 rounded-full transition-colors duration-200 cursor-pointer border-none p-0 outline-none shadow-inner"
            :class="guideLines ? 'settings-toggle-on' : 'settings-toggle-off'"
            @click="toggleGuideLines"
          >
            <span
              class="absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white shadow-md transition-transform duration-200"
              :class="guideLines ? 'translate-x-3.5' : 'translate-x-0'"
            />
          </button>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-row">
          <HelpTruncateLabel :text="t('settings.inkTaper')" :tip="t('settings.inkTaperDesc')" />
          <button
            role="switch"
            :aria-checked="inkTaper"
            :aria-label="t('settings.inkTaper')"
            class="relative w-8 h-4.5 rounded-full transition-colors duration-200 cursor-pointer border-none p-0 outline-none shadow-inner"
            :class="inkTaper ? 'settings-toggle-on' : 'settings-toggle-off'"
            @click="toggleInkTaper"
          >
            <span
              class="absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white shadow-md transition-transform duration-200"
              :class="inkTaper ? 'translate-x-3.5' : 'translate-x-0'"
            />
          </button>
        </div>
      </div>

      <div class="settings-card">
        <div class="settings-card-header">
          <span class="settings-text-label">{{ t('settings.whiteboardSection') }}</span>
        </div>

        <div class="settings-card-row settings-card-row--divided">
          <span class="settings-text-label">{{ t('settings.defaultEntryMode') }}</span>
          <div class="flex items-center gap-1 shrink-0 flex-wrap justify-end max-w-[62%]">
            <button
              v-for="mode in defaultEntryModeOptions"
              :key="mode"
              class="px-2 py-1 rounded-md ui-segment leading-none transition-colors duration-120 whitespace-nowrap"
              :class="{ 'ui-segment--active': defaultEntryMode === mode }"
              :aria-pressed="defaultEntryMode === mode"
              @click="setDefaultEntryMode(mode)"
            >
              {{ t(`settings.defaultEntryMode${mode === 'screen' ? 'Screen' : 'Whiteboard'}`) }}
            </button>
          </div>
        </div>

        <div class="settings-card-row settings-card-row--divided">
          <HelpTruncateLabel :text="t('settings.whiteboardStyle')" :tip="t('settings.whiteboardStyleDesc')" />
          <div class="flex items-center gap-1.5 shrink-0">
            <button
              v-for="styleOpt in whiteboardStyleOptions"
              :key="styleOpt.key"
              type="button"
              class="whiteboard-style-swatch"
              :class="[
                `whiteboard-style-swatch--${styleOpt.background}`,
                styleOpt.pattern === 'dots' ? 'whiteboard-style-swatch--dots' : '',
                whiteboardBackground === styleOpt.background && whiteboardPattern === styleOpt.pattern
                  ? 'whiteboard-style-swatch--active'
                  : '',
              ]"
              :title="t(whiteboardStyleLabelKey(styleOpt.background, styleOpt.pattern))"
              :aria-label="t(whiteboardStyleLabelKey(styleOpt.background, styleOpt.pattern))"
              :aria-pressed="whiteboardBackground === styleOpt.background && whiteboardPattern === styleOpt.pattern"
              @click="setWhiteboardStyle(styleOpt.background, styleOpt.pattern)"
            />
          </div>
        </div>

        <div class="settings-card-row settings-card-row--divided">
          <HelpTruncateLabel :text="t('settings.preserveDrawings')" :tip="preserveDrawingsHint" />
          <button
            role="switch"
            :aria-checked="preserveDrawings"
            :aria-label="t('settings.preserveDrawings')"
            class="relative w-8 h-4.5 shrink-0 rounded-full transition-colors duration-200 cursor-pointer border-none p-0 outline-none shadow-inner"
            :class="preserveDrawings ? 'settings-toggle-on' : 'settings-toggle-off'"
            @click="togglePreserveDrawings"
          >
            <span
              class="absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white shadow-md transition-transform duration-200"
              :class="preserveDrawings ? 'translate-x-3.5' : 'translate-x-0'"
            />
          </button>
        </div>

        <div class="settings-card-row settings-card-row--divided">
          <span class="settings-text-label">{{ t('settings.whiteboardPreserveDrawings') }}</span>
          <button
            role="switch"
            :aria-checked="whiteboardPreserveDrawings"
            :aria-label="t('settings.whiteboardPreserveDrawings')"
            class="relative w-8 h-4.5 rounded-full transition-colors duration-200 cursor-pointer border-none p-0 outline-none shadow-inner"
            :class="whiteboardPreserveDrawings ? 'settings-toggle-on' : 'settings-toggle-off'"
            @click="toggleWhiteboardPreserveDrawings"
          >
            <span
              class="absolute top-0.5 left-0.5 size-3.5 rounded-full bg-white shadow-md transition-transform duration-200"
              :class="whiteboardPreserveDrawings ? 'translate-x-3.5' : 'translate-x-0'"
            />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.angle-snap-range {
  width: 9rem;
  height: 22px;
  appearance: none;
  -webkit-appearance: none;
  background: transparent;
  cursor: pointer;
  outline: none;
}

.angle-snap-range::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 999px;
  background: var(--ui-control-bg-strong);
}

.angle-snap-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 14px;
  height: 14px;
  margin-top: -5px;
  border-radius: 50%;
  border: 1px solid var(--ui-accent-border-strong);
  background: var(--ui-accent);
  box-shadow: 0 0 0 2px var(--ui-accent-ring);
  transition: transform 0.12s ease;
}

.angle-snap-range:hover::-webkit-slider-thumb,
.angle-snap-range:focus-visible::-webkit-slider-thumb {
  transform: scale(1.15);
}

.angle-snap-range::-moz-range-track {
  height: 4px;
  border-radius: 999px;
  background: var(--ui-control-bg-strong);
}

.angle-snap-range::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border: 1px solid var(--ui-accent-border-strong);
  border-radius: 50%;
  background: var(--ui-accent);
  box-shadow: 0 0 0 2px var(--ui-accent-ring);
}

.angle-snap-value {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 1px;
  height: 22px;
  padding: 0 0.5rem;
  border-radius: 999px;
  border: 1px solid var(--ui-control-border);
  background: var(--ui-control-bg);
  cursor: text;
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.angle-snap-value:hover {
  border-color: var(--ui-control-border-hover);
  background: var(--ui-control-bg-hover);
}

.angle-snap-value--focused {
  border-color: var(--ui-accent-border);
  background: var(--ui-control-bg-hover);
  box-shadow: 0 0 0 2px var(--ui-accent-ring);
}

.angle-snap-number {
  width: 1.4rem;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--ui-control-text-hover);
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1;
  text-align: center;
  outline: none;
  -moz-appearance: textfield;
  appearance: textfield;
}

.angle-snap-number--wide {
  width: 1.75rem;
}

.angle-snap-number::-webkit-inner-spin-button,
.angle-snap-number::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.angle-snap-degree {
  color: var(--ui-control-text);
  font-size: 0.75rem;
  line-height: 1;
}

.whiteboard-style-swatch {
  width: 36px;
  height: 22px;
  padding: 0;
  border-radius: 6px;
  border: 1px solid var(--ui-control-border);
  cursor: pointer;
  outline: none;
  transition:
    border-color 0.12s ease,
    box-shadow 0.12s ease,
    transform 0.12s ease;
}

.whiteboard-style-swatch:hover {
  border-color: var(--ui-control-border-hover);
}

.whiteboard-style-swatch:focus-visible {
  box-shadow: 0 0 0 2px var(--ui-accent-ring);
}

.whiteboard-style-swatch--white {
  background-color: #ffffff;
}

.whiteboard-style-swatch--black {
  background-color: #000000;
}

.whiteboard-style-swatch--white.whiteboard-style-swatch--dots {
  background-image: radial-gradient(circle, #b6bdc8 1.1px, transparent 1.2px);
  background-size: 7px 7px;
  background-position: center;
}

.whiteboard-style-swatch--black.whiteboard-style-swatch--dots {
  background-image: radial-gradient(circle, #5b626d 1.1px, transparent 1.2px);
  background-size: 7px 7px;
  background-position: center;
}

.whiteboard-style-swatch--active,
.whiteboard-style-swatch--active:hover {
  border-color: var(--ui-accent-border-strong);
  box-shadow: 0 0 0 2px var(--ui-accent-ring);
}

.dropdown-enter-active,
.dropdown-leave-active {
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}

.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.97);
}
</style>
