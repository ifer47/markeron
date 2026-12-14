<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { Check, RotateCcw, X } from '@lucide/vue'
import { COLOR_PALETTE } from '../constants/colors'
import { resolveAutoTextOutlineColor } from '../constants/textOutline'
import { useI18n } from '../i18n'
import {
  clampPercent,
  clampRgbChannel,
  hexToRgb,
  hsvToHex,
  hsvToRgb,
  normalizeHue,
  parseHexInput,
  rgbToHex,
  rgbToHsv,
  type HsvColor,
  type RgbColor,
} from '../utils/colorMath'
import { MAX_RECENT_COLORS, normalizeHexColor } from '../utils/colorOrder'

const { t } = useI18n()

const props = defineProps<{
  initialColor: string
  editingSlotIndex: number | null
  recentColors: readonly string[]
}>()

const emit = defineEmits<{
  confirm: [payload: { color: string; recordRecent: boolean }]
  cancel: []
}>()

function resolveInitialHex(color: string): string {
  return normalizeHexColor(color) ?? COLOR_PALETTE[0]
}

const initialHex = computed(() => resolveInitialHex(props.initialColor))
const hsv = ref<HsvColor>(rgbToHsv(hexToRgb(initialHex.value) ?? { r: 255, g: 59, b: 48 }))
const rgb = ref<RgbColor>(hexToRgb(initialHex.value) ?? { r: 255, g: 59, b: 48 })
const hexInput = ref<string>(initialHex.value)

function syncFromHex(color: string) {
  const normalized = resolveInitialHex(color)
  const parsed = hexToRgb(normalized)
  if (!parsed) return
  rgb.value = parsed
  hsv.value = rgbToHsv(parsed)
  hexInput.value = normalized
}

watch(
  () => [props.initialColor, props.editingSlotIndex] as const,
  ([color]) => {
    syncFromHex(color)
  },
)

const currentHex = computed(() => rgbToHex(rgb.value))
const huePureHex = computed(() => hsvToHex({ h: hsv.value.h, s: 100, v: 100 }))
const isEditingSlot = computed(() => props.editingSlotIndex !== null)
const defaultSlotColor = computed(() =>
  props.editingSlotIndex !== null ? (COLOR_PALETTE[props.editingSlotIndex] ?? null) : null,
)
const canRestoreDefault = computed(
  () =>
    defaultSlotColor.value !== null &&
    (initialHex.value !== defaultSlotColor.value || currentHex.value !== defaultSlotColor.value),
)

const recentSlots = computed<(string | null)[]>(() => {
  const slots: (string | null)[] = []
  for (let i = 0; i < MAX_RECENT_COLORS; i++) {
    slots.push(props.recentColors[i] ?? null)
  }
  return slots
})

function needsWhiteCheck(color: string): boolean {
  return resolveAutoTextOutlineColor(color) === '#FFFFFF'
}

function applyHsv(next: HsvColor) {
  hsv.value = {
    h: normalizeHue(next.h),
    s: clampPercent(next.s),
    v: clampPercent(next.v),
  }
  const nextRgb = hsvToRgb(hsv.value)
  rgb.value = nextRgb
  hexInput.value = rgbToHex(nextRgb)
}

function onRgbInput(channel: keyof RgbColor, event: Event) {
  const raw = (event.target as HTMLInputElement).value
  if (raw.trim() === '') return
  const parsed = Number(raw)
  if (!Number.isFinite(parsed)) return
  const nextRgb: RgbColor = { ...rgb.value, [channel]: clampRgbChannel(parsed) }
  rgb.value = nextRgb
  const nextHsv = rgbToHsv(nextRgb)
  // Keep the current hue when editing near greyscale so dragging Hue/SV stays predictable.
  hsv.value = {
    h: nextHsv.s > 0 && nextHsv.v > 0 ? nextHsv.h : hsv.value.h,
    s: nextHsv.s,
    v: nextHsv.v,
  }
  hexInput.value = rgbToHex(nextRgb)
}

function onRgbBlur(channel: keyof RgbColor, event: Event) {
  ;(event.target as HTMLInputElement).value = String(rgb.value[channel])
}

function onHexInput(event: Event) {
  const raw = (event.target as HTMLInputElement).value
  hexInput.value = raw
  const parsedHex = parseHexInput(raw)
  if (!parsedHex) return
  const nextRgb = hexToRgb(parsedHex)
  if (!nextRgb) return
  rgb.value = nextRgb
  const nextHsv = rgbToHsv(nextRgb)
  hsv.value = {
    h: nextHsv.s > 0 && nextHsv.v > 0 ? nextHsv.h : hsv.value.h,
    s: nextHsv.s,
    v: nextHsv.v,
  }
}

function onHexBlur() {
  hexInput.value = currentHex.value
}

function confirmCurrent() {
  emit('confirm', { color: currentHex.value, recordRecent: true })
}

function selectRecentColor(color: string) {
  syncFromHex(color)
  emit('confirm', { color, recordRecent: true })
}

function restoreDefaultSlotColor() {
  if (!defaultSlotColor.value) return
  syncFromHex(defaultSlotColor.value)
  emit('confirm', { color: defaultSlotColor.value, recordRecent: false })
}

function onInputKeyDown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    confirmCurrent()
  } else if (e.key === 'Escape') {
    e.preventDefault()
    e.stopPropagation()
    emit('cancel')
  }
}

const svAreaRef = ref<HTMLDivElement | null>(null)
const hueAreaRef = ref<HTMLDivElement | null>(null)

let activeDrag: { kind: 'sv' | 'hue'; pointerId: number; target: HTMLElement } | null = null

function updateSvFromPointer(clientX: number, clientY: number) {
  const el = svAreaRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return
  const s = clampPercent(((clientX - rect.left) / rect.width) * 100)
  const v = clampPercent((1 - (clientY - rect.top) / rect.height) * 100)
  applyHsv({ h: hsv.value.h, s, v })
}

function updateHueFromPointer(clientX: number) {
  const el = hueAreaRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0) return
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width))
  // Keep 360 mapped just below 360 so the thumb visually stays at the right end.
  applyHsv({ h: ratio * 359.99, s: hsv.value.s, v: hsv.value.v })
}

function startAreaDrag(kind: 'sv' | 'hue', e: PointerEvent) {
  if (e.button !== 0) return
  e.preventDefault()
  const target = e.currentTarget as HTMLElement
  activeDrag = { kind, pointerId: e.pointerId, target }
  try {
    target.setPointerCapture(e.pointerId)
  } catch {
    // best-effort pointer capture
  }
  if (kind === 'sv') {
    updateSvFromPointer(e.clientX, e.clientY)
  } else {
    updateHueFromPointer(e.clientX)
  }
  window.addEventListener('pointermove', onAreaPointerMove)
  window.addEventListener('pointerup', stopAreaDrag)
  window.addEventListener('pointercancel', stopAreaDrag)
}

function onAreaPointerMove(e: PointerEvent) {
  if (!activeDrag || e.pointerId !== activeDrag.pointerId) return
  e.preventDefault()
  if (activeDrag.kind === 'sv') {
    updateSvFromPointer(e.clientX, e.clientY)
  } else {
    updateHueFromPointer(e.clientX)
  }
}

function stopAreaDrag(e?: PointerEvent) {
  if (!activeDrag) return
  if (e && e.pointerId !== activeDrag.pointerId) return
  try {
    activeDrag.target.releasePointerCapture(activeDrag.pointerId)
  } catch {
    // pointer already released
  }
  activeDrag = null
  window.removeEventListener('pointermove', onAreaPointerMove)
  window.removeEventListener('pointerup', stopAreaDrag)
  window.removeEventListener('pointercancel', stopAreaDrag)
}

onUnmounted(() => {
  stopAreaDrag()
})
</script>

<template>
  <div class="color-picker-panel px-3 py-2.5 ui-divider-h" data-color-picker-panel @mousedown.stop>
    <!-- Header: swatch diff preview + title + confirm/cancel -->
    <div class="flex items-center justify-between gap-2 mb-2">
      <div class="flex items-center gap-2 min-w-0">
        <div class="color-picker-compare shrink-0" :title="`${initialHex} → ${currentHex}`">
          <span class="color-picker-compare-half" :style="{ backgroundColor: initialHex }" />
          <span class="color-picker-compare-half" :style="{ backgroundColor: currentHex }" />
        </div>
        <span class="text-[11px] font-semibold overlay-text-section tracking-[0.3px] font-sans truncate">
          {{ isEditingSlot ? t('panel.editSwatch') : t('panel.customColor') }}
        </span>
      </div>
      <div class="flex items-center gap-1 shrink-0">
        <button
          v-if="isEditingSlot"
          type="button"
          class="color-picker-action"
          data-color-picker-restore
          :disabled="!canRestoreDefault"
          :title="t('panel.restoreDefaultColor')"
          :aria-label="t('panel.restoreDefaultColor')"
          @click="restoreDefaultSlotColor"
        >
          <RotateCcw :size="13" />
        </button>
        <button
          type="button"
          class="color-picker-action color-picker-action--confirm"
          data-color-picker-confirm
          :title="t('panel.applyColor')"
          :aria-label="t('panel.applyColor')"
          @click="confirmCurrent"
        >
          <Check :size="13" />
        </button>
        <button
          type="button"
          class="color-picker-action"
          data-color-picker-cancel
          :title="t('panel.cancelColor')"
          :aria-label="t('panel.cancelColor')"
          @click="emit('cancel')"
        >
          <X :size="13" />
        </button>
      </div>
    </div>

    <!-- Saturation / Value canvas -->
    <div
      ref="svAreaRef"
      class="color-picker-sv relative w-full h-26 rounded-lg cursor-crosshair select-none mb-2"
      data-color-picker-sv
      :style="{ backgroundColor: huePureHex }"
      @pointerdown="startAreaDrag('sv', $event)"
    >
      <div class="color-picker-sv-white absolute inset-0 rounded-lg pointer-events-none" />
      <div class="color-picker-sv-black absolute inset-0 rounded-lg pointer-events-none" />
      <span
        aria-hidden="true"
        class="color-picker-thumb pointer-events-none"
        :style="{
          left: `${hsv.s}%`,
          top: `${100 - hsv.v}%`,
          backgroundColor: currentHex,
        }"
      />
    </div>

    <!-- Hue slider -->
    <div
      ref="hueAreaRef"
      class="color-picker-hue relative w-full h-3 rounded-full cursor-ew-resize select-none mb-2.5"
      data-color-picker-hue
      @pointerdown="startAreaDrag('hue', $event)"
    >
      <span
        aria-hidden="true"
        class="color-picker-hue-thumb pointer-events-none"
        :style="{
          left: `${(hsv.h / 360) * 100}%`,
          backgroundColor: huePureHex,
        }"
      />
    </div>

    <!-- RGB + HEX inputs -->
    <div class="grid grid-cols-[1.55fr_1fr_1fr_1fr] gap-1.5 mb-2.5">
      <label class="color-picker-field">
        <span class="color-picker-field-label">HEX</span>
        <input
          type="text"
          class="color-picker-input color-picker-input--hex"
          data-color-input="hex"
          maxlength="7"
          spellcheck="false"
          :value="hexInput"
          @input="onHexInput"
          @blur="onHexBlur"
          @keydown="onInputKeyDown"
        />
      </label>
      <label class="color-picker-field">
        <span class="color-picker-field-label">R</span>
        <input
          type="number"
          class="color-picker-input"
          data-color-input="r"
          min="0"
          max="255"
          :value="rgb.r"
          @input="onRgbInput('r', $event)"
          @blur="onRgbBlur('r', $event)"
          @keydown="onInputKeyDown"
        />
      </label>
      <label class="color-picker-field">
        <span class="color-picker-field-label">G</span>
        <input
          type="number"
          class="color-picker-input"
          data-color-input="g"
          min="0"
          max="255"
          :value="rgb.g"
          @input="onRgbInput('g', $event)"
          @blur="onRgbBlur('g', $event)"
          @keydown="onInputKeyDown"
        />
      </label>
      <label class="color-picker-field">
        <span class="color-picker-field-label">B</span>
        <input
          type="number"
          class="color-picker-input"
          data-color-input="b"
          min="0"
          max="255"
          :value="rgb.b"
          @input="onRgbInput('b', $event)"
          @blur="onRgbBlur('b', $event)"
          @keydown="onInputKeyDown"
        />
      </label>
    </div>

    <!-- Recent custom colors row (8 slots, newest first) -->
    <div data-recent-colors-section>
      <div class="flex items-center justify-between mb-1">
        <span class="text-[10px] font-medium overlay-text-section font-sans">{{ t('panel.recentColors') }}</span>
      </div>
      <div class="grid grid-cols-8 gap-1.5">
        <template v-for="(color, index) in recentSlots" :key="`recent-${index}`">
          <button
            v-if="color"
            type="button"
            class="color-picker-mini-swatch"
            :data-recent-color="color"
            :title="color"
            :aria-label="color"
            @click="selectRecentColor(color)"
          >
            <span
              class="w-5 h-5 rounded-full color-swatch-ring color-swatch-ring--compact flex items-center justify-center"
              :class="{ 'color-swatch-ring--active': currentHex === color }"
              :style="{ backgroundColor: color }"
            >
              <span
                v-if="currentHex === color"
                class="text-[9px] font-bold leading-none pointer-events-none"
                :class="needsWhiteCheck(color) ? 'text-white' : 'text-black'"
                >✓</span
              >
            </span>
          </button>
          <span v-else class="color-picker-mini-empty" aria-hidden="true" data-recent-color-empty />
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.color-picker-compare {
  display: flex;
  width: 28px;
  height: 16px;
  border-radius: 9999px;
  overflow: hidden;
  border: 1px solid var(--ui-control-border);
}

.color-picker-compare-half {
  flex: 1;
  height: 100%;
}

.color-picker-action {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 7px;
  cursor: pointer;
  color: var(--ui-control-text);
  background: var(--ui-control-bg);
  transition:
    background 0.12s,
    color 0.12s;
}

.color-picker-action:hover {
  background: var(--ui-control-bg-strong);
  color: var(--ui-tool-text-hover);
}

.color-picker-action:disabled {
  opacity: 0.32;
  cursor: default;
  background: var(--ui-bg-subtle-hover);
  color: var(--ui-text-icon);
}

.color-picker-action:disabled:hover {
  background: var(--ui-bg-subtle-hover);
  color: var(--ui-text-icon);
}

.color-picker-action--confirm {
  background: var(--ui-accent-bg-active);
  color: var(--ui-tool-text-active);
  box-shadow: inset 0 0 0 1px var(--ui-accent-border);
}

.color-picker-action--confirm:hover {
  background: var(--ui-accent);
  color: #ffffff;
}

.color-picker-sv {
  box-shadow: inset 0 0 0 1px var(--ui-control-border);
  touch-action: none;
}

.color-picker-sv-white {
  background: linear-gradient(to right, #ffffff, rgba(255, 255, 255, 0));
}

.color-picker-sv-black {
  background: linear-gradient(to top, #000000, rgba(0, 0, 0, 0));
}

.color-picker-thumb {
  position: absolute;
  width: 12px;
  height: 12px;
  border-radius: 9999px;
  border: 2px solid #ffffff;
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.45),
    0 1px 4px rgba(0, 0, 0, 0.4);
  transform: translate(-50%, -50%);
}

.color-picker-hue {
  background: linear-gradient(
    to right,
    #ff0000 0%,
    #ffff00 17%,
    #00ff00 33%,
    #00ffff 50%,
    #0000ff 67%,
    #ff00ff 83%,
    #ff0000 100%
  );
  box-shadow: inset 0 0 0 1px var(--ui-control-border);
  touch-action: none;
}

.color-picker-hue-thumb {
  position: absolute;
  top: 50%;
  width: 14px;
  height: 14px;
  border-radius: 9999px;
  border: 2px solid #ffffff;
  box-shadow:
    0 0 0 1px rgba(0, 0, 0, 0.45),
    0 1px 3px rgba(0, 0, 0, 0.35);
  transform: translate(-50%, -50%);
}

.color-picker-field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.color-picker-field-label {
  font-size: 9px;
  line-height: 1;
  font-weight: 600;
  letter-spacing: 0.4px;
  color: var(--ui-text-overlay-section);
  font-family: var(--font-text);
}

.color-picker-input {
  width: 100%;
  min-width: 0;
  height: 24px;
  padding: 0 5px;
  border-radius: 6px;
  border: 1px solid var(--ui-control-border);
  background: var(--ui-control-bg-soft);
  color: var(--ui-control-text-hover);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  outline: none;
  text-align: center;
  -moz-appearance: textfield;
}

.color-picker-input--hex {
  text-transform: uppercase;
}

.color-picker-input::-webkit-inner-spin-button,
.color-picker-input::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}

.color-picker-input:focus {
  border-color: var(--ui-accent-border-strong);
  box-shadow: 0 0 0 1.5px var(--ui-accent-ring);
}

.color-picker-mini-swatch {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  border-radius: 9999px;
  background: transparent;
  cursor: pointer;
  margin: 0 auto;
  transition: transform 0.12s;
}

.color-picker-mini-swatch:hover {
  transform: scale(1.15);
}

.color-picker-mini-empty {
  display: block;
  width: 18px;
  height: 18px;
  margin: 4px auto;
  border-radius: 9999px;
  border: 1px dashed var(--ui-control-border-hover);
  background: var(--ui-control-bg-soft);
}
</style>
