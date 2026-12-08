import { describe, expect, it } from 'vitest'
import { consumeZoomHintShow, ZOOM_HINT_MAX_SHOWS } from './zoomHint'

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

describe('consumeZoomHintShow', () => {
  it('shows the hint for the first five zoom entries, then never again', () => {
    const store = memoryStorage()
    const results = Array.from({ length: ZOOM_HINT_MAX_SHOWS + 3 }, () => consumeZoomHintShow(store))
    expect(ZOOM_HINT_MAX_SHOWS).toBe(5)
    expect(results).toEqual([true, true, true, true, true, false, false, false])
  })

  it('keeps counting across sessions through the stored value', () => {
    const store = memoryStorage({ 'markeron:zoom-hint-shown-count': '4' })
    expect(consumeZoomHintShow(store)).toBe(true)
    expect(consumeZoomHintShow(store)).toBe(false)
  })

  it('treats a corrupt stored value as unseen', () => {
    const store = memoryStorage({ 'markeron:zoom-hint-shown-count': 'oops' })
    expect(consumeZoomHintShow(store)).toBe(true)
    expect(store.getItem('markeron:zoom-hint-shown-count')).toBe('1')
  })

  it('always shows the hint when storage is unavailable', () => {
    expect(consumeZoomHintShow(null)).toBe(true)
    const throwing = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    }
    expect(consumeZoomHintShow(throwing)).toBe(true)
  })

  it('still shows the hint when the count cannot be saved', () => {
    const readOnly = {
      getItem: () => '2',
      setItem: () => {
        throw new Error('quota')
      },
    }
    expect(consumeZoomHintShow(readOnly)).toBe(true)
  })
})
