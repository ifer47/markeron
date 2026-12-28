import type { ShortcutPlatform } from './shortcutConflicts'

type ShortcutEvent = Pick<KeyboardEvent, 'type' | 'key' | 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'> &
  Partial<Pick<KeyboardEvent, 'keyCode' | 'isComposing'>>

type Recording = { kind: 'cancel' } | { kind: 'clear' } | { kind: 'preview' | 'candidate'; keys: string }

// Use the unshifted key for the accelerator. A literal "+" is a separator.
const punctuation: Record<string, string> = {
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
}

const keyNames: Record<string, string> = {
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ' ': 'Space',
  AudioVolumeUp: 'VolumeUp',
  AudioVolumeDown: 'VolumeDown',
  AudioVolumeMute: 'VolumeMute',
}

// On WebView2 the OEM virtual key matches what RegisterHotKey consumes, even
// when the layout puts punctuation on different keys from a US keyboard.
const windowsOem: Record<number, string> = {
  186: ';',
  187: '=',
  188: ',',
  189: '-',
  190: '.',
  191: '/',
  192: '`',
  219: '[',
  220: '\\',
  221: ']',
  222: "'",
}

function acceleratorKey({ code, key, keyCode, shiftKey }: ShortcutEvent, platform: ShortcutPlatform): string {
  if (/^Numpad(\d|Decimal)$/.test(code)) {
    // Num Lock off (or temporarily reversed by Shift) sends a navigation VK.
    if (platform === 'windows' && key.length > 1) return keyNames[key] ?? key
    return code
  }
  if (code === 'NumpadEnter' && platform === 'windows') return 'Enter'
  if (/^Numpad(Add|Subtract|Multiply|Divide|Enter|Equal)$/.test(code)) return code
  if (code === 'PrintScreen' || code === 'Pause' || /^F\d{1,2}$/.test(code)) return code
  if (platform === 'windows') {
    if (keyCode && windowsOem[keyCode]) return windowsOem[keyCode]
    if (/^[a-z]$/i.test(key)) return key.toUpperCase()
    if (keyCode && ((keyCode >= 65 && keyCode <= 90) || (keyCode >= 48 && keyCode <= 57))) {
      return String.fromCharCode(keyCode)
    }
    if (!shiftKey && Object.values(punctuation).includes(key)) return key
  }
  // macOS registers physical positions. Conflict checks also need event.key.
  if (/^(Digit\d|Key[A-Z])$/.test(code)) return code.slice(-1)
  return punctuation[code] ?? keyNames[key] ?? (key.length === 1 ? key.toUpperCase() : key)
}

export function recordShortcut(event: ShortcutEvent, platform: ShortcutPlatform): Recording | null {
  // Windows may only deliver a keyup for PrintScreen.
  if (event.type === 'keyup' && event.key !== 'PrintScreen' && event.code !== 'PrintScreen') return null
  if (event.isComposing || event.keyCode === 229 || event.key === 'Process') return null
  // The middle key with Num Lock off sends VK_CLEAR, unsupported by global-hotkey.
  if (platform === 'windows' && event.code === 'Numpad5' && event.key === 'Clear') return { kind: 'preview', keys: '' }

  const parts: string[] = []
  if (event.ctrlKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (event.metaKey) parts.push(platform === 'mac' ? 'Command' : 'Super')

  if (['Control', 'Alt', 'AltGraph', 'Shift', 'Meta'].includes(event.key)) {
    return { kind: 'preview', keys: parts.join('+') + '+...' }
  }
  if (!parts.length) {
    if (event.key === 'Escape') return { kind: 'cancel' }
    if (event.key === 'Backspace' || event.key === 'Delete') return { kind: 'clear' }
  }
  const key = acceleratorKey(event, platform)
  if (!parts.length && !/^F\d{1,2}$/.test(key) && key !== 'PrintScreen' && key !== 'Pause') {
    // Swallow plain keys (including Space/Tab) without ending the recording.
    return { kind: 'preview', keys: '' }
  }
  parts.push(key)
  return { kind: 'candidate', keys: parts.join('+') }
}
