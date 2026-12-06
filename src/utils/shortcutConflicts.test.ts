import { describe, expect, it } from 'vitest'
import type { AppConfig } from '../types/app'
import { evaluateShortcut, isBlockingConflict, normalizeAccelerator, type ShortcutAction } from './shortcutConflicts'

const defaults: AppConfig['shortcuts'] = {
  toggleDrawing: 'Ctrl+Shift+D',
  clearDrawing: 'Ctrl+Shift+C',
  togglePenetration: 'Ctrl+Shift+X',
  screenshot: 'Alt+S',
  pinFromClipboard: 'Alt+D',
  zoom: 'Alt+Shift+Z',
}

const macDefaults: AppConfig['shortcuts'] = {
  toggleDrawing: 'Command+Shift+D',
  clearDrawing: 'Command+Shift+C',
  togglePenetration: 'Command+Shift+X',
  screenshot: 'Alt+S',
  pinFromClipboard: 'Alt+D',
  zoom: 'Alt+Shift+Z',
}

function evaluate(
  candidate: string,
  action: ShortcutAction,
  bindings: AppConfig['shortcuts'] = defaults,
  platform: 'mac' | 'windows' = 'windows',
) {
  return evaluateShortcut(candidate, action, bindings, platform)
}

describe('normalizeAccelerator', () => {
  it('ignores case and modifier order', () => {
    expect(normalizeAccelerator('ctrl+shift+z', 'windows')).toBe('CTRL+SHIFT+Z')
    expect(normalizeAccelerator('Shift+Ctrl+Z', 'windows')).toBe('CTRL+SHIFT+Z')
    expect(normalizeAccelerator('CTRL+SHIFT+Z', 'windows')).toBe('CTRL+SHIFT+Z')
  })

  it('canonicalizes control synonyms and key aliases', () => {
    expect(normalizeAccelerator('Control+KeyZ', 'windows')).toBe('CTRL+Z')
    expect(normalizeAccelerator('Ctrl+Digit0', 'windows')).toBe('CTRL+0')
    expect(normalizeAccelerator('Ctrl+ArrowUp', 'windows')).toBe('CTRL+UP')
  })

  it('treats Command as the macOS primary modifier', () => {
    expect(normalizeAccelerator('Command+Shift+D', 'mac')).toBe('META+SHIFT+D')
    expect(normalizeAccelerator('Cmd+Shift+D', 'mac')).toBe('META+SHIFT+D')
  })

  it('resolves CommandOrControl per platform', () => {
    expect(normalizeAccelerator('CommandOrControl+Z', 'windows')).toBe('CTRL+Z')
    expect(normalizeAccelerator('CommandOrControl+Z', 'mac')).toBe('META+Z')
  })

  it('rejects accels the OS parser cannot express', () => {
    expect(normalizeAccelerator('Shift++', 'windows')).toBeNull()
    expect(normalizeAccelerator('Ctrl+', 'windows')).toBeNull()
    expect(normalizeAccelerator('Ctrl+Shift+Z+A', 'windows')).toBeNull()
    expect(normalizeAccelerator('', 'windows')).toBeNull()
  })
})

describe('evaluateShortcut', () => {
  it('accepts every default binding without conflicts', () => {
    for (const action of Object.keys(defaults) as ShortcutAction[]) {
      expect(evaluate(defaults[action], action)).toEqual([])
    }
  })

  it('flags the reported case: zoom on Ctrl+Shift+Z collides with redo', () => {
    const conflicts = evaluate('Ctrl+Shift+Z', 'zoom')
    expect(conflicts).toEqual([
      { kind: 'session', keys: 'Ctrl+Shift+Z', nameKey: 'help.redo' },
      { kind: 'system', keys: 'Ctrl+Shift+Z' },
    ])
    // Session/system conflicts are warnings the user may override.
    expect(isBlockingConflict(conflicts)).toBe(false)
  })

  it('flags Ctrl+Shift+Z on macOS too, because modDown accepts Control', () => {
    const conflicts = evaluate('Ctrl+Shift+Z', 'zoom', macDefaults, 'mac')
    expect(conflicts.some((conflict) => conflict.kind === 'session')).toBe(true)
    const command = evaluate('Command+Shift+Z', 'zoom', macDefaults, 'mac')
    expect(command).toEqual([
      { kind: 'session', keys: 'Command+Shift+Z', nameKey: 'help.redo' },
      { kind: 'system', keys: 'Command+Shift+Z' },
    ])
  })

  it('blocks duplicates regardless of case and modifier order', () => {
    const conflicts = evaluate('shift+ctrl+d', 'zoom')
    expect(conflicts).toEqual([{ kind: 'duplicate', action: 'toggleDrawing', keys: 'Ctrl+Shift+D' }])
    expect(isBlockingConflict(conflicts)).toBe(true)
  })

  it('does not compare an action with its own current binding', () => {
    expect(evaluate('Ctrl+Shift+D', 'toggleDrawing')).toEqual([])
  })

  it('blocks bare keys but allows F1–F12 on their own', () => {
    expect(isBlockingConflict(evaluate('Z', 'zoom'))).toBe(true)
    expect(evaluate('F5', 'zoom')).toEqual([])
  })

  it('flags built-in session chords', () => {
    expect(evaluate('Ctrl+C', 'screenshot')).toContainEqual({
      kind: 'session',
      keys: 'Ctrl+C',
      nameKey: 'help.copy',
    })
    expect(evaluate('Ctrl+0', 'screenshot')).toContainEqual({
      kind: 'session',
      keys: 'Ctrl+0',
      nameKey: 'help.pinReset',
    })
  })

  it('warns for chords other apps rely on', () => {
    expect(evaluate('Alt+F4', 'zoom')).toEqual([{ kind: 'system', keys: 'Alt+F4' }])
  })

  it('ignores empty bindings', () => {
    const bindings = { ...defaults, togglePenetration: '' }
    expect(evaluate('', 'zoom', bindings)).toEqual([{ kind: 'invalid', keys: '' }])
    expect(evaluate('Alt+Shift+Z', 'zoom', bindings)).toEqual([])
  })
})
