/**
 * The zoom-mode usage hint ("Move to pan · scroll to zoom …") only teaches the
 * controls, so it stops appearing once the user has seen it a few times. The
 * full shortcut reference stays on the settings Help page.
 */
export const ZOOM_HINT_MAX_SHOWS = 5

const ZOOM_HINT_COUNT_KEY = 'markeron:zoom-hint-shown-count'

type HintStorage = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): HintStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function readCount(store: HintStorage): number {
  const raw = Number.parseInt(store.getItem(ZOOM_HINT_COUNT_KEY) ?? '', 10)
  return Number.isFinite(raw) && raw > 0 ? raw : 0
}

/**
 * Returns whether the hint should be shown for this zoom entry and, if so,
 * records the showing. Without usable storage the hint is always shown so new
 * users still learn the controls.
 */
export function consumeZoomHintShow(store: HintStorage | null = defaultStorage()): boolean {
  if (!store) return true
  let count: number
  try {
    count = readCount(store)
  } catch {
    return true
  }
  if (count >= ZOOM_HINT_MAX_SHOWS) return false
  try {
    store.setItem(ZOOM_HINT_COUNT_KEY, String(count + 1))
  } catch {
    /* storage full or blocked — still show the hint this time */
  }
  return true
}
