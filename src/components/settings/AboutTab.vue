<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { getVersion } from '@tauri-apps/api/app'
import { invoke } from '@tauri-apps/api/core'
import { useI18n } from '../../i18n'
import { consumeUpdatedVersion, useUpdater } from '../../composables/useUpdater'
import { resolvePortableMode } from '../../utils/portable'
import { FEEDBACK_FORM_URL, GITHUB_ISSUES_URL, GITHUB_REPO_URL } from '../../constants/links'
import SettingsModalClose from './SettingsModalClose.vue'
import gpl from '../../../LICENSE?raw'
import legacyMit from '../../../LICENSE-MIT?raw'
import { license } from '../../../package.json'
import sponsorPayUrl from '../../assets/sponsor-pay.png'

/** Matches package.json / SECURITY.md */
const CONTACT_EMAIL = 'iamajser@gmail.com'

const { t } = useI18n()

const portableMode = ref<boolean | null>(null)
/** Set once when this launch is the build an in-app update just installed. */
const updatedTo = ref<string | null>(null)
const payModalOpen = ref(false)
const licenseDialog = ref<HTMLDialogElement | null>(null)
const licenseBody = ref<HTMLElement | null>(null)
const selectedLicense = ref(license)
const licensePicker = ref<HTMLButtonElement | null>(null)
const pickerOpen = ref(false)
const licenseOptions = computed(() => [
  { id: license, label: license },
  { id: 'MIT', label: t('about.legacyLicense') },
])

// Keep the original wording while allowing each paragraph to reflow.
const documentParts = computed(() => {
  const source = selectedLicense.value === license ? gpl : legacyMit
  const [heading, ...paragraphs] = source
    .trim()
    .replace(/(Copyright [^\n]+)\n/, '$1\n\n')
    .split(/(?:\r?\n){2,}/)
  const [title, version] = heading.split(/\r?\n/).map((line) => line.trim())
  return {
    title,
    version,
    paragraphs: paragraphs.map((paragraph) => ({
      text: paragraph.trim(),
      heading: /^ {10,}\S|^  \d+\. /.test(paragraph),
    })),
  }
})

const contactCopied = ref(false)
let contactCopiedTimer: ReturnType<typeof setTimeout> | null = null
const { status, newVersion, progress, checkForUpdate, downloadAndInstall } = useUpdater()

const updateUiExpanded = computed(
  () =>
    portableMode.value === false &&
    (status.value === 'available' ||
      status.value === 'downloading' ||
      status.value === 'installing' ||
      status.value === 'checking' ||
      status.value === 'up-to-date'),
)

const contactTitle = computed(() => (contactCopied.value ? t('about.contactCopied') : t('about.contactCopy')))

/** Keep the one-time "updated" line from stacking with a new update prompt. */
const showUpdatedNotice = computed(
  () =>
    updatedTo.value !== null &&
    status.value !== 'available' &&
    status.value !== 'downloading' &&
    status.value !== 'installing',
)

onMounted(async () => {
  portableMode.value = await resolvePortableMode()
  if (portableMode.value === false) {
    try {
      updatedTo.value = consumeUpdatedVersion(await getVersion())
    } catch {
      /* version unavailable — skip the one-time notice */
    }
  }
})

function openLicense() {
  licenseDialog.value?.showModal()
  selectLicense(license)
}

function selectLicense(id: string) {
  if (pickerOpen.value) closePicker()
  selectedLicense.value = id
  if (licenseBody.value) licenseBody.value.scrollTop = 0
}

function onPickerEscape(event: KeyboardEvent) {
  if (!pickerOpen.value) return
  event.preventDefault()
  closePicker()
}

function closePicker() {
  pickerOpen.value = false
  licensePicker.value?.focus()
}

async function checkForUpdateFromUi() {
  updatedTo.value = null
  await checkForUpdate()
}

function onEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && payModalOpen.value) {
    payModalOpen.value = false
  }
}

watch(payModalOpen, (open) => {
  if (open) {
    window.addEventListener('keydown', onEscape)
  } else {
    window.removeEventListener('keydown', onEscape)
  }
})

onUnmounted(() => {
  window.removeEventListener('keydown', onEscape)
  if (contactCopiedTimer) {
    clearTimeout(contactCopiedTimer)
  }
})

async function openUrl(url: string) {
  try {
    await invoke('open_url', { url })
  } catch (error) {
    console.error('Failed to open URL:', error)
  }
}

async function copyContactEmail() {
  try {
    await navigator.clipboard.writeText(CONTACT_EMAIL)
    contactCopied.value = true
    if (contactCopiedTimer) {
      clearTimeout(contactCopiedTimer)
    }
    contactCopiedTimer = setTimeout(() => {
      contactCopied.value = false
      contactCopiedTimer = null
    }, 1600)
  } catch (error) {
    console.error('Failed to copy contact email:', error)
  }
}
</script>

<template>
  <div class="flex-1 flex flex-col min-h-0 overflow-hidden items-center px-7 pt-4 pb-8 w-full">
    <div class="shrink-0 flex flex-col items-center w-full max-w-85">
      <div
        class="settings-app-icon w-16 h-16 rounded-2xl flex items-center justify-center"
        :class="updateUiExpanded ? 'mb-3' : 'mb-4'"
      >
        <svg class="w-8 h-8 text-accent" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
          <path
            d="M659.456 412.928l-6.058667-6.058667a233.6 233.6 0 0 0-101.973333-57.557333c-124.032-33.194667-243.157333 37.12-276.992 163.413333-1.834667 6.826667-2.816 14.506667-4.437333 33.749334-6.570667 79.786667-25.344 139.306667-76.8 199.68 96.426667 37.888 210.688 64.597333 297.557333 64.597333a234.88 234.88 0 0 0 227.114667-293.546667 234.538667 234.538667 0 0 0-58.410667-104.277333zM567.04 265.216l210.730667-163.84a42.666667 42.666667 0 0 1 56.32 3.456l127.786666 127.744a42.666667 42.666667 0 0 1 3.498667 56.362667l-163.84 210.688a320.170667 320.170667 0 0 1-310.741333 396.458666C341.333333 896.085333 149.333333 832 42.666667 768c169.813333-128 130.005333-205.226667 149.333333-277.333333 45.141333-168.533333 206.592-266.965333 374.997333-225.450667h0.042667z m145.621333 80.213333c2.773333 2.645333 5.546667 5.418667 8.234667 8.234667l48.426667 48.384 105.6-135.765333-74.496-74.496-135.765334 105.6 48 48z"
            fill="currentColor"
          />
        </svg>
      </div>

      <h1 class="font-semibold settings-text-heading tracking-wide mb-1">MarkerOn</h1>
      <p class="settings-text-body text-center" :class="updateUiExpanded ? 'mb-3' : 'mb-4'">
        {{ t('about.tagline') }}
      </p>

      <div class="flex flex-col items-center gap-2 w-full" :class="updateUiExpanded ? 'mb-3' : 'mb-6'">
        <p v-if="portableMode === true" class="settings-text-subtle text-center text-xs leading-relaxed m-0 px-2">
          {{ t('about.portableUpdateHint') }}
        </p>

        <span v-else-if="showUpdatedNotice" class="settings-status-success text-center">
          {{ t('about.updatedTo', { version: updatedTo ?? '' }) }}
        </span>

        <template v-if="portableMode === false">
          <button
            v-if="status === 'idle' || status === 'error'"
            class="settings-btn-accent-outline px-4 py-1.5 rounded-lg cursor-pointer"
            @click="checkForUpdateFromUi()"
          >
            {{ status === 'error' ? t('about.updateError') : t('about.checkUpdate') }}
          </button>

          <span v-else-if="status === 'checking'" class="settings-text-subtle flex items-center gap-1.5">
            <svg class="w-3.5 h-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
              <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" />
              <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            {{ t('about.checking') }}
          </span>

          <div v-else-if="status === 'available'" class="flex flex-col items-center gap-1.5">
            <span class="settings-text-accent">{{ t('about.updateAvailable', { version: newVersion }) }}</span>
            <button
              class="settings-btn-accent-primary px-4 py-1.5 rounded-lg cursor-pointer"
              @click="downloadAndInstall()"
            >
              {{ t('about.installAndRestart') }}
            </button>
          </div>

          <div v-else-if="status === 'downloading'" class="flex flex-col items-center gap-1.5 w-full max-w-50">
            <span class="settings-text-subtle">{{ t('about.downloading', { progress: String(progress) }) }}</span>
            <div class="settings-progress-track w-full h-1.5 rounded-full overflow-hidden">
              <div
                class="settings-progress-fill h-full rounded-full transition-all duration-300"
                :style="{ width: progress + '%' }"
              />
            </div>
          </div>

          <div v-else-if="status === 'installing'" class="flex flex-col items-center gap-1.5 w-full max-w-60">
            <span class="settings-text-accent flex items-center gap-1.5 text-center">
              <svg class="w-3.5 h-3.5 animate-spin shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" />
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              {{ t('about.installing') }}
            </span>
            <span class="settings-text-faint text-center text-xs leading-relaxed">
              {{ t('about.installingHint') }}
            </span>
          </div>

          <span v-else-if="status === 'up-to-date'" class="settings-status-success">
            {{ t('about.upToDate') }}
          </span>
        </template>
      </div>
    </div>

    <div class="w-full max-w-85 min-h-0 flex flex-col">
      <div class="settings-card w-full min-h-0 flex flex-col overflow-hidden">
        <div class="about-card-scroll min-h-0 overflow-y-auto">
          <button
            type="button"
            aria-haspopup="dialog"
            class="w-full flex items-center justify-between px-4 py-3 ui-divider-b settings-row-hover-strong transition-colors cursor-pointer bg-transparent border-x-0 border-t-0"
            @click="openLicense"
          >
            <span class="settings-text-row-key">{{ t('about.license') }}</span>
            <span class="settings-text-accent-link">{{ license }}</span>
          </button>
          <button
            class="w-full flex items-center justify-between px-4 py-3 ui-divider-b settings-row-hover-strong transition-colors cursor-pointer bg-transparent border-x-0 border-t-0"
            @click="openUrl(GITHUB_REPO_URL)"
          >
            <span class="settings-text-row-key">GitHub</span>
            <span class="settings-text-accent-link">ifer47/markeron</span>
          </button>
          <button
            type="button"
            class="w-full flex items-center justify-between px-4 py-3 ui-divider-b settings-row-hover-strong transition-colors cursor-pointer bg-transparent border-x-0 border-t-0"
            :aria-label="t('about.sponsorPay')"
            :title="t('about.sponsorPay')"
            @click="payModalOpen = true"
          >
            <span class="settings-text-row-key">{{ t('about.sponsor') }}</span>
            <svg
              class="w-3.5 h-3.5 settings-text-accent-link"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <path d="M14 14h3v3h-3z" />
              <path d="M20 14v3" />
              <path d="M14 20h6" />
            </svg>
          </button>
          <div class="flex items-center justify-between px-4 py-3 settings-row-hover transition-colors">
            <span class="settings-text-row-key">{{ t('about.feedback') }}</span>
            <div class="flex items-center gap-2">
              <button type="button" class="settings-inline-link cursor-pointer" @click="openUrl(FEEDBACK_FORM_URL)">
                {{ t('about.feedbackForm') }}
              </button>
              <span class="settings-text-dim" aria-hidden="true">&middot;</span>
              <button type="button" class="settings-inline-link cursor-pointer" @click="openUrl(GITHUB_ISSUES_URL)">
                {{ t('about.feedbackGithub') }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <p class="shrink-0 mt-auto pt-6 pb-1 settings-text-footer tracking-wide">&copy; 2026 ifer47 &middot; Open Source</p>

    <Teleport to="body">
      <dialog
        ref="licenseDialog"
        class="settings-modal-panel m-auto w-[min(680px,92vw)] rounded-2xl p-0 overflow-hidden"
        :aria-label="t('about.license')"
        @click.self="licenseDialog?.close()"
        @close="pickerOpen = false"
        @keydown.esc="onPickerEscape"
      >
        <div class="relative flex flex-col h-[min(640px,85vh)] font-text" @click="pickerOpen = false">
          <header class="flex items-center px-7 h-12 shrink-0">
            <div class="relative" @click.stop>
              <button
                ref="licensePicker"
                type="button"
                class="license-picker block cursor-pointer"
                :aria-expanded="pickerOpen"
                @click="pickerOpen = !pickerOpen"
              >
                {{ selectedLicense === license ? license : t('about.legacyLicense') }}
              </button>
              <div v-if="pickerOpen" class="absolute -left-2 top-full mt-1.5 w-40 p-1 rounded-lg ui-popover z-10">
                <button
                  v-for="option in licenseOptions"
                  :key="option.id"
                  type="button"
                  class="block w-full rounded-md text-left px-2.5 py-2 settings-text-value cursor-pointer"
                  :class="selectedLicense === option.id ? 'settings-locale-item--active' : 'settings-locale-item'"
                  :aria-pressed="selectedLicense === option.id"
                  @click="selectLicense(option.id)"
                >
                  {{ option.label }}
                </button>
              </div>
            </div>
            <SettingsModalClose
              :aria-label="t('settings.windowControls.close')"
              @focus="pickerOpen = false"
              @click="licenseDialog?.close()"
            />
          </header>
          <div
            ref="licenseBody"
            class="about-card-scroll license-scroll min-h-0 flex-1 overflow-y-auto px-7 pb-6 select-text"
            tabindex="0"
            @focus="pickerOpen = false"
            autofocus
          >
            <article class="license-document" lang="en">
              <div class="ui-divider-b pb-3.5">
                <h2>{{ documentParts.title }}</h2>
                <p v-if="documentParts.version" class="mt-1">{{ documentParts.version }}</p>
              </div>
              <template v-for="(block, index) in documentParts.paragraphs" :key="index">
                <h3 v-if="block.heading">{{ block.text }}</h3>
                <p v-else class="mt-2.5">{{ block.text }}</p>
              </template>
            </article>
          </div>
        </div>
      </dialog>
      <div
        v-if="payModalOpen"
        class="settings-modal-backdrop fixed inset-0 z-100000 flex items-center justify-center p-6"
        role="dialog"
        aria-modal="true"
        :aria-label="t('about.sponsorPayTitle')"
        @click.self="payModalOpen = false"
      >
        <div class="settings-modal-panel relative max-w-[min(520px,92vw)] w-full rounded-2xl overflow-hidden">
          <SettingsModalClose :aria-label="t('about.sponsorPayClose')" @click="payModalOpen = false" />
          <img :src="sponsorPayUrl" :alt="t('about.sponsorPayTitle')" class="block w-full h-auto" draggable="false" />
          <div class="px-4 py-3 flex justify-center ui-divider-h">
            <p class="m-0 settings-text-faint flex items-center gap-1.5 flex-wrap justify-center text-center">
              <span>{{ t('about.sponsorContactHint') }}</span>
              <button
                type="button"
                class="settings-contact-link"
                :title="contactTitle"
                :aria-label="contactTitle"
                @click="copyContactEmail"
              >
                {{ CONTACT_EMAIL }}
              </button>
            </p>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
