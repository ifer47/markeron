<script setup lang="ts">
import { nextTick, ref, watch, onUnmounted } from 'vue'
import { Palette } from '@lucide/vue'
import { useI18n } from '../i18n'

const props = defineProps<{ canReset: boolean; switchable: boolean; fill: boolean; color: string }>()
const emit = defineEmits<{ toggle: [event?: MouseEvent]; cancelToggle: []; reset: []; custom: [] }>()
const { t } = useI18n()

const feedback = ref('')
let hideTimer: ReturnType<typeof setTimeout> | undefined

function clearFeedback() {
  clearTimeout(hideTimer)
  feedback.value = ''
}

function resetFill() {
  emit('cancelToggle')
  clearFeedback()
  feedback.value = t(props.canReset ? 'tools.shapeFillColorReset' : 'tools.shapeFillColorFollowing')
  if (props.canReset) emit('reset')
  hideTimer = setTimeout(clearFeedback, 1500)
}

watch([() => props.switchable, () => props.fill], clearFeedback)
// Keep the confirmation when the reset itself removes the independent fill.
watch(
  () => props.canReset,
  (canReset) => {
    if (canReset) clearFeedback()
  },
)
onUnmounted(clearFeedback)

let initialFill = false

function onClick(event: MouseEvent) {
  if (event.detail === 1) initialFill = props.fill
  emit('toggle', event)
}

async function onDoubleClick() {
  emit('cancelToggle')
  // The OS may recognize a double-click after the single click has committed.
  if (props.fill !== initialFill) {
    emit('toggle')
    await nextTick()
  }
  emit('custom')
}
</script>

<template>
  <button
    v-if="switchable"
    type="button"
    class="color-target-switcher"
    data-color-target-switcher
    :data-color-target="fill ? 'fill' : 'stroke'"
    :title="fill ? t('panel.fillColorTargetHint') : t('panel.strokeColorTargetHint')"
    :aria-label="t('panel.fillColorTarget')"
    :aria-pressed="fill"
    aria-keyshortcuts="G"
    @mousedown="$event.detail === 2 && emit('cancelToggle')"
    @click="onClick"
    @dblclick.prevent="onDoubleClick"
    @contextmenu.prevent="resetFill"
  >
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.9"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <template v-if="fill">
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <path d="M3 10l7-7M3.5 16.5l13-13M7.5 20.5l13-13M14 21l7-7" />
      </template>
      <template v-else>
        <rect x="3.5" y="3.5" width="17" height="17" rx="3" stroke-width="2.6" />
        <path stroke-width="1.5" d="M8 10V8h2m4 0h2v2m0 4v2h-2m-4 0H8v-2" />
      </template>
    </svg>
    <span class="color-target-indicator" :style="{ backgroundColor: color }" aria-hidden="true" />
  </button>
  <button
    v-else
    type="button"
    class="color-target-switcher"
    data-custom-color-trigger
    :title="t('panel.customColor')"
    :aria-label="t('panel.customColor')"
    @click="emit('custom')"
  >
    <Palette :size="18" />
    <span class="color-target-indicator" :style="{ backgroundColor: color }" aria-hidden="true" />
  </button>
  <span v-if="feedback" role="status" class="color-target-feedback">{{ feedback }}</span>
</template>
