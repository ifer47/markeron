import type { AppConfig } from '../types/app'
import { isMacOS } from './platform'

/**
 * Shortcut conflict detection for the settings recorder.
 *
 * Global shortcuts are registered with the OS, so they win over any keydown
 * handler in our own windows. Binding a chord that MarkerOn already uses in a
 * drawing session therefore breaks that feature silently — detect it at
 * record time instead of leaving the user with a "saved" toast and a dead
 * Ctrl+Shift+Z.
 */

export type ShortcutAction = keyof AppConfig['shortcuts']

export type ShortcutPlatform = 'mac' | 'windows'

export type ShortcutConflictKind = 'duplicate' | 'session' | 'system' | 'invalid'

export interface ShortcutConflict {
  kind: ShortcutConflictKind
  /** For duplicates: the other configurable action that owns the chord. */
  action?: ShortcutAction
  /** The conflicting chord as shown in the UI. */
  keys?: string
  /** i18n key naming the built-in feature the chord is reserved for. */
  nameKey?: string
}

const MODIFIER_ALIASES: Record<string, 'ctrl' | 'alt' | 'shift' | 'meta'> = {
  CONTROL: 'ctrl',
  CTRL: 'ctrl',
  OPTION: 'alt',
  ALT: 'alt',
  SHIFT: 'shift',
  COMMAND: 'meta',
  CMD: 'meta',
  META: 'meta',
  SUPER: 'meta',
}

const MODIFIER_ORDER = ['meta', 'ctrl', 'alt', 'shift'] as const

const ARROW_KEYS: Record<string, string> = {
  ARROWUP: 'UP',
  ARROWDOWN: 'DOWN',
  ARROWLEFT: 'LEFT',
  ARROWRIGHT: 'RIGHT',
}

/** Key names the OS parser and the recorder may produce for the same key. */
function normalizeKeyToken(raw: string): string | null {
  const token = raw.trim()
  if (!token) return null
  // A lone `+` cannot be expressed in an accelerator (the parser splits on it).
  if (token === '+') return null
  const upper = token.toUpperCase()
  if (/^KEY[A-Z]$/.test(upper)) return upper.slice(3)
  if (/^DIGIT\d$/.test(upper)) return upper.slice(5)
  return ARROW_KEYS[upper] ?? upper
}

/**
 * Canonical accelerator for comparison: `ctrl+shift+z` and `Shift+Ctrl+Z` both
 * become `CTRL+SHIFT+Z`. Returns null for accels the OS parser would reject.
 */
export function normalizeAccelerator(
  accel: string,
  platform: ShortcutPlatform = isMacOS() ? 'mac' : 'windows',
): string | null {
  const tokens = accel.split('+').map((token) => token.trim())
  if (tokens.some((token) => token === '')) return null

  const mods = new Set<(typeof MODIFIER_ORDER)[number]>()
  let key: string | null = null

  for (const token of tokens) {
    const upper = token.toUpperCase()
    if (
      upper === 'COMMANDORCONTROL' ||
      upper === 'COMMANDORCTRL' ||
      upper === 'CMDORCTRL' ||
      upper === 'CMDORCONTROL'
    ) {
      mods.add(platform === 'mac' ? 'meta' : 'ctrl')
      continue
    }
    const modifier = MODIFIER_ALIASES[upper]
    if (modifier) {
      mods.add(modifier)
      continue
    }
    if (key) return null
    key = normalizeKeyToken(token)
    if (!key) return null
  }

  if (!key) return null
  const modifiers = MODIFIER_ORDER.filter((mod) => mods.has(mod)).map((mod) => mod.toUpperCase())
  return [...modifiers, key].join('+')
}

/** Mirrors the recorder rule: a modifier is required unless the key is F1–F12. */
function hasRequiredModifier(canonical: string): boolean {
  const [, ...rest] = canonical.split('+')
  if (rest.length === 0) return /^F([1-9]|1[0-2])$/.test(canonical)
  return true
}

interface ReservedBinding {
  nameKey: string
  keys: string[]
}

/** Chords the drawing session / pinned window handle itself (modifier chords only). */
function sessionReservedBindings(platform: ShortcutPlatform): ReservedBinding[] {
  // `modDown()` in useOverlayKeyboard accepts Control and Meta on macOS.
  const mods = platform === 'mac' ? ['Command', 'Ctrl'] : ['Ctrl']
  const chord = (key: string) => mods.map((mod) => `${mod}+${key}`)

  return [
    { nameKey: 'help.undo', keys: chord('Z') },
    { nameKey: 'help.redo', keys: [...chord('Shift+Z'), ...chord('Y')] },
    { nameKey: 'help.copy', keys: chord('C') },
    { nameKey: 'help.paste', keys: chord('V') },
    // Text boxes use the native editing chords, not our canvas handlers.
    { nameKey: 'settings.shortcutNameTextEdit', keys: [...chord('X'), ...chord('A')] },
    { nameKey: 'help.pinReset', keys: chord('0') },
  ]
}

/** Chords that other apps rely on; binding them globally hijacks those apps. */
const SYSTEM_RESERVED: Record<ShortcutPlatform, string[]> = {
  windows: [
    'Ctrl+C',
    'Ctrl+V',
    'Ctrl+X',
    'Ctrl+Z',
    'Ctrl+Shift+Z',
    'Ctrl+A',
    'Ctrl+S',
    'Ctrl+F',
    'Ctrl+P',
    'Ctrl+N',
    'Ctrl+T',
    'Ctrl+W',
    'Ctrl+R',
    'Ctrl+Shift+T',
    'Ctrl+Shift+N',
    'Ctrl+Shift+Esc',
    'Alt+F4',
    'Alt+Tab',
    'Alt+Shift+Tab',
    'Alt+Space',
  ],
  mac: [
    'Command+C',
    'Command+V',
    'Command+X',
    'Command+Z',
    'Command+Shift+Z',
    'Command+A',
    'Command+S',
    'Command+F',
    'Command+P',
    'Command+N',
    'Command+T',
    'Command+W',
    'Command+Q',
    'Command+H',
    'Command+M',
    'Command+Space',
    'Command+Tab',
    'Command+Shift+3',
    'Command+Shift+4',
    'Command+Shift+5',
    'Command+Shift+T',
    'Command+Shift+N',
    'Control+Command+Q',
    'Control+Up',
    'Control+Down',
  ],
}

function canonicalSet(chords: string[], platform: ShortcutPlatform): Set<string> {
  const set = new Set<string>()
  for (const chord of chords) {
    const canonical = normalizeAccelerator(chord, platform)
    if (canonical) set.add(canonical)
  }
  return set
}

/**
 * Every reason `candidate` should not be bound to `action`.
 *
 * Hard blockers (`duplicate`, `invalid`) must prevent saving; `session` and
 * `system` are warnings the user can override.
 */
export function evaluateShortcut(
  candidate: string,
  action: ShortcutAction,
  bindings: Readonly<Record<ShortcutAction, string>>,
  platform: ShortcutPlatform = isMacOS() ? 'mac' : 'windows',
): ShortcutConflict[] {
  const canonical = normalizeAccelerator(candidate, platform)
  if (!canonical || !hasRequiredModifier(canonical)) {
    return [{ kind: 'invalid', keys: candidate }]
  }

  const conflicts: ShortcutConflict[] = []

  for (const [otherAction, keys] of Object.entries(bindings) as [ShortcutAction, string][]) {
    if (otherAction === action || !keys.trim()) continue
    if (normalizeAccelerator(keys, platform) === canonical) {
      conflicts.push({ kind: 'duplicate', action: otherAction, keys })
    }
  }

  for (const reserved of sessionReservedBindings(platform)) {
    const match = reserved.keys.find((keys) => normalizeAccelerator(keys, platform) === canonical)
    if (match) conflicts.push({ kind: 'session', keys: match, nameKey: reserved.nameKey })
  }

  const system = canonicalSet(SYSTEM_RESERVED[platform], platform)
  if (system.has(canonical)) conflicts.push({ kind: 'system', keys: candidate })

  return conflicts
}

/** True when at least one conflict cannot be overridden by the user. */
export function isBlockingConflict(conflicts: ShortcutConflict[]): boolean {
  return conflicts.some((conflict) => conflict.kind === 'duplicate' || conflict.kind === 'invalid')
}
