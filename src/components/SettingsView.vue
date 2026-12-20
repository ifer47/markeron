<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { AppConfig, ShortcutIssue, ShortcutSaveResult } from '../types/app'
import {
  evaluateShortcut,
  isBlockingConflict,
  type ShortcutAction,
  type ShortcutConflict,
} from '../utils/shortcutConflicts'
import { resolveDragMode, type DragMode } from '../utils/dragMode'
import { applyTheme, watchSystemTheme, type ThemePreference } from '../composables/useAppTheme'
import { resolveDefaultEntryMode, type DefaultEntryMode } from '../utils/entryMode'
import {
  resolveWhiteboardBackground,
  resolveWhiteboardPattern,
  type WhiteboardBackground,
  type WhiteboardPattern,
} from '../utils/whiteboardBackground'
import { resolveEraserMode, type EraserMode } from '../utils/eraserMode'
import { resolveLaserMode, type LaserMode } from '../utils/laserMode'
import { resolveCursorScale, type CursorScalePercent } from '../utils/cursorScale'
import { DEFAULT_PEN_CURSOR_ROTATION, resolvePenCursorRotation } from '../utils/penCursor'
import { resolveAutoRevertToPen } from '../utils/autoRevertToPen'
import { resolveInkTaper } from '../utils/inkTaper'
import { isEnabled } from '@tauri-apps/plugin-autostart'
import { reconcileAutoStartState, resolveAutoStart } from '../utils/autoStart'
import { isInstalledMode, supportsAutostart } from '../utils/portable'
import { isMacOS } from '../utils/platform'
import { useI18n, syncLocaleFromConfig } from '../i18n'
import GeneralTab from './settings/GeneralTab.vue'
import DiagnosticsTab from './settings/DiagnosticsTab.vue'
import AboutTab from './settings/AboutTab.vue'
import SettingsSidebarFooter from './settings/SettingsSidebarFooter.vue'
import HelpRow from './settings/HelpRow.vue'

const { t } = useI18n()

const isMac = isMacOS()
const isMaximized = ref(false)
let disposed = false
let unlistenResized: (() => void) | null = null

async function syncMaximizedState() {
  try {
    const maximized = await getCurrentWindow().isMaximized()
    if (!disposed) isMaximized.value = maximized
  } catch {
    // Non-Tauri environment (e.g. unit tests / Vite dev preview)
  }
}

function minimizeWindow() {
  void getCurrentWindow()
    .minimize()
    .catch(() => {})
}

async function toggleMaximizeWindow() {
  try {
    const win = getCurrentWindow()
    await win.toggleMaximize()
    const maximized = await win.isMaximized()
    if (!disposed) isMaximized.value = maximized
  } catch {
    // Ignore outside Tauri runtime
  }
}

function closeWindow() {
  void getCurrentWindow()
    .close()
    .catch(() => {})
}

const modLabel = computed(() => (isMacOS() ? 'Command' : 'Ctrl'))
const helpMod = computed(() => (isMacOS() ? '⌘' : 'Ctrl'))
const helpOpt = computed(() => (isMacOS() ? '⌥' : 'Alt'))
const helpShift = computed(() => (isMacOS() ? '⇧' : 'Shift'))

const defaultShortcutStrings = computed(() =>
  isMacOS()
    ? {
        toggleDrawing: 'Command+Shift+D',
        clearDrawing: 'Command+Shift+C',
        togglePenetration: 'Command+Shift+X',
        screenshot: 'Alt+S',
        pinFromClipboard: 'Alt+D',
        zoom: 'Alt+Shift+Z',
      }
    : {
        toggleDrawing: 'Ctrl+Shift+D',
        clearDrawing: 'Ctrl+Shift+C',
        togglePenetration: 'Ctrl+Shift+X',
        screenshot: 'Alt+S',
        pinFromClipboard: 'Alt+D',
        zoom: 'Alt+Shift+Z',
      },
)

const helpGlobalKeys = computed(() =>
  isMacOS()
    ? { toggle: '⌘+⇧+D', clear: '⌘+⇧+C', through: '⌘+⇧+X', screenshot: '⌥+S', pin: '⌥+D', zoom: '⌥+⇧+Z' }
    : {
        toggle: 'Ctrl+Shift+D',
        clear: 'Ctrl+Shift+C',
        through: 'Ctrl+Shift+X',
        screenshot: 'Alt+S',
        pin: 'Alt+D',
        zoom: 'Alt+Shift+Z',
      },
)

const helpTools = [
  { key: 'V', name: 'tools.select', desc: 'toolDesc.select' },
  { key: '1', name: 'tools.pen', desc: 'toolDesc.pen' },
  { key: '2', name: 'tools.highlighter', desc: 'toolDesc.highlighter' },
  { key: '3', name: 'tools.arrow', desc: 'toolDesc.arrow' },
  { key: '4', name: 'tools.rect', desc: 'toolDesc.rect' },
  { key: '5', name: 'tools.ellipse', desc: 'toolDesc.ellipse' },
  { key: '6', name: 'tools.line', desc: 'toolDesc.line' },
  { key: '7', name: 'tools.eraser', desc: 'toolDesc.eraser' },
  { key: '8', name: 'tools.laser', desc: 'toolDesc.laser' },
  { key: 'T', name: 'tools.text', desc: 'toolDesc.text' },
  { key: 'N', name: 'tools.stamp', desc: 'toolDesc.stamp' },
] as const

interface HelpRowData {
  label: string
  keys?: string
  desc?: string
  tip?: string
}

interface HelpSectionData {
  title: string
  rows: HelpRowData[]
}

// Every help row is "what it does" + "which keys"; the long explanation lives in `tip`
// and only shows up on hover, so the panel stays scannable.
const helpSections = computed<HelpSectionData[]>(() => {
  const mod = helpMod.value
  const opt = helpOpt.value
  const shift = helpShift.value
  const global = helpGlobalKeys.value

  return [
    {
      title: t('help.globalShortcuts'),
      rows: [
        { label: t('help.toggleAnnotation'), keys: global.toggle, tip: t('help.tips.toggleAnnotation') },
        { label: t('help.clearAll'), keys: global.clear, tip: t('help.tips.clearAll') },
        { label: t('help.togglePenetration'), keys: global.through, tip: t('help.tips.togglePenetration') },
        { label: t('help.screenshot'), keys: global.screenshot, tip: t('help.tips.screenshot') },
        { label: t('help.pin'), keys: global.pin, tip: t('help.tips.pin') },
        { label: t('help.zoom'), keys: global.zoom, tip: t('help.tips.zoom') },
      ],
    },
    {
      title: t('help.pinWindow'),
      rows: [
        { label: t('help.pinZoom'), keys: t('help.scrollWheel'), tip: t('help.tips.pinZoom') },
        {
          label: t('help.pinOpacity'),
          keys: `${mod}+${t('help.scrollWheel')}`,
          tip: t('help.tips.pinOpacity'),
        },
        { label: t('help.pinLock'), keys: 'L', tip: t('help.tips.pinLock') },
        { label: t('help.pinGlow'), keys: 'G', tip: t('help.tips.pinGlow') },
        { label: t('help.pinReset'), keys: `${mod}+0`, tip: t('help.tips.pinReset') },
      ],
    },
    {
      title: t('help.inSessionShortcuts'),
      rows: [
        {
          label: t('help.togglePenetrationLocal'),
          keys: 'X / `',
          tip: t('help.tips.togglePenetrationLocal'),
        },
        { label: t('help.settingsPanel'), keys: 'Space', tip: t('help.tips.settingsPanel') },
        { label: t('help.copy'), keys: `${mod}+C`, tip: t('help.tips.copy') },
        { label: t('help.paste'), keys: `${mod}+V`, tip: t('help.tips.paste') },
        { label: t('help.selectAll'), keys: `${mod}+A`, tip: t('help.tips.selectAll') },
        { label: t('help.undo'), keys: `${mod}+Z` },
        { label: t('help.redo'), keys: `${mod}+${shift}+Z` },
        { label: t('help.strokeWidth'), keys: `${mod}+${t('help.scrollWheel')}`, tip: t('help.tips.strokeWidth') },
        { label: t('help.deleteSelection'), keys: 'Delete / Backspace', tip: t('help.tips.deleteSelection') },
        { label: t('help.nudge'), keys: '↑↓←→', tip: t('help.tips.nudge') },
        { label: t('help.nudgeLarge'), keys: `${shift}+↑↓←→`, tip: t('help.tips.nudgeLarge') },
        { label: t('help.exitDrawing'), keys: 'Esc', tip: t('help.tips.exitDrawing') },
      ],
    },
    {
      title: t('help.toolSwitch'),
      rows: helpTools.map((item) => ({ label: t(item.name), keys: item.key, tip: t(item.desc) })),
    },
    {
      title: t('help.colorSection'),
      rows: [
        { label: t('help.prevColor'), keys: 'Q', tip: t('help.tips.prevColor') },
        { label: t('help.nextColor'), keys: 'E', tip: t('help.tips.nextColor') },
        { label: t('help.toggleDash'), keys: 'D', tip: t('help.tips.toggleDash') },
        { label: t('help.reverseDash'), keys: `${shift}+D`, tip: t('help.tips.reverseDash') },
        { label: t('help.toggleFill'), keys: 'F', tip: t('help.tips.toggleFill') },
        { label: t('help.reverseFill'), keys: `${shift}+F`, tip: t('help.tips.reverseFill') },
        { label: t('help.toggleBorder'), keys: 'B', tip: t('help.tips.toggleBorder') },
        { label: t('help.rightClickErase'), keys: t('help.mouseRightClick'), tip: t('help.tips.rightClickErase') },
      ],
    },
    {
      title: t('help.zoomMode'),
      rows: [
        {
          label: t('help.zoomInOut'),
          keys: `${t('help.scrollWheel')} / ↑↓`,
          tip: t('help.tips.zoomInOut'),
        },
        { label: t('help.zoomPan'), desc: t('help.zoomPanHint') },
        { label: t('help.zoomDraw'), desc: t('help.zoomDrawHint'), tip: t('help.tips.zoomDraw') },
        {
          label: t('help.zoomResume'),
          keys: `Esc / ${t('help.scrollWheel')}`,
          tip: t('help.tips.zoomResume'),
        },
        { label: t('help.zoomExit'), keys: 'Esc', tip: t('help.tips.zoomExit') },
      ],
    },
    {
      title: t('help.whiteboardMode'),
      rows: [
        { label: t('help.toggleWhiteboard'), keys: 'W', tip: t('help.tips.toggleWhiteboard') },
        { label: t('help.exitWhiteboard'), keys: 'Esc', tip: t('help.tips.exitWhiteboard') },
      ],
    },
    {
      title: t('help.modifierDraw'),
      rows: [
        { label: t('help.straightLine'), keys: `${opt}+${t('help.dragAction')}` },
        { label: t('help.rectDraw'), keys: `${mod}+${t('help.dragAction')}` },
        { label: t('help.square'), keys: `${mod}+${opt}+${t('help.dragAction')}`, tip: t('help.tips.square') },
        { label: t('help.ellipseDraw'), keys: `${shift}+${t('help.dragAction')}` },
        { label: t('help.circle'), keys: `${shift}+${opt}+${t('help.dragAction')}`, tip: t('help.tips.circle') },
        { label: t('help.arrowDraw'), keys: `${mod}+${shift}+${t('help.dragAction')}` },
        { label: t('help.penToLine'), desc: t('help.holdStill'), tip: t('help.tips.penToLine') },
      ],
    },
    {
      title: t('help.dragAndText'),
      rows: [
        { label: t('help.dragElement'), desc: t('help.dragHint'), tip: t('help.tips.dragElement') },
        { label: t('help.selectBatch'), desc: t('help.selectHint'), tip: t('help.tips.selectBatch') },
        { label: t('help.editText'), desc: t('help.editTextHint'), tip: t('help.tips.editText') },
        { label: t('help.confirmText'), desc: t('help.confirmTextHint'), tip: t('help.tips.confirmText') },
      ],
    },
  ]
})

const hashTab = window.location.hash.split('/')[1]
const activeTab = ref(
  hashTab && ['general', 'shortcuts', 'help', 'diagnostics', 'about'].includes(hashTab) ? hashTab : 'general',
)

const tabIds = ['general', 'shortcuts', 'help', 'diagnostics', 'about'] as const
const tabs = computed(() => tabIds.map((id) => ({ id, label: t(`settings.tabs.${id}`) })))

const shortcuts = reactive<AppConfig['shortcuts']>({
  toggleDrawing: '',
  clearDrawing: '',
  togglePenetration: '',
  screenshot: '',
  pinFromClipboard: '',
  zoom: '',
})

const labels = computed<Record<keyof AppConfig['shortcuts'], string>>(() => ({
  toggleDrawing: t('settings.shortcutLabels.toggleDrawing'),
  clearDrawing: t('settings.shortcutLabels.clearDrawing'),
  togglePenetration: t('settings.shortcutLabels.togglePenetration'),
  screenshot: t('settings.shortcutLabels.screenshot'),
  pinFromClipboard: t('settings.shortcutLabels.pinFromClipboard'),
  zoom: t('settings.shortcutLabels.zoom'),
}))

const capturing = ref<ShortcutAction | null>(null)
const capturedKeys = ref('')
const saving = ref(false)
const message = ref<{ type: 'success' | 'error'; text: string } | null>(null)

/** A captured combo that must not be applied as-is (conflict or invalid format). */
interface PendingShortcut {
  action: ShortcutAction
  keys: string
  conflicts: ShortcutConflict[]
}

/** An issue attached to a row: recorder conflicts plus OS registration failures. */
type RowIssue = ShortcutConflict | { kind: 'unavailable'; keys: string }

const pendingShortcut = ref<PendingShortcut | null>(null)
const rowIssues = ref<Partial<Record<ShortcutAction, RowIssue[]>>>({})

const keyMap: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ' ': 'Space',
  AudioVolumeUp: 'VolumeUp',
  AudioVolumeDown: 'VolumeDown',
  AudioVolumeMute: 'VolumeMute',
}

function startCapture(action: ShortcutAction) {
  capturing.value = action
  capturedKeys.value = ''
  pendingShortcut.value = null
  message.value = null
  delete rowIssues.value[action]
}

function cancelCapture() {
  capturing.value = null
  capturedKeys.value = ''
  pendingShortcut.value = null
}

function issueText(issue: RowIssue): string {
  switch (issue.kind) {
    case 'duplicate':
      return t('settings.shortcutConflictDuplicate', {
        action: issue.action ? labels.value[issue.action] : '',
      })
    case 'session':
      return t('settings.shortcutConflictSession', {
        action: issue.nameKey ? t(issue.nameKey) : '',
      })
    case 'system':
      return t('settings.shortcutConflictSystem')
    case 'invalid':
      return t('settings.shortcutConflictInvalid')
    case 'unavailable':
      return t('settings.shortcutUnavailable')
  }
}

function issueClass(issue: RowIssue): string {
  return issue.kind === 'duplicate' || issue.kind === 'invalid' ? 'settings-text-error' : 'settings-text-warn'
}

/** Localized names of the affected actions, for the summary message. */
function issueActionLabels(issues: ShortcutIssue[]): string {
  return [...new Set(issues.map((issue) => labels.value[issue.action]))].join(', ')
}

/** Map a `save_shortcuts` response onto the rows it belongs to. */
function applySaveIssues(issues: ShortcutIssue[]) {
  rowIssues.value = {}
  for (const issue of issues) {
    const list = rowIssues.value[issue.action] ?? []
    if (issue.kind === 'unavailable') {
      list.push({ kind: 'unavailable', keys: issue.keys })
    } else if (issue.kind === 'invalid') {
      list.push({ kind: 'invalid', keys: issue.keys })
    } else {
      list.push({ kind: 'duplicate', action: issue.conflictsWith, keys: issue.keys })
    }
    rowIssues.value[issue.action] = list
  }
}

function applyShortcut(action: ShortcutAction, keys: string) {
  shortcuts[action] = keys
  pendingShortcut.value = null
  delete rowIssues.value[action]
  void saveShortcuts()
}

/** "Use anyway": the combo is only a session/system warning, not a hard block. */
function confirmPendingShortcut() {
  const pending = pendingShortcut.value
  if (!pending || isBlockingConflict(pending.conflicts)) return
  applyShortcut(pending.action, pending.keys)
}

interface ShortcutRow {
  action: ShortcutAction
  label: string
  keys: string
  /** Captured but not applied yet; null when the row shows its saved binding. */
  pendingKeys: string | null
  issues: RowIssue[]
  /** True when the pending combo cannot be overridden (duplicate / invalid). */
  blocking: boolean
}

const shortcutRows = computed<ShortcutRow[]>(() =>
  (Object.keys(labels.value) as ShortcutAction[]).map((action) => {
    const pending = pendingShortcut.value?.action === action ? pendingShortcut.value : null
    return {
      action,
      label: labels.value[action],
      keys: shortcuts[action],
      pendingKeys: pending?.keys ?? null,
      issues: pending ? pending.conflicts : (rowIssues.value[action] ?? []),
      blocking: pending ? isBlockingConflict(pending.conflicts) : false,
    }
  }),
)

function onKeyDown(e: KeyboardEvent) {
  if (!capturing.value) return
  e.preventDefault()
  e.stopPropagation()

  const hasMod = e.ctrlKey || e.altKey || e.shiftKey || e.metaKey

  if (e.key === 'Escape' && !hasMod) {
    cancelCapture()
    return
  }

  // Backspace / Delete with no modifiers clears (unbinds) the shortcut.
  if ((e.key === 'Backspace' || e.key === 'Delete') && !hasMod) {
    const action = capturing.value
    capturing.value = null
    capturedKeys.value = ''
    applyShortcut(action, '')
    return
  }

  const parts: string[] = []
  if (e.ctrlKey) parts.push('Ctrl')
  if (e.altKey) parts.push('Alt')
  if (e.shiftKey) parts.push('Shift')
  if (e.metaKey) parts.push(isMacOS() ? 'Command' : 'Super')

  const k = e.key
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(k)) {
    capturedKeys.value = parts.join('+') + '+...'
    return
  }

  const isF = /^F(\d{1,2})$/.test(k)
  if (!hasMod && !isF) return

  let name = k.length === 1 ? k.toUpperCase() : k
  if (keyMap[name]) name = keyMap[name]
  parts.push(name)

  const result = parts.join('+')
  const action = capturing.value
  capturing.value = null
  capturedKeys.value = ''

  // Never apply a conflicting combo silently: the OS-global binding would win
  // over the drawing session's own key handler and break that feature.
  const conflicts = evaluateShortcut(result, action, shortcuts)
  if (conflicts.length) {
    pendingShortcut.value = { action, keys: result, conflicts }
    return
  }

  applyShortcut(action, result)
}

async function saveShortcuts() {
  saving.value = true
  message.value = null
  try {
    const res = await invoke<ShortcutSaveResult>('save_shortcuts', { shortcuts: { ...shortcuts } })
    applySaveIssues(res.issues)
    if (res.ok) {
      if (res.issues.length) {
        message.value = {
          type: 'success',
          text: t('settings.shortcutsSavedPartial', { keys: issueActionLabels(res.issues) }),
        }
      } else {
        message.value = { type: 'success', text: t('settings.shortcutsSaved') }
      }
    } else {
      // Hard block: nothing was persisted, so revert only the offending rows.
      const cfg = await invoke<AppConfig>('get_config')
      for (const issue of res.issues) {
        shortcuts[issue.action] = cfg.shortcuts[issue.action]
      }
      message.value = {
        type: 'error',
        text: t('settings.shortcutsBlocked', { action: issueActionLabels(res.issues) }),
      }
    }
  } catch {
    message.value = { type: 'error', text: t('settings.saveFailed') }
  } finally {
    saving.value = false
    setTimeout(() => {
      message.value = null
    }, 4000)
  }
}

async function resetDefaults() {
  const d = defaultShortcutStrings.value
  capturing.value = null
  capturedKeys.value = ''
  pendingShortcut.value = null
  message.value = null
  const res = await invoke<ShortcutSaveResult>('save_shortcuts', {
    shortcuts: {
      toggleDrawing: d.toggleDrawing,
      clearDrawing: d.clearDrawing,
      togglePenetration: d.togglePenetration,
      screenshot: d.screenshot,
      pinFromClipboard: d.pinFromClipboard,
      zoom: d.zoom,
    },
  })
  applySaveIssues(res.issues)
  if (res.ok) {
    shortcuts.toggleDrawing = d.toggleDrawing
    shortcuts.clearDrawing = d.clearDrawing
    shortcuts.togglePenetration = d.togglePenetration
    shortcuts.screenshot = d.screenshot
    shortcuts.pinFromClipboard = d.pinFromClipboard
    shortcuts.zoom = d.zoom
    if (res.issues.length) {
      message.value = {
        type: 'success',
        text: t('settings.shortcutsSavedPartial', { keys: issueActionLabels(res.issues) }),
      }
    } else {
      message.value = { type: 'success', text: t('settings.restoredDefaults') }
    }
  } else {
    message.value = {
      type: 'error',
      text: t('settings.shortcutsBlocked', { action: issueActionLabels(res.issues) }),
    }
  }
  setTimeout(() => {
    message.value = null
  }, 4000)
}

const autoStartEnabled = ref(true)
const theme = ref<ThemePreference>('dark')
const dragMode = ref<DragMode>('off')
const defaultEntryMode = ref<DefaultEntryMode>('screen')
const whiteboardBackground = ref<WhiteboardBackground>('white')
const whiteboardPattern = ref<WhiteboardPattern>('none')
const eraserMode = ref<EraserMode>('stroke')
const laserMode = ref<LaserMode>('trail')
const cursorScale = ref<CursorScalePercent>(100)
const penCursorRotation = ref(DEFAULT_PEN_CURSOR_ROTATION)
const autoRevertToPen = ref(false)
const reverseArrowDirection = ref(false)
const guideLines = ref(false)
const inkTaper = ref(true)
const preserveDrawings = ref(false)
const whiteboardPreserveDrawings = ref(true)
const angleSnapStep = ref(15)

function resolveAngleSnapStep(value?: number): number {
  return typeof value === 'number' && value >= 1 && value <= 90 ? value : 15
}

function resolveThemePref(general?: AppConfig['general']): ThemePreference {
  const value = general?.theme
  return value === 'light' || value === 'system' || value === 'dark' ? value : 'dark'
}

async function openOnlineHelp() {
  try {
    await invoke('open_url', { url: 'https://markeron.cn/help.html' })
  } catch (error) {
    console.error('Failed to open online help:', error)
  }
}

let unlistenSwitchTab: (() => void) | null = null
let unlistenConfigChanged: (() => void) | null = null
let stopThemeWatch: (() => void) | null = null

onMounted(async () => {
  const cfg = await invoke<AppConfig>('get_config')
  Object.assign(shortcuts, cfg.shortcuts)
  theme.value = resolveThemePref(cfg.general)
  await applyTheme(theme.value)
  stopThemeWatch = watchSystemTheme(() => theme.value)
  dragMode.value = resolveDragMode(cfg.general)
  defaultEntryMode.value = resolveDefaultEntryMode(cfg.general)
  whiteboardBackground.value = resolveWhiteboardBackground(cfg.general)
  whiteboardPattern.value = resolveWhiteboardPattern(cfg.general)
  eraserMode.value = resolveEraserMode(cfg.general)
  laserMode.value = resolveLaserMode(cfg.general)
  cursorScale.value = resolveCursorScale(cfg.general)
  penCursorRotation.value = resolvePenCursorRotation(cfg.general)
  autoRevertToPen.value = resolveAutoRevertToPen(cfg.general)
  reverseArrowDirection.value = cfg.general?.reverseArrowDirection ?? false
  guideLines.value = cfg.general?.guideLines ?? false
  inkTaper.value = resolveInkTaper(cfg.general)
  preserveDrawings.value = cfg.general?.preserveDrawings ?? false
  whiteboardPreserveDrawings.value = cfg.general?.whiteboardPreserveDrawings ?? true
  angleSnapStep.value = resolveAngleSnapStep(cfg.general?.angleSnapStep)
  autoStartEnabled.value = resolveAutoStart(cfg.general)
  await reconcileAutoStartWithOs(cfg)
  syncLocaleFromConfig(cfg.general?.locale)
  window.addEventListener('keydown', onKeyDown, true)

  unlistenSwitchTab = await listen<string>('switch-tab', (e) => {
    activeTab.value = e.payload
  })

  if (!isMac && !disposed) {
    void syncMaximizedState()
    try {
      const unlisten = await getCurrentWindow().onResized(() => {
        void syncMaximizedState()
      })
      if (disposed) {
        unlisten()
      } else {
        unlistenResized = unlisten
      }
    } catch {
      // Non-Tauri environment
    }
  }

  unlistenConfigChanged = await listen<AppConfig>('config-changed', (event) => {
    const general = event.payload.general
    autoStartEnabled.value = resolveAutoStart(general)
    theme.value = resolveThemePref(general)
    void applyTheme(theme.value)
    dragMode.value = resolveDragMode(general)
    defaultEntryMode.value = resolveDefaultEntryMode(general)
    whiteboardBackground.value = resolveWhiteboardBackground(general)
    whiteboardPattern.value = resolveWhiteboardPattern(general)
    eraserMode.value = resolveEraserMode(general)
    laserMode.value = resolveLaserMode(general)
    cursorScale.value = resolveCursorScale(general)
    penCursorRotation.value = resolvePenCursorRotation(general)
    autoRevertToPen.value = resolveAutoRevertToPen(general)
    reverseArrowDirection.value = general?.reverseArrowDirection ?? false
    guideLines.value = general?.guideLines ?? false
    inkTaper.value = resolveInkTaper(general)
    preserveDrawings.value = general?.preserveDrawings ?? false
    whiteboardPreserveDrawings.value = general?.whiteboardPreserveDrawings ?? true
    angleSnapStep.value = resolveAngleSnapStep(general?.angleSnapStep)
    syncLocaleFromConfig(general?.locale)
  })
})

/** Align the toggle with OS registration; persist when config.json is stale. */
async function reconcileAutoStartWithOs(cfg: AppConfig) {
  if (!(await isInstalledMode()) || !(await supportsAutostart())) return
  try {
    const osEnabled = await isEnabled()
    const { enabled, configOutOfSync } = reconcileAutoStartState({
      configEnabled: autoStartEnabled.value,
      osEnabled,
    })
    autoStartEnabled.value = enabled
    if (!configOutOfSync || !cfg.general) return
    cfg.general.autoStart = enabled
    await invoke('save_general', { general: cfg.general })
  } catch (error) {
    console.error('Failed to reconcile autostart with OS:', error)
  }
}

onUnmounted(() => {
  disposed = true
  window.removeEventListener('keydown', onKeyDown, true)
  unlistenSwitchTab?.()
  unlistenConfigChanged?.()
  unlistenResized?.()
  stopThemeWatch?.()
})
</script>

<template>
  <div class="flex h-full w-full font-text select-none overflow-hidden settings-text-label">
    <!-- Sidebar -->
    <div class="relative z-10 w-41 shrink-0 settings-sidebar flex flex-col ui-divider-v">
      <div class="settings-sidebar-brand" :class="{ 'settings-sidebar-brand--macos': isMac }" data-tauri-drag-region>
        <svg
          class="settings-sidebar-brand__mark pointer-events-none"
          viewBox="0 0 1024 1024"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
        >
          <path
            d="M659.456 412.928l-6.058667-6.058667a233.6 233.6 0 0 0-101.973333-57.557333c-124.032-33.194667-243.157333 37.12-276.992 163.413333-1.834667 6.826667-2.816 14.506667-4.437333 33.749334-6.570667 79.786667-25.344 139.306667-76.8 199.68 96.426667 37.888 210.688 64.597333 297.557333 64.597333a234.88 234.88 0 0 0 227.114667-293.546667 234.538667 234.538667 0 0 0-58.410667-104.277333zM567.04 265.216l210.730667-163.84a42.666667 42.666667 0 0 1 56.32 3.456l127.786666 127.744a42.666667 42.666667 0 0 1 3.498667 56.362667l-163.84 210.688a320.170667 320.170667 0 0 1-310.741333 396.458666C341.333333 896.085333 149.333333 832 42.666667 768c169.813333-128 130.005333-205.226667 149.333333-277.333333 45.141333-168.533333 206.592-266.965333 374.997333-225.450667h0.042667z m145.621333 80.213333c2.773333 2.645333 5.546667 5.418667 8.234667 8.234667l48.426667 48.384 105.6-135.765333-74.496-74.496-135.765334 105.6 48 48z"
            fill="currentColor"
          />
        </svg>
        <span class="settings-sidebar-brand__name pointer-events-none">MarkerOn</span>
      </div>

      <nav role="tablist" aria-orientation="vertical" class="flex flex-col gap-0.5 px-2">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          role="tab"
          :aria-selected="activeTab === tab.id"
          :aria-controls="`tabpanel-${tab.id}`"
          class="relative flex items-center gap-2 px-3 py-1.75 rounded-lg border-none cursor-pointer transition-all duration-120 overflow-hidden"
          :class="activeTab === tab.id ? 'settings-nav-item--active' : 'settings-nav-item'"
          @click="activeTab = tab.id"
        >
          <div
            v-if="activeTab === tab.id"
            class="absolute left-0 top-1/2 -translate-y-1/2 w-0.75 h-3.5 bg-accent rounded-r-md"
          ></div>
          <svg
            v-if="tab.id === 'general'"
            class="w-3.5 h-3.5 shrink-0 opacity-70"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="12" cy="12" r="3" />
            <path
              d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
            />
          </svg>
          <svg
            v-else-if="tab.id === 'shortcuts'"
            class="w-3.5 h-3.5 shrink-0 opacity-70"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect x="2" y="4" width="20" height="16" rx="2" ry="2" />
            <path d="M6 8h.001M10 8h.001M14 8h.001M18 8h.001M8 12h.001M12 12h.001M16 12h.001M7 16h10" />
          </svg>
          <svg
            v-else-if="tab.id === 'help'"
            class="w-3.5 h-3.5 shrink-0 opacity-70"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="12" cy="12" r="10" />
            <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
            <line x1="12" y1="17" x2="12.01" y2="17" />
          </svg>
          <svg
            v-else-if="tab.id === 'diagnostics'"
            class="w-3.5 h-3.5 shrink-0 opacity-70"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
            <polyline points="10 9 9 9 8 9" />
          </svg>
          <svg
            v-else-if="tab.id === 'about'"
            class="w-3.5 h-3.5 shrink-0 opacity-70"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="16" x2="12" y2="12" />
            <line x1="12" y1="8" x2="12.01" y2="8" />
          </svg>
          {{ tab.label }}
        </button>
      </nav>

      <SettingsSidebarFooter />
    </div>

    <!-- Content -->
    <div class="flex-1 flex flex-col overflow-hidden" style="background: var(--ui-bg)">
      <div class="settings-titlebar" :class="{ 'settings-titlebar--macos': isMac }">
        <div class="settings-titlebar__drag" data-tauri-drag-region></div>
        <div v-if="!isMac" class="settings-win-controls">
          <button
            type="button"
            class="settings-win-btn"
            :aria-label="t('settings.windowControls.minimize')"
            :title="t('settings.windowControls.minimize')"
            @click="minimizeWindow"
          >
            <svg class="w-2.5 h-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2">
              <line x1="2" y1="6" x2="10" y2="6" />
            </svg>
          </button>
          <button
            type="button"
            class="settings-win-btn"
            :aria-label="isMaximized ? t('settings.windowControls.restore') : t('settings.windowControls.maximize')"
            :title="isMaximized ? t('settings.windowControls.restore') : t('settings.windowControls.maximize')"
            @click="toggleMaximizeWindow"
          >
            <svg
              v-if="isMaximized"
              class="w-2.5 h-2.5"
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              stroke-width="1.2"
            >
              <rect x="2" y="3.5" width="6.5" height="6.5" rx="0.8" />
              <path d="M4 3.5V2.8A.8.8 0 0 1 4.8 2h4.4a.8.8 0 0 1 .8.8v4.4a.8.8 0 0 1-.8.8H8.5" />
            </svg>
            <svg v-else class="w-2.5 h-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2">
              <rect x="2" y="2" width="8" height="8" rx="0.8" />
            </svg>
          </button>
          <button
            type="button"
            class="settings-win-btn settings-win-btn--close"
            :aria-label="t('settings.windowControls.close')"
            :title="t('settings.windowControls.close')"
            @click="closeWindow"
          >
            <svg class="w-2.5 h-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.2">
              <line x1="2.5" y1="2.5" x2="9.5" y2="9.5" />
              <line x1="9.5" y1="2.5" x2="2.5" y2="9.5" />
            </svg>
          </button>
        </div>
      </div>

      <div v-if="activeTab === 'shortcuts'" class="flex-1 flex flex-col px-7 pt-2 pb-6 overflow-y-auto settings-scroll">
        <div class="flex items-center gap-2 mb-4">
          <h2 class="font-semibold settings-text-title">{{ t('settings.shortcutsTitle') }}</h2>
          <div class="group relative flex items-center">
            <svg
              class="w-3.5 h-3.5 settings-text-icon settings-text-icon-hover cursor-help transition-colors duration-200 outline-none"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <circle cx="12" cy="12" r="10"></circle>
              <path d="M12 16v-4"></path>
              <path d="M12 8h.01"></path>
            </svg>
            <div
              class="absolute left-full top-1/2 -translate-y-1/2 ml-2 mt-4 w-62 p-2.5 ui-tooltip rounded-lg opacity-0 scale-95 invisible group-hover:opacity-100 group-hover:scale-100 group-hover:visible transition-all duration-200 z-50 pointer-events-none origin-left"
            >
              <p class="settings-text-tooltip leading-[1.6] m-0 text-left font-sans">
                {{ t('settings.comboRequirement', { mod: modLabel }) }}
              </p>
            </div>
          </div>
        </div>

        <div class="flex flex-col gap-2">
          <div
            v-for="row in shortcutRows"
            :key="row.action"
            class="settings-card"
            :class="{
              'settings-card--active': capturing === row.action || row.pendingKeys !== null,
            }"
          >
            <div class="settings-card-row">
              <span class="settings-text-label">{{ row.label }}</span>

              <div class="flex items-center gap-2">
                <template v-if="capturing === row.action">
                  <span class="settings-text-capture font-medium min-w-22.5 text-right tracking-wide">
                    {{ capturedKeys || t('settings.pressComboHint') }}
                  </span>
                  <button
                    class="px-2.5 py-1 rounded-md ui-btn-outline settings-text-btn cursor-pointer"
                    @click="cancelCapture"
                  >
                    {{ t('settings.cancel') }}
                  </button>
                </template>
                <template v-else-if="row.pendingKeys !== null">
                  <kbd class="ui-kbd--shortcut">{{ row.pendingKeys }}</kbd>
                  <button
                    v-if="!row.blocking"
                    class="px-2.5 py-1 rounded-md ui-btn-outline settings-text-btn-strong cursor-pointer shadow-sm"
                    @click="confirmPendingShortcut"
                  >
                    {{ t('settings.shortcutUseAnyway') }}
                  </button>
                  <button
                    class="px-2.5 py-1 rounded-md ui-btn-outline settings-text-btn cursor-pointer"
                    @click="startCapture(row.action)"
                  >
                    {{ t('settings.shortcutChooseAnother') }}
                  </button>
                  <button
                    v-if="row.blocking"
                    class="px-2.5 py-1 rounded-md ui-btn-outline settings-text-btn cursor-pointer"
                    @click="cancelCapture"
                  >
                    {{ t('settings.cancel') }}
                  </button>
                </template>
                <template v-else>
                  <kbd v-if="row.keys" class="ui-kbd--shortcut">
                    {{ row.keys }}
                  </kbd>
                  <span v-else class="settings-text-muted min-w-22.5 text-right">
                    {{ t('settings.shortcutNotSet') }}
                  </span>
                  <button
                    class="px-2.5 py-1 rounded-md ui-btn-outline settings-text-btn-strong cursor-pointer shadow-sm"
                    @click="startCapture(row.action)"
                  >
                    {{ t('settings.edit') }}
                  </button>
                </template>
              </div>
            </div>

            <div v-if="row.issues.length" class="settings-shortcut-notes">
              <p v-for="(issue, index) in row.issues" :key="index" :class="issueClass(issue)">
                {{ issueText(issue) }}
              </p>
            </div>
          </div>
        </div>

        <!-- Actions -->
        <div class="flex items-center justify-between mt-4">
          <!-- Message -->
          <div class="min-h-8 flex items-center">
            <Transition name="msg">
              <div
                v-if="message"
                class="px-3 py-1.5 rounded-md"
                :class="message.type === 'success' ? 'settings-msg-success' : 'settings-msg-error'"
              >
                {{ message.text }}
              </div>
            </Transition>
          </div>

          <button
            class="px-3.5 py-1.25 rounded-md ui-btn-outline ui-btn-outline--subtle settings-text-btn cursor-pointer shadow-sm ml-auto"
            @click="resetDefaults"
          >
            {{ t('settings.restoreDefaults') }}
          </button>
        </div>
      </div>

      <GeneralTab
        v-else-if="activeTab === 'general'"
        :theme="theme"
        :drag-mode="dragMode"
        :default-entry-mode="defaultEntryMode"
        :whiteboard-background="whiteboardBackground"
        :whiteboard-pattern="whiteboardPattern"
        :eraser-mode="eraserMode"
        :laser-mode="laserMode"
        :cursor-scale="cursorScale"
        :pen-cursor-rotation="penCursorRotation"
        :auto-revert-to-pen="autoRevertToPen"
        :reverse-arrow-direction="reverseArrowDirection"
        :guide-lines="guideLines"
        :ink-taper="inkTaper"
        :preserve-drawings="preserveDrawings"
        :whiteboard-preserve-drawings="whiteboardPreserveDrawings"
        :auto-start-enabled="autoStartEnabled"
        :angle-snap-step="angleSnapStep"
        :shortcuts="shortcuts"
        @update:theme="theme = $event"
        @update:drag-mode="dragMode = $event"
        @update:default-entry-mode="defaultEntryMode = $event"
        @update:whiteboard-background="whiteboardBackground = $event"
        @update:whiteboard-pattern="whiteboardPattern = $event"
        @update:eraser-mode="eraserMode = $event"
        @update:laser-mode="laserMode = $event"
        @update:cursor-scale="cursorScale = $event"
        @update:pen-cursor-rotation="penCursorRotation = $event"
        @update:auto-revert-to-pen="autoRevertToPen = $event"
        @update:reverse-arrow-direction="reverseArrowDirection = $event"
        @update:guide-lines="guideLines = $event"
        @update:ink-taper="inkTaper = $event"
        @update:preserve-drawings="preserveDrawings = $event"
        @update:whiteboard-preserve-drawings="whiteboardPreserveDrawings = $event"
        @update:auto-start-enabled="autoStartEnabled = $event"
        @update:angle-snap-step="angleSnapStep = $event"
      />

      <div v-else-if="activeTab === 'help'" class="flex-1 flex flex-col px-7 pt-2 pb-6 overflow-y-auto help-scroll">
        <div class="flex items-center justify-between gap-3 mb-3">
          <h2 class="font-semibold settings-text-title m-0">{{ t('help.basicUsage') }}</h2>
          <button
            type="button"
            class="shrink-0 px-3 py-1.25 rounded-md ui-btn-outline settings-text-btn cursor-pointer"
            @click="openOnlineHelp"
          >
            {{ t('help.openOnline') }}
          </button>
        </div>

        <div class="flex flex-col gap-2">
          <div class="settings-card help-card">
            <div class="px-4 py-2.5 settings-text-body leading-[1.65]">
              <p class="m-0">{{ t('help.basicDesc') }}</p>
            </div>
          </div>

          <div v-for="section in helpSections" :key="section.title" class="settings-card help-card">
            <div class="help-card-header">{{ section.title }}</div>
            <div class="help-rows">
              <HelpRow
                v-for="row in section.rows"
                :key="row.label"
                :label="row.label"
                :keys="row.keys"
                :desc="row.desc"
                :tip="row.tip"
              />
            </div>
          </div>
        </div>
      </div>

      <DiagnosticsTab v-else-if="activeTab === 'diagnostics'" />

      <AboutTab v-else-if="activeTab === 'about'" />
    </div>
  </div>
</template>

<style scoped>
.msg-enter-active,
.msg-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease;
}

.msg-enter-from,
.msg-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.settings-scroll::-webkit-scrollbar,
.help-scroll::-webkit-scrollbar {
  width: 4px;
}

.settings-scroll::-webkit-scrollbar-track,
.help-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.settings-scroll::-webkit-scrollbar-thumb,
.help-scroll::-webkit-scrollbar-thumb {
  background: var(--ui-control-bg-hover);
  border-radius: 2px;
}
</style>
