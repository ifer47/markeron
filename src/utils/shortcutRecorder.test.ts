import { describe, expect, it } from 'vitest'
import { recordShortcut } from './shortcutRecorder'

const base = { type: 'keydown', ctrlKey: false, shiftKey: false, altKey: false, metaKey: false }

describe('recordShortcut', () => {
  it.each([
    ['!', 'Digit1', '1'],
    ['+', 'Equal', '='],
    ['?', 'Slash', '/'],
    ['_', 'Minus', '-'],
    ['{', 'BracketLeft', '['],
    ['|', 'Backslash', '\\'],
  ])('records %s using the unshifted key', (key, code, expected) => {
    const event = { ...base, key, code, ctrlKey: true, shiftKey: true }
    expect(recordShortcut(event, 'windows')).toEqual({ kind: 'candidate', keys: 'Ctrl+Shift+' + expected })
  })

  it.each([
    ['1', 'Digit1', '1'],
    ['1', 'Numpad1', 'Numpad1'],
    ['+', 'NumpadAdd', 'NumpadAdd'],
    [',', 'NumpadDecimal', 'NumpadDecimal'],
    ['Enter', 'NumpadEnter', 'Enter'],
    ['ArrowUp', 'ArrowUp', 'Up'],
    [' ', 'Space', 'Space'],
    ['End', 'Numpad1', 'End'],
    ['Insert', 'Numpad0', 'Insert'],
    ['ArrowLeft', 'Numpad4', 'Left'],
    ['Delete', 'NumpadDecimal', 'Delete'],
    ['z', 'KeyY', 'Z'],
    ['v', 'Period', 'V'],
    ['a', '', 'A'],
  ])('records %s from %s on Windows', (key, code, expected) => {
    expect(recordShortcut({ ...base, key, code, ctrlKey: true }, 'windows')).toEqual({
      kind: 'candidate',
      keys: 'Ctrl+' + expected,
    })
  })

  it('uses the Windows virtual key for punctuation moved by the layout', () => {
    const event = { ...base, key: '+', code: 'BracketRight', keyCode: 187, ctrlKey: true }
    expect(recordShortcut(event, 'windows')).toEqual({ kind: 'candidate', keys: 'Ctrl+=' })
  })

  it('keeps the Windows virtual letter for a non-Latin layout', () => {
    const event = { ...base, key: 'я', code: 'KeyY', keyCode: 90, ctrlKey: true }
    expect(recordShortcut(event, 'windows')).toEqual({ kind: 'candidate', keys: 'Ctrl+Z' })
  })

  it('keeps recording after plain keys and leaves IME composition alone', () => {
    for (const key of ['a', '1', ' ', 'Tab', 'ArrowLeft']) {
      expect(recordShortcut({ ...base, key, code: '' }, 'windows')).toEqual({ kind: 'preview', keys: '' })
    }
    expect(recordShortcut({ ...base, key: 'Process', code: 'KeyA', ctrlKey: true }, 'windows')).toBeNull()
    expect(recordShortcut({ ...base, key: 'a', code: 'KeyA', keyCode: 229 }, 'windows')).toBeNull()
    expect(recordShortcut({ ...base, key: 'Clear', code: 'Numpad5', ctrlKey: true }, 'windows')).toEqual({
      kind: 'preview',
      keys: '',
    })
    expect(recordShortcut({ ...base, key: 'a', code: 'KeyA', isComposing: true }, 'mac')).toBeNull()
  })

  it('recognizes macOS keypad Enter and Option characters by physical key', () => {
    expect(recordShortcut({ ...base, key: 'Enter', code: 'NumpadEnter', metaKey: true }, 'mac')).toEqual({
      kind: 'candidate',
      keys: 'Command+NumpadEnter',
    })
    expect(recordShortcut({ ...base, key: 'å', code: 'KeyA', altKey: true }, 'mac')).toEqual({
      kind: 'candidate',
      keys: 'Alt+A',
    })
  })

  it('handles PrintScreen on release without recording other keyups', () => {
    const event = { ...base, type: 'keyup', key: 'Unidentified', code: 'PrintScreen' }
    expect(recordShortcut(event, 'windows')).toEqual({ kind: 'candidate', keys: 'PrintScreen' })
    expect(recordShortcut({ ...event, key: 'a', code: 'KeyA' }, 'windows')).toBeNull()
  })

  it('previews modifiers and reserves only unmodified editing keys', () => {
    const ctrl = { ...base, key: 'Control', code: 'ControlLeft', ctrlKey: true }
    expect(recordShortcut(ctrl, 'windows')).toEqual({ kind: 'preview', keys: 'Ctrl+...' })
    for (const key of ['Escape', 'Delete', 'Backspace']) {
      const event = { ...base, key, code: key }
      expect(recordShortcut(event, 'windows')).toEqual({ kind: key === 'Escape' ? 'cancel' : 'clear' })
      expect(recordShortcut({ ...event, ctrlKey: true }, 'windows')).toEqual({ kind: 'candidate', keys: 'Ctrl+' + key })
    }
  })
})
