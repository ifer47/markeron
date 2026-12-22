import { ref, shallowRef, triggerRef, computed, type Ref } from 'vue'
import type { EraserMode } from '../utils/eraserMode'
import type { LaserMode } from '../utils/laserMode'
import {
  computeBbox,
  computeTextBbox,
  computeStampBbox,
  bboxesIntersect,
  actionSelectedByLasso,
  actionSelectedByRect,
  prepareLassoPolygon,
  cloneActionWithOffset,
  getShapeRotation,
  offsetAttachedErasers,
  rotatePointAround,
  updateShapeHitCache,
  hitTestAction,
  classifyFootprintHit,
  resolveObjectEraserSample,
  type FootprintHitKind,
  isLockedInkAction,
  isCurvedLinearAction,
  perfectCircleCornersFromCenter,
  snapPointToAngle,
  clearInkNodeCache,
} from './drawingGeometry'
import {
  applyReshapeHandle,
  aspectRatioOfBounds,
  getActionReshapeBounds,
  getGroupReshapeHandles,
  getReshapeHandles,
  hitTestGroupReshapeHandle,
  hitTestReshapeHandle,
  isInkReshapeTool,
  isReshapeableTool,
  oppositeCorner,
  rotateActionAround,
  scaleActionAround,
  selectionFrameBounds,
  snapRotationDelta,
  uniformScaleFromDrag,
  unionReshapeBounds,
  RESHAPE_HANDLE_HALF,
  RESHAPE_MIN_SIZE,
  RESHAPE_ROTATE_HANDLE_OFFSET,
  type ReshapeBounds,
  type ReshapeHandle,
  type ReshapeHandleId,
} from './drawingReshape'
import { drawActionDirect, drawLaserTrail } from './drawingRender'
import { normalizeTextOutline } from '../constants/textOutline'
import { stampFontSizeFromWidth } from '../constants/stamp'
import { LASER_WRITING_HOLD_MS, isLaserTrailGone, laserWritingOpacity, pruneAgedLaserPoints } from '../constants/laser'
import {
  buildSweptPath,
  computeMinDistSq,
  dotRadius,
  INK_MIN_DIST_SQ,
  normalizePressure,
  planSweptFreeze,
  polylineLength,
  pruneNodes,
  SWEPT_STYLE,
  SweptSampleCache,
  isInkTaperEnabled,
  setInkTaperEnabled,
  taperMetrics,
  taperNodes,
  taperStyleFor,
  brushProfileFor,
} from '../constants/sweptStylus'
import { collapseStrokeToLine, STROKE_LINE_LOCK_HOLD_MS, strokeLineLockStillDistSq } from '../utils/strokeLineLock'
import { buildEraserFootprint, type EraserFootprint } from '../utils/eraserFootprint'
import { cssBoundsToPixelRect, stylusNodesPixelRect, unionPixelRect, type PixelRect } from '../utils/dirtyRect'
import { computeHistoryExportRect, cropRgbaSubrect, findAlphaBounds } from '../utils/inkExport'
import { collectEndpointAnchors, findEndpointSnap, shouldSnapEndpointsForTool } from '../utils/endpointSnap'

export type { Tool, Point, DrawAction, SelectionMode, ShapeFillMode } from './drawingTypes'
export type { InputPointLike } from './drawingTypes'

/** CSS px a pasted copy is offset by, per consecutive paste. */
const PASTE_CASCADE_OFFSET_PX = 12

/** Consecutive nudges within this window merge into one undo entry. */
const NUDGE_COALESCE_MS = 600

/** Keyboard moves settle before a mosaic block re-reads the screen, so held arrows sample once. */
const NUDGE_RESAMPLE_MS = 400

/**
 * Dragging a mosaic shape samples the screen so the preview shows the real tiles instead of
 * a flat block. The preview is a hint, and the drop re-reads the final box exactly.
 *
 * The first moments of a drag matter most — that is when a stale or tiny sample would be
 * stretched into something that reads as a flat fill — so reads run about twice as fast for
 * the opening ramp and relax once the shape is covering enough of the screen to look right.
 */
const MOSAIC_PREVIEW_START_INTERVAL_MS = 45
const MOSAIC_PREVIEW_SETTLE_INTERVAL_MS = 90
const MOSAIC_PREVIEW_RAMP_MS = 400
/** Below this size a preview read is not worth the window toggles it costs. */
const MOSAIC_PREVIEW_MIN_SIZE_PX = 6

export type SelectionRect = { x1: number; y1: number; x2: number; y2: number }

/**
 * Opaque copy of the canvas contents and undo history, taken by `stashScene` and put
 * back by `restoreScene` (static zoom draws on a temporary scene, issue #92).
 */
export interface DrawingSceneSnapshot {
  readonly actions: readonly DrawAction[]
  /** Undo / redo entries; their shape is private to `useDrawing`. */
  readonly undo: readonly unknown[]
  readonly redo: readonly unknown[]
}

function normalizeSelectionRect(r: SelectionRect): SelectionRect {
  return {
    x1: Math.min(r.x1, r.x2),
    y1: Math.min(r.y1, r.y2),
    x2: Math.max(r.x1, r.x2),
    y2: Math.max(r.y1, r.y2),
  }
}

import type {
  Tool,
  Point,
  DrawAction,
  InputPointLike,
  TextOutlineStyle,
  SelectionMode,
  ShapeFillMode,
} from './drawingTypes'
import {
  createDefaultLineWidths,
  eraserGlyphSize,
  eraserLineWidth,
  highlighterLineWidth,
  isDashableTool,
  isFillableTool,
  isFilledShape,
  isNonSolidDashStyle,
  isStrokeTool,
  nextShapeFill,
  nextStrokeDashStyle,
  normalizeShapeFill,
  normalizeStrokeDashStyle,
  resolveLineWidths,
  shapeFillAlpha,
  toolLineWidthGroup,
  type StrokeDashStyle,
  type ToolLineWidths,
} from '../constants/tools'
import { COLOR_PALETTE } from '../constants/colors'
import { stepPaletteColor } from '../utils/colorOrder'
import { shapeSampleRect, type MosaicGrain, type MosaicRect } from '../utils/mosaic'
import { paintWhiteboardFill, whiteboardGridAxis, type WhiteboardFill } from '../utils/whiteboardBackground'

/** Fill state of a rect / ellipse, restored together by F / B / M / G undo. */
type ShapeFillSnapshot = Pick<DrawAction, 'fill' | 'borderless' | 'fillMode' | 'mosaic' | 'fillColor'>

/** `preview` reads happen mid-gesture and must not hide the overlay; `commit` may. */
export type MosaicSampleMode = 'preview' | 'commit'

/** Optional services the drawing engine cannot own itself (it stays IPC-free). */
export interface DrawingOptions {
  /**
   * Desktop pixels under a region of the overlay, in CSS px; drives the mosaic fill (M).
   * Returns null when the read is refused (whiteboard, a screenshot in flight, protected
   * content) and the shape keeps its flat color.
   */
  sampleDesktop?: (rect: MosaicRect, mode: MosaicSampleMode) => Promise<HTMLCanvasElement | null>
}

const HIT_GRID_SIZE = 192
const HIT_GRID_MAX_CELLS = 64
/** Below this count a linear lasso scan avoids the cost of collecting and sorting candidates. */
const LASSO_GRID_MIN_ACTIONS = 64
/** Max distance between two object-eraser footprint samples along the pointer path (CSS px). */
const OBJECT_ERASER_MAX_STEP_PX = 4

/** Free-form preview glow: extra room around the action bounds for the blurred halo. */
const LASSO_GLOW_PAD = 18
/** Cap a single glow bitmap so a full-screen stroke cannot allocate an enormous canvas. */
const LASSO_GLOW_MAX_DIM = 4096
const LASSO_GLOW_MAX_PIXELS = 8_000_000
/** Total bitmap budget for the current lasso; beyond this, hits fall back to a soft frame. */
const LASSO_GLOW_CACHE_PIXELS = 16_000_000

interface LassoGlow {
  canvas: HTMLCanvasElement
  x: number
  y: number
  w: number
  h: number
}

// Adaptive point sampling in device-pixel space so density stays consistent across
// DPR and large CSS viewports (see computeMinDistSq).
let cachedMinDistSq = 4
let cachedViewportKey = ''

function getMinDistSq(): number {
  const w = window.innerWidth
  const h = window.innerHeight
  const dpr = window.devicePixelRatio || 1
  const key = `${w}x${h}@${dpr}`
  if (key !== cachedViewportKey) {
    cachedViewportKey = key
    cachedMinDistSq = computeMinDistSq(w, h, dpr)
  }
  return cachedMinDistSq
}

export function useDrawing(
  historyCanvasRef: Ref<HTMLCanvasElement | null>,
  previewCanvasRef: Ref<HTMLCanvasElement | null>,
  options: DrawingOptions = {},
) {
  const currentTool = ref<Tool>('pen')
  const currentColor = ref('#FF0000')
  const lineWidths = ref(createDefaultLineWidths())
  const lineWidth = computed({
    get: () => lineWidths.value[toolLineWidthGroup(currentTool.value)],
    set: (value: number) => {
      setLineWidth(value)
    },
  })
  const isDrawing = ref(false)
  const angleSnapStep = ref(15)
  const eraserMode = ref<EraserMode>('stroke')
  const laserMode = ref<LaserMode>('trail')
  /** Session stroke dash style for pen / shapes (D / Shift+D). */
  const shapeDashStyle = ref<StrokeDashStyle>('solid')
  /** Session fill opacity for rect / ellipse, one of `SHAPE_FILL_LEVELS` (F / Shift+F). 0 = outline. */
  const shapeFill = ref(0)
  /** Session borderless for filled rect / ellipse (B). Always false while `shapeFill` is 0. */
  const shapeBorderless = ref(false)
  /** Session fill rendering (M): flat color, or mosaic tiles of the desktop under the shape. */
  const shapeFillMode = ref<ShapeFillMode>('color')
  /** Session mosaic tile grain (`fine` / `medium` / `coarse`). */
  const mosaicGrain = ref<MosaicGrain>('medium')
  /** Session fill color for rect / ellipse (toolbar fill target or G + Q/E). Null = follow `currentColor`. */
  const shapeFillColor = ref<string | null>(null)

  /** Live ink buffer needs rebake (declared early for mid-gesture width sync). */
  let inkPreviewDirty = true

  /** Current freehand stroke locked to a 2-point line after a still hold. */
  let strokeLineLocked = false
  let lineLockStillX = 0
  let lineLockStillY = 0
  let lineLockTimer: ReturnType<typeof setTimeout> | null = null

  function setEraserMode(mode: EraserMode) {
    eraserMode.value = mode
  }

  function clearLineLockTimer() {
    if (lineLockTimer != null) {
      clearTimeout(lineLockTimer)
      lineLockTimer = null
    }
  }

  function resetLineLockState() {
    clearLineLockTimer()
    strokeLineLocked = false
  }

  // High-frequency input only moves the deadline. Keep one wake-up scheduled.
  let lineLockDeadline = 0
  function checkLineLockDeadline() {
    const remaining = lineLockDeadline - performance.now()
    if (remaining > 0) {
      lineLockTimer = setTimeout(checkLineLockDeadline, Math.ceil(remaining))
      return
    }
    lineLockTimer = null
    tryLockStrokeToLine()
  }

  function scheduleLineLockTimer() {
    lineLockDeadline = performance.now() + STROKE_LINE_LOCK_HOLD_MS
    lineLockTimer ??= setTimeout(checkLineLockDeadline, STROKE_LINE_LOCK_HOLD_MS)
  }

  function tryLockStrokeToLine() {
    if (!isDrawing.value || strokeLineLocked) return
    const action = currentAction.value
    if (!action || (action.tool !== 'pen' && action.tool !== 'highlighter')) return

    const collapsed = collapseStrokeToLine(action.points)
    if (!collapsed) return
    action.points = collapsed
    action.lockedLine = true
    strokeLineLocked = true
    clearLineLockTimer()
    // Drop the live ink buffer so locked preview redraws via drawActionOn each frame.
    // Leaving strokeCanvas allocated would freeze the bake until inkPreviewDirty is set.
    clearStrokeCanvas()
    strokeCanvas = null
    strokeCtx = null
    previewDirty = true
    scheduleRender()
  }

  function noteLineLockPointerActivity(x: number, y: number) {
    if (strokeLineLocked) return
    const dx = x - lineLockStillX
    const dy = y - lineLockStillY
    if (dx * dx + dy * dy >= strokeLineLockStillDistSq()) {
      lineLockStillX = x
      lineLockStillY = y
      scheduleLineLockTimer()
    }
  }

  function setShapeDashStyle(style: StrokeDashStyle) {
    const next = normalizeStrokeDashStyle(style)
    const prevNonSolid = isNonSolidDashStyle(shapeDashStyle.value)
    shapeDashStyle.value = next
    const action = currentAction.value
    if (isDrawing.value && action && isDashableTool(action.tool)) {
      const nextNonSolid = isNonSolidDashStyle(next)
      action.dashStyle = nextNonSolid ? next : undefined
      if (action.tool === 'pen') {
        if (nextNonSolid && !prevNonSolid) {
          // Leave the ink buffer; preview switches to dashed/dotted centerline stroke.
          clearStrokeCanvas()
        } else if (!nextNonSolid && prevNonSolid) {
          initStrokeCanvas()
          inkPreviewDirty = true
          bakeIncrementalStroke(action)
        }
      }
      previewDirty = true
      scheduleRender()
    }
  }

  /**
   * Cycle the dash style of the selected dashable actions (D / Shift+D).
   * Returns false when the selection has no dashable action, so the caller can
   * fall back to the session style used by the next drawing.
   */
  function cycleSelectedDashStyle(direction: 1 | -1): boolean {
    const targets = selectedActions.value.filter(
      (action) => isDashableTool(action.tool) && history.indexOf(action) !== -1,
    )
    if (targets.length === 0) return false

    const next = nextStrokeDashStyle(normalizeStrokeDashStyle(targets[0].dashStyle), direction)
    const nextDash = isNonSolidDashStyle(next) ? next : undefined
    const items: { action: DrawAction; before: StrokeDashStyle | undefined; after: StrokeDashStyle | undefined }[] = []

    for (const action of targets) {
      if (action.dashStyle === nextDash) continue
      items.push({ action, before: action.dashStyle, after: nextDash })
      action.dashStyle = nextDash
      pathCache.delete(action)
    }

    // Keep the session style (toolbar hint / next shape) aligned with the edit.
    shapeDashStyle.value = next

    if (items.length > 0) {
      undoStack.push({ type: 'style', items })
      redoStack.length = 0
      markHistoryStacksChanged()
    }

    // Pen ink is a baked ribbon; drop the history cache so the new dash is used.
    invalidateCache()
    previewDirty = true
    flushRender()
    return true
  }

  /**
   * Set the session fill used by the next rect / ellipse; also applies to the shape being drawn.
   * Going back to outline only restores the border, so the shape can never vanish.
   */
  function setShapeFill(fill: number) {
    const next = normalizeShapeFill(fill)
    shapeFill.value = next
    // F is the color-fill control: it always leaves mosaic mode.
    shapeFillMode.value = 'color'
    if (next === 0) shapeBorderless.value = false
    const action = currentAction.value
    if (isDrawing.value && action && isFillableTool(action.tool)) {
      action.fill = next > 0 ? next : undefined
      // F turns the current gesture back into a color fill even if M was pressed mid-drag.
      action.fillMode = undefined
      action.mosaic = undefined
      action.fillColor = next > 0 ? (action.fillColor ?? shapeFillColor.value ?? undefined) : undefined
      if (next === 0) action.borderless = undefined
      previewDirty = true
      scheduleRender()
    }
  }

  /**
   * Re-sample after a burst of keyboard nudges settles; capturing on every key press would
   * queue a screen read per pixel stepped.
   */
  function scheduleMosaicResample(actions: DrawAction[]) {
    if (!actions.some((action) => action.fillMode === 'mosaic')) return
    if (nudgeResampleTimer != null) clearTimeout(nudgeResampleTimer)
    nudgeResampleTimer = setTimeout(() => {
      nudgeResampleTimer = null
      resampleMosaicAfterMove(actions.filter((action) => history.indexOf(action) !== -1))
    }, NUDGE_RESAMPLE_MS)
  }

  /**
   * Re-sample a mosaic shape whose box moved, so the block never shows the pixels it used
   * to cover. The undo entry keeps the old patch, which only affects the visual, not data.
   */
  function resampleMosaicAfterMove(actions: DrawAction[]) {
    for (const action of actions) {
      if (action.fillMode !== 'mosaic') continue
      void attachMosaicPatch(action).then((ok) => {
        if (!ok || history.indexOf(action) === -1) return
        invalidateCache()
        previewDirty = true
        flushRender()
      })
    }
  }

  /**
   * Set the session border used by the next filled rect / ellipse (B); also applies to the
   * shape being drawn. Returns false (and changes nothing) while the session has no fill,
   * since a borderless outline-only shape would be invisible.
   */
  function setShapeBorderless(borderless: boolean): boolean {
    if (borderless && shapeFill.value === 0) return false
    shapeBorderless.value = borderless
    const action = currentAction.value
    if (isDrawing.value && action && isFillableTool(action.tool)) {
      action.borderless = borderless ? true : undefined
      previewDirty = true
      scheduleRender()
    }
    return true
  }

  function fillSnapshot(action: DrawAction): ShapeFillSnapshot {
    return {
      fill: action.fill,
      borderless: action.borderless,
      fillMode: action.fillMode,
      mosaic: action.mosaic,
      fillColor: action.fillColor,
    }
  }

  function applyFillSnapshot(action: DrawAction, snapshot: ShapeFillSnapshot) {
    action.fill = snapshot.fill
    action.borderless = snapshot.borderless
    action.fillMode = snapshot.fillMode
    action.mosaic = snapshot.mosaic
    action.fillColor = snapshot.fillColor
  }

  /**
   * Set the fill rendering used by the next rect / ellipse (M); also applies to the shape
   * being drawn. A mask must be opaque: whatever fill level F left behind is raised to
   * 100%, since a translucent mosaic would let the content show through.
   */
  function setMosaicGrain(grain: MosaicGrain) {
    mosaicGrain.value = grain
    const action = currentAction.value
    if (isDrawing.value && action && action.fillMode === 'mosaic') {
      action.mosaicGrain = grain === 'medium' ? undefined : grain
      previewDirty = true
      scheduleRender()
    }
    if (selectedActions.value.length > 0) {
      let changed = false
      for (const selected of selectedActions.value) {
        if (selected.fillMode !== 'mosaic') continue
        const nextGrain = grain === 'medium' ? undefined : grain
        if (selected.mosaicGrain !== nextGrain) {
          selected.mosaicGrain = nextGrain
          changed = true
        }
      }
      if (changed) {
        invalidateCache()
        previewDirty = true
        flushRender()
      }
    }
  }

  function setShapeFillMode(mode: ShapeFillMode) {
    const wasOutline = shapeFill.value === 0
    shapeFillMode.value = mode
    if (mode === 'mosaic') {
      // A mask must be opaque: a translucent fill would let the content show through.
      if (shapeFill.value < 1) shapeFill.value = 1
      // A mask started from outline-only also defaults to no border; B brings it back.
      if (wasOutline) shapeBorderless.value = true
    }
    const action = currentAction.value
    if (isDrawing.value && action && isFillableTool(action.tool)) {
      action.fillMode = mode === 'mosaic' ? 'mosaic' : undefined
      if (mode === 'mosaic') {
        action.fill = 1
        if (wasOutline) action.borderless = true
      }
      previewDirty = true
      scheduleRender()
    }
  }

  /**
   * Desktop reads run one at a time: the backend rejects a second read while the first is
   * still moving windows around, so dropping a group of mosaic shapes must queue up.
   */
  let mosaicSampleQueue: Promise<unknown> = Promise.resolve()

  function sampleDesktopQueued(rect: MosaicRect, mode: MosaicSampleMode): Promise<HTMLCanvasElement | null> {
    const sample = options.sampleDesktop
    if (!sample) return Promise.resolve(null)
    const run = () => sample(rect, mode)
    const next = mosaicSampleQueue.then(run, run)
    mosaicSampleQueue = next.then(
      () => undefined,
      () => undefined,
    )
    return next
  }

  /**
   * Sample the desktop under `action` and cache it as its mosaic patch.
   * Returns false when the engine has no sampler or the read was refused.
   */
  async function attachMosaicPatch(
    action: DrawAction,
    rect: MosaicRect | null = shapeSampleRect(action),
    mode: MosaicSampleMode = 'commit',
  ): Promise<boolean> {
    if (!rect) return false
    // A thrown sample is the same as a refused one: the block keeps what it has.
    const source = await sampleDesktopQueued(rect, mode).catch(() => null)
    if (!source) return false
    action.mosaic = { source, rect, ...(mode === 'preview' ? { preview: true as const } : {}) }
    return true
  }

  /**
   * While a mosaic shape is being dragged, keep its preview patch close to the pointer so
   * the live preview shows the tiles the drop will produce. Throttled and never more than
   * one read in flight; the committed shape re-reads its exact box in `endDraw`.
   */
  function sampleMosaicPreview() {
    const action = currentAction.value
    if (!isDrawing.value || !action || action.fillMode !== 'mosaic') return
    if (mosaicPreviewInFlight) return
    const now = performance.now()
    const interval =
      now - mosaicGestureStartedAt < MOSAIC_PREVIEW_RAMP_MS
        ? MOSAIC_PREVIEW_START_INTERVAL_MS
        : MOSAIC_PREVIEW_SETTLE_INTERVAL_MS
    if (now - lastMosaicPreviewAt < interval) return
    const rect = shapeSampleRect(action)
    if (!rect || rect.width < MOSAIC_PREVIEW_MIN_SIZE_PX || rect.height < MOSAIC_PREVIEW_MIN_SIZE_PX) return
    lastMosaicPreviewAt = now
    mosaicPreviewInFlight = true
    void attachMosaicPatch(action, rect, 'preview')
      .then((ok) => {
        mosaicPreviewInFlight = false
        if (!ok || currentAction.value !== action) return
        previewDirty = true
        flushRender()
      })
      .catch(() => {
        mosaicPreviewInFlight = false
      })
  }

  /**
   * Arm the mosaic fill (M) on the selected rect / ellipse, or on the next shape when
   * nothing fillable is selected. M is one-way: a mask never turns itself back into a
   * color fill (F does that).
   *
   * Returns `mosaic` when the mask is armed (or was already armed), `none` when a
   * selection without rect / ellipse ignored the key, or `unsupported` when no target
   * could be sampled (whiteboard, a screenshot in flight, protected content).
   */
  async function toggleShapeMosaic(): Promise<'mosaic' | 'none' | 'unsupported'> {
    // Same precedence as F: a selection is edited directly, never mid-gesture.
    if (!isDrawing.value) {
      const targets = selectedActions.value.filter(
        (action) => isFillableTool(action.tool) && history.indexOf(action) !== -1,
      )
      if (targets.length > 0) {
        const items: { action: DrawAction; before: ShapeFillSnapshot; after: ShapeFillSnapshot }[] = []
        let usable = false
        for (const action of targets) {
          // Sampling awaits, and an undo / delete in that window must not resurrect it.
          if (history.indexOf(action) === -1) continue
          const before = fillSnapshot(action)
          // Sampling is per shape and serialized in Rust; reuse a patch a previous M made.
          if (!action.mosaic && !(await attachMosaicPatch(action))) continue
          usable = true
          action.fillMode = 'mosaic'
          // A mask must be opaque: a translucent fill would let the content show through.
          action.fill = 1
          const after = fillSnapshot(action)
          // The sample above awaits; an undo in that window must not leave an entry behind.
          if (history.indexOf(action) === -1) continue
          if (before.fill === after.fill && before.fillMode === after.fillMode && before.mosaic === after.mosaic) {
            continue
          }
          items.push({ action, before, after })
        }

        // Keep the session style (next shape) on the mask, always solid.
        shapeFillMode.value = 'mosaic'
        if (shapeFill.value === 0) shapeBorderless.value = true
        shapeFill.value = 1

        if (items.length > 0) {
          undoStack.push({ type: 'fill', items })
          redoStack.length = 0
          markHistoryStacksChanged()
        }
        invalidateCache()
        previewDirty = true
        flushRender()
        return usable ? 'mosaic' : 'unsupported'
      }
      // Same as F: a selection without rect / ellipse ignores the key.
      if (selectedActions.value.length > 0) return 'none'
    }

    // M only arms the mask; F is the way back to a color fill.
    setShapeFillMode('mosaic')
    return 'mosaic'
  }

  /**
   * Toggle the border of the selected filled rect / ellipse actions (B).
   * Mixed selections all follow the first filled target's flipped state.
   * Returns the new state, `none` when the selection has no rect / ellipse (the caller falls back to
   * the session border), and `needsFill` when it has some but none is filled.
   */
  function toggleSelectedBorder(): 'bordered' | 'borderless' | 'none' | 'needsFill' {
    const fillable = selectedActions.value.filter(
      (action) => isFillableTool(action.tool) && history.indexOf(action) !== -1,
    )
    if (fillable.length === 0) return 'none'
    const targets = fillable.filter((action) => isFilledShape(action))
    if (targets.length === 0) return 'needsFill'

    const nextBorderless = targets[0].borderless === true ? undefined : true
    const items: { action: DrawAction; before: ShapeFillSnapshot; after: ShapeFillSnapshot }[] = []
    for (const action of targets) {
      if (action.borderless === nextBorderless) continue
      const before = fillSnapshot(action)
      action.borderless = nextBorderless
      items.push({ action, before, after: fillSnapshot(action) })
    }

    // Keep the session border (next shape) aligned with the edit when it can carry it.
    if (shapeFill.value > 0) shapeBorderless.value = nextBorderless === true

    if (items.length > 0) {
      undoStack.push({ type: 'fill', items })
      redoStack.length = 0
      markHistoryStacksChanged()
    }

    invalidateCache()
    previewDirty = true
    flushRender()
    return nextBorderless ? 'borderless' : 'bordered'
  }

  /**
   * Step the fill opacity of the selected rect / ellipse actions (F / Shift+F).
   * F is the color-fill control: a selected mosaic turns into a solid color fill first
   * (the next press continues the usual opacity cycle).
   * Mixed selections all follow the first target's next step.
   * Returns false when the selection has no fillable action, so the caller can
   * fall back to the session fill used by the next drawing.
   */
  function cycleSelectedFill(direction: 1 | -1): boolean {
    const targets = selectedActions.value.filter(
      (action) => isFillableTool(action.tool) && history.indexOf(action) !== -1,
    )
    if (targets.length === 0) return false

    const first = targets[0]
    // F is the color-fill control: leaving a mask lands on a solid color fill, so
    // "give me a solid fill" is a single key press. Later presses step the color levels.
    const next = first.fillMode === 'mosaic' ? 1 : nextShapeFill(normalizeShapeFill(first.fill), direction)
    const nextFill = next > 0 ? next : undefined
    const items: { action: DrawAction; before: ShapeFillSnapshot; after: ShapeFillSnapshot }[] = []
    for (const action of targets) {
      // Back to outline only also restores the border, so the shape stays visible.
      const nextBorderless = nextFill === undefined ? undefined : action.borderless
      if (
        action.fill === nextFill &&
        action.borderless === nextBorderless &&
        action.fillMode === undefined &&
        action.mosaic === undefined
      ) {
        continue
      }
      const before = fillSnapshot(action)
      action.fill = nextFill
      action.borderless = nextBorderless
      // Any F press leaves mosaic mode: this is now a normal color fill.
      action.fillMode = undefined
      action.mosaic = undefined
      items.push({ action, before, after: fillSnapshot(action) })
    }

    // Keep the session fill (next shape) aligned with the edit and back in color mode.
    shapeFill.value = next
    shapeFillMode.value = 'color'
    if (next === 0) shapeBorderless.value = false

    if (items.length > 0) {
      undoStack.push({ type: 'fill', items })
      redoStack.length = 0
      markHistoryStacksChanged()
    }

    invalidateCache()
    previewDirty = true
    flushRender()
    return true
  }

  /**
   * Update the session color, and recolor an in-progress annotation (Q / E while
   * drawing) without interrupting the gesture or affecting committed history.
   */
  function setColor(color: string) {
    currentColor.value = color
    const action = currentAction.value
    if (!isDrawing.value || !action || action.tool === 'eraser') return
    const syncBorderlessFill =
      isFillableTool(action.tool) && action.borderless === true && action.fillMode !== 'mosaic' && !!action.fillColor
    if (action.color === color && (!syncBorderlessFill || action.fillColor === color)) return
    action.color = color
    if (syncBorderlessFill) action.fillColor = color
    pathCache.delete(action)
    if (isInkTool(action.tool) && strokeCanvas && !isNonSolidDashStyle(action.dashStyle)) {
      inkPreviewDirty = true
    }
    previewDirty = true
    scheduleRender()
  }

  /**
   * Set the session fill color for rect / ellipse (toolbar fill target or G + Q/E),
   * and apply it live to an in-progress fillable shape. Passing `null` resets the fill
   * to follow the stroke color (`currentColor`).
   */
  function setShapeFillColor(color: string | null) {
    shapeFillColor.value = color
    if (color !== null) {
      shapeFillMode.value = 'color'
      if (shapeFill.value === 0) {
        // Switching from outline-only via fill color enables a visible fill while keeping the border.
        shapeFill.value = 0.25
        shapeBorderless.value = false
      }
    }
    const action = currentAction.value
    if (isDrawing.value && action && isFillableTool(action.tool)) {
      if (color !== null) {
        action.fillColor = color
        action.fillMode = undefined
        action.mosaic = undefined
        if (!isFilledShape(action)) {
          action.fill = 0.25
          action.borderless = undefined
        }
      } else {
        action.fillColor = undefined
      }
      previewDirty = true
      scheduleRender()
    }
  }

  /**
   * Apply an explicit fill color (or `null` to follow stroke color) to the selected
   * rect / ellipse actions. Returns false when no fillable shape is selected.
   */
  function setSelectedFillColor(color: string | null): boolean {
    const targets = selectedActions.value.filter(
      (action) => isFillableTool(action.tool) && history.indexOf(action) !== -1,
    )
    if (targets.length === 0) return false

    const items: { action: DrawAction; before: ShapeFillSnapshot; after: ShapeFillSnapshot }[] = []
    for (const action of targets) {
      const before = fillSnapshot(action)
      if (color !== null) {
        action.fillColor = color
        action.fillMode = undefined
        action.mosaic = undefined
        if (!isFilledShape(action)) {
          action.fill = 0.25
          action.borderless = undefined
        }
      } else {
        action.fillColor = undefined
      }
      const after = fillSnapshot(action)
      if (
        before.fill === after.fill &&
        before.borderless === after.borderless &&
        before.fillMode === after.fillMode &&
        before.mosaic === after.mosaic &&
        before.fillColor === after.fillColor
      ) {
        continue
      }
      items.push({ action, before, after })
    }

    shapeFillColor.value = color
    if (color !== null) {
      shapeFillMode.value = 'color'
      if (shapeFill.value === 0) {
        shapeFill.value = 0.25
        shapeBorderless.value = false
      }
    }

    if (items.length > 0) {
      undoStack.push({ type: 'fill', items })
      redoStack.length = 0
      markHistoryStacksChanged()
    }

    invalidateCache()
    previewDirty = true
    flushRender()
    return true
  }

  /**
   * Cycle the fill color of the selected rect / ellipse actions (Q / E while fill target is active).
   * Returns false when no fillable shape is selected.
   */
  function cycleSelectedFillColor(direction: 1 | -1, palette: readonly string[] = COLOR_PALETTE): boolean {
    const targets = selectedActions.value.filter(
      (action) => isFillableTool(action.tool) && history.indexOf(action) !== -1,
    )
    if (targets.length === 0) return false

    const base = targets[0].fillColor ?? targets[0].color
    return setSelectedFillColor(stepPaletteColor(palette, base, direction))
  }

  /**
   * Apply an explicit color to the selected actions (toolbar swatch / color picker).
   * Returns false when nothing is selected, so the caller can fall back to the
   * session color used by the next drawing.
   */
  function setSelectedColor(color: string): boolean {
    const targets = selectedActions.value.filter((action) => history.indexOf(action) !== -1)
    if (targets.length === 0) return false

    const items: {
      action: DrawAction
      before: string
      after: string
      beforeFillColor?: string
      afterFillColor?: string
    }[] = []
    for (const action of targets) {
      const syncBorderlessFill =
        isFillableTool(action.tool) && action.borderless === true && action.fillMode !== 'mosaic' && !!action.fillColor
      if (action.color === color && (!syncBorderlessFill || action.fillColor === color)) continue
      const beforeFillColor = action.fillColor
      const afterFillColor = syncBorderlessFill ? color : action.fillColor
      items.push({ action, before: action.color, after: color, beforeFillColor, afterFillColor })
      action.color = color
      if (syncBorderlessFill) action.fillColor = color
      pathCache.delete(action)
    }

    // Keep the session color (toolbar / next drawing) aligned with the edit.
    currentColor.value = color

    if (items.length > 0) {
      undoStack.push({ type: 'color', items })
      redoStack.length = 0
      markHistoryStacksChanged()
    }

    // Pen ink is a baked ribbon; drop the history cache so the new color is used.
    invalidateCache()
    previewDirty = true
    flushRender()
    return true
  }

  /**
   * Cycle the color of the selected actions (Q / E).
   * Returns false when nothing is selected, so the caller can fall back to the
   * session color used by the next drawing.
   */
  function cycleSelectedColor(direction: 1 | -1, palette: readonly string[] = COLOR_PALETTE): boolean {
    const targets = selectedActions.value.filter((action) => history.indexOf(action) !== -1)
    if (targets.length === 0) return false

    const first = targets[0]
    const base =
      isFillableTool(first.tool) && first.borderless === true && first.fillMode !== 'mosaic' && first.fillColor
        ? first.fillColor
        : first.color
    return setSelectedColor(stepPaletteColor(palette, base, direction))
  }

  /** Text / stamp font size for a width preset (mirrors new-text sizing). */
  function fontSizeForWidthPreset(preset: number): number {
    return stampFontSizeFromWidth(preset)
  }

  /**
   * Apply a toolbar width preset to the current selection.
   * Returns false when nothing is selected, so the caller can fall back to the
   * session width used by the next drawing.
   */
  function setSelectedLineWidth(preset: number): boolean {
    const targets = selectedActions.value.filter((action) => history.indexOf(action) !== -1)
    if (targets.length === 0) return false

    const items: { action: DrawAction; before: LineWidthSnapshot; after: LineWidthSnapshot }[] = []
    for (const action of targets) {
      const before = takeLineWidthSnapshot(action)

      if (action.tool === 'text' || action.tool === 'stamp') {
        const fontSize = fontSizeForWidthPreset(preset)
        if (action.fontSize === fontSize) continue
        if (action.tool === 'text') {
          // textWidth was measured at the old size; scale it so the bbox stays proportional.
          if (action.textWidth != null) {
            const oldSize = action.fontSize && action.fontSize > 0 ? action.fontSize : 24
            action.textWidth = (action.textWidth * fontSize) / oldSize
          }
          action.fontSize = fontSize
          action.bbox = computeTextBbox(action)
        } else {
          action.fontSize = fontSize
          action.bbox = computeStampBbox(action)
        }
        action.lineWidth = preset
      } else if (action.tool === 'highlighter') {
        const width = highlighterLineWidth(preset)
        if (action.lineWidth === width) continue
        action.lineWidth = width
      } else if (isStrokeTool(action.tool)) {
        if (action.lineWidth === preset) continue
        action.lineWidth = preset
      } else {
        continue
      }

      items.push({ action, before, after: takeLineWidthSnapshot(action) })
      pathCache.delete(action)
      refreshActionGeometry(action)
      refreshActionInHitGrid(action)
    }

    // Keep each affected tool group's session width aligned with the edit.
    for (const action of targets) {
      lineWidths.value[toolLineWidthGroup(action.tool)] = preset
    }

    if (items.length > 0) {
      undoStack.push({ type: 'lineWidth', items })
      redoStack.length = 0
      markHistoryStacksChanged()
    }

    // Pen ink is a baked ribbon; drop the history cache so the new width is used.
    invalidateCache()
    previewDirty = true
    flushRender()
    return true
  }

  function setLineWidths(widths: Partial<ToolLineWidths> | null | undefined) {
    lineWidths.value = resolveLineWidths(widths)
  }

  function resolveDrawLineWidth(tool: Tool): number {
    const w = lineWidths.value[toolLineWidthGroup(tool)]
    if (tool === 'highlighter') return highlighterLineWidth(w)
    if (tool === 'eraser') return eraserLineWidth(w)
    return w
  }

  /**
   * Update the active tool's width preset.
   * `tip` = pointer position for mid-gesture eraser resizes (Ctrl+wheel): split the stroke
   * so the new radius applies at the cursor instead of re-erasing the old path.
   */
  function setLineWidth(value: number, tip?: Point) {
    lineWidths.value[toolLineWidthGroup(currentTool.value)] = value
    syncInProgressStrokeWidth(tip)
  }

  /** Keep live stroke width in sync when Ctrl+wheel (etc.) changes size mid-gesture. */
  function syncInProgressStrokeWidth(tip?: Point) {
    const action = currentAction.value
    if (!isDrawing.value || !action) return

    const next = resolveDrawLineWidth(action.tool)
    if (action.lineWidth === next) return

    // Eraser: one action has a single width. Changing it + redrawing would re-stamp the
    // whole path with the new radius (looks like erasing at old positions). Split instead.
    if (action.tool === 'eraser') {
      const pt = tip ?? action.points[action.points.length - 1]
      if (!pt) return
      endDraw()
      startDraw({ x: pt.x, y: pt.y, pointerType: action.pointerType })
      return
    }

    if (action.tool !== 'pen' && action.tool !== 'highlighter' && action.tool !== 'laser') {
      return
    }
    action.lineWidth = next
    previewDirty = true
    // Ink preview is a baked buffer; mark dirty so Ctrl+wheel width rebakes on next frame.
    if (action.tool === 'pen' || action.tool === 'highlighter') {
      inkPreviewDirty = true
    }
    scheduleRender()
  }

  let objectEraserBatch: { action: DrawAction; index: number }[] = []
  let objectEraserRemovedSet = new Set<DrawAction>()
  /** Filled shapes the current object-eraser gesture must keep: it erased ink on their interior. */
  let objectEraserProtectedSet = new Set<DrawAction>()
  let objectEraserLastProcessedPt = 0
  /**
   * Index every action had when the eraser gesture began.
   *
   * `removeObjectEraserTarget` splices in sweep order, so `history.indexOf` returns
   * a live index that already shifted for every earlier removal. Undo re-inserts by
   * ascending index, which only restores z-order when the indices are the originals
   * (as `removeSelected` guarantees by deleting high → low). Recording the gesture-
   * start index keeps undo correct no matter which direction the eraser sweeps.
   */
  let objectEraserIndexSnapshot: Map<DrawAction, number> | null = null

  function setAngleSnapStep(step: number) {
    angleSnapStep.value = Number.isFinite(step) ? Math.min(90, Math.max(1, step)) : 15
  }

  /**
   * Reverse arrow drawing: the press point becomes the head and the pointer drags the
   * tail. Stored points keep the `[tail, …, head]` order, so only stroke input changes.
   */
  let reverseArrowDirection = false
  /** Direction latched at pointer-down so a mid-stroke config change cannot flip it. */
  let reverseArrowStroke = false

  function setReverseArrowDirection(enabled: boolean) {
    reverseArrowDirection = enabled
  }

  /**
   * Apply the 笔锋 switch to every future paint.
   *
   * Existing ribbons are cached as `Path2D` and the eraser caches their nodes, so both
   * caches are dropped and the whole scene repaints — otherwise a change would only
   * affect ink drawn after it.
   */
  function setInkTaper(enabled: boolean) {
    if (isInkTaperEnabled() === enabled) return
    setInkTaperEnabled(enabled)
    pathCache = new WeakMap()
    clearInkNodeCache()
    redrawAll()
  }

  interface DragSnapshot {
    points: Point[]
    index: number
    attachedErasers: DrawAction['attachedErasers']
    bbox: DrawAction['bbox']
    rectHit: DrawAction['rectHit']
    ellipseHit: DrawAction['ellipseHit']
    rotation?: number
    /** Text / stamp corner scaling changes the font size and measured width. */
    fontSize?: number
    textWidth?: number
    stretchX?: number
  }

  /** Snapshot of the size-related fields a width preset can change. */
  type LineWidthSnapshot = {
    lineWidth: number
    fontSize?: number
    textWidth?: number
    bbox?: DrawAction['bbox']
  }

  type UndoEntry =
    | { type: 'add'; action: DrawAction }
    | { type: 'remove'; action: DrawAction; index: number }
    | { type: 'drag'; action: DrawAction; from: DragSnapshot; to: DragSnapshot }
    | {
        type: 'dragBatch'
        items: { action: DrawAction; from: DragSnapshot; to: DragSnapshot }[]
      }
    | {
        type: 'style'
        items: { action: DrawAction; before: StrokeDashStyle | undefined; after: StrokeDashStyle | undefined }[]
      }
    | {
        type: 'fill'
        items: { action: DrawAction; before: ShapeFillSnapshot; after: ShapeFillSnapshot }[]
      }
    | {
        type: 'color'
        items: {
          action: DrawAction
          before: string
          after: string
          beforeFillColor?: string
          afterFillColor?: string
        }[]
      }
    | {
        type: 'lineWidth'
        items: { action: DrawAction; before: LineWidthSnapshot; after: LineWidthSnapshot }[]
      }
    | {
        type: 'nudge'
        items: { action: DrawAction; from: DragSnapshot; to: DragSnapshot }[]
      }
    /** Pure selection change (e.g. clicking blank to deselect); content is untouched. */
    | { type: 'selection'; before: DrawAction[]; after: DrawAction[] }
    | {
        type: 'erase'
        targets: { action: DrawAction; before: DrawAction['attachedErasers']; after: DrawAction['attachedErasers'] }[]
      }
    | { type: 'removeBatch'; removed: { action: DrawAction; index: number }[] }
    | { type: 'paste'; items: { action: DrawAction; index: number }[] }
    | { type: 'clear'; actions: DrawAction[]; prevUndoStack: UndoEntry[] }

  function clonePoint(p: Point): Point {
    return {
      x: p.x,
      y: p.y,
      ...(p.pressure != null ? { pressure: p.pressure } : {}),
      ...(p.t != null ? { t: p.t } : {}),
    }
  }

  function takeDragSnapshot(action: DrawAction, index: number): DragSnapshot {
    return {
      points: action.points.map(clonePoint),
      index,
      attachedErasers: action.attachedErasers ? [...action.attachedErasers] : undefined,
      bbox: action.bbox ? { ...action.bbox } : undefined,
      rectHit: action.rectHit ? { ...action.rectHit } : undefined,
      ellipseHit: action.ellipseHit ? { ...action.ellipseHit } : undefined,
      rotation: action.rotation,
      fontSize: action.fontSize,
      textWidth: action.textWidth,
      stretchX: action.stretchX,
    }
  }

  function restoreDragSnapshot(action: DrawAction, snap: DragSnapshot) {
    action.points = snap.points.map(clonePoint)
    action.attachedErasers = snap.attachedErasers ? [...snap.attachedErasers] : undefined
    action.bbox = snap.bbox ? { ...snap.bbox } : undefined
    action.rectHit = snap.rectHit ? { ...snap.rectHit } : undefined
    action.ellipseHit = snap.ellipseHit ? { ...snap.ellipseHit } : undefined
    if (snap.rotation != null) action.rotation = snap.rotation
    else delete action.rotation
    if (snap.fontSize != null) action.fontSize = snap.fontSize
    else delete action.fontSize
    if (snap.textWidth != null) action.textWidth = snap.textWidth
    else delete action.textWidth
    if (snap.stretchX != null) action.stretchX = snap.stretchX
    else delete action.stretchX
    pathCache.delete(action)
  }

  /** True when the action's transform differs from a gesture-start snapshot. */
  function dragSnapshotChanged(action: DrawAction, before: DragSnapshot): boolean {
    return (
      before.points.length !== action.points.length ||
      before.points.some((pt, i) => pt.x !== action.points[i].x || pt.y !== action.points[i].y) ||
      (before.rotation ?? 0) !== (action.rotation ?? 0) ||
      (before.fontSize ?? null) !== (action.fontSize ?? null) ||
      (before.textWidth ?? null) !== (action.textWidth ?? null) ||
      (before.stretchX ?? null) !== (action.stretchX ?? null)
    )
  }

  function takeLineWidthSnapshot(action: DrawAction): LineWidthSnapshot {
    return {
      lineWidth: action.lineWidth,
      ...(action.fontSize != null ? { fontSize: action.fontSize } : {}),
      ...(action.textWidth != null ? { textWidth: action.textWidth } : {}),
      ...(action.bbox ? { bbox: { ...action.bbox } } : {}),
    }
  }

  function restoreLineWidthSnapshot(action: DrawAction, snap: LineWidthSnapshot) {
    action.lineWidth = snap.lineWidth
    if (snap.fontSize != null) action.fontSize = snap.fontSize
    else delete action.fontSize
    if (snap.textWidth != null) action.textWidth = snap.textWidth
    else delete action.textWidth
    if (snap.bbox) action.bbox = { ...snap.bbox }
    else delete action.bbox
    pathCache.delete(action)
  }

  const history: DrawAction[] = []
  const undoStack: UndoEntry[] = []
  const redoStack: UndoEntry[] = []
  /** Last nudge timestamp — consecutive key presses merge into one undo entry. */
  let lastNudgeAt = -Infinity
  /** Pending re-sample for mosaic blocks moved by the keyboard. */
  let nudgeResampleTimer: ReturnType<typeof setTimeout> | null = null
  /** Last live mosaic preview read, throttled per pointer move. */
  let lastMosaicPreviewAt = 0
  let mosaicPreviewInFlight = false
  /** When the current gesture started, so reads can start dense. */
  let mosaicGestureStartedAt = 0
  const historyRevision = ref(0)
  /** Internal vector clipboard for Ctrl+C on a selection (never the OS bitmap clipboard). */
  let copiedActions: DrawAction[] = []
  /** Consecutive pastes step further from the original so copies never stack exactly. */
  let pasteCascade = 0

  interface LaserStroke {
    action: DrawAction
  }

  const laserStrokes: LaserStroke[] = []
  const laserRevision = ref(0)
  let laserRafId: number | null = null
  /** Writing mode: `performance.now()` of the last laser pen-up; drives the shared fade. */
  let laserReleasedAt = 0
  /** Writing mode: finished strokes do not change until they fade, so they are baked once. */
  let laserWritingCanvas: HTMLCanvasElement | null = null
  let laserWritingCtx: CanvasRenderingContext2D | null = null
  let laserWritingBaked = 0
  let laserWritingDpr = 0

  const canUndo = computed(() => {
    void historyRevision.value
    return undoStack.length > 0
  })
  const canRedo = computed(() => {
    void historyRevision.value
    return redoStack.length > 0
  })
  const canClear = computed(() => {
    void historyRevision.value
    void laserRevision.value
    return history.length > 0 || laserStrokes.length > 0
  })

  function isDrawingLaser() {
    return isDrawing.value && currentAction.value?.tool === 'laser'
  }

  function markHistoryStacksChanged() {
    historyRevision.value++
  }

  function markLaserChanged() {
    laserRevision.value++
  }

  function stopLaserAnimation() {
    if (laserRafId !== null) {
      clearTimeout(laserRafId)
      laserRafId = null
    }
  }

  function releaseCanvas(canvas: HTMLCanvasElement | null) {
    if (!canvas) return
    canvas.width = 0
    canvas.height = 0
  }

  function resetLaserWritingCache() {
    laserWritingBaked = 0
    if (laserWritingCtx && laserWritingCanvas) {
      laserWritingCtx.setTransform(1, 0, 0, 1, 0, 0)
      laserWritingCtx.clearRect(0, 0, laserWritingCanvas.width, laserWritingCanvas.height)
    }
  }

  function releaseLaserWritingCache() {
    laserWritingBaked = 0
    laserWritingDpr = 0
    releaseCanvas(laserWritingCanvas)
    laserWritingCanvas = null
    laserWritingCtx = null
  }

  function clearLaserStrokes(): boolean {
    if (laserStrokes.length === 0) {
      releaseLaserWritingCache()
      return false
    }
    laserStrokes.length = 0
    releaseLaserWritingCache()
    markLaserChanged()
    stopLaserAnimation()
    return true
  }

  function setLaserMode(mode: LaserMode) {
    if (laserMode.value === mode) return
    laserMode.value = mode
    if (clearLaserStrokes()) {
      previewDirty = true
      scheduleRender()
    }
  }

  function pruneExpiredLaserStrokes(now: number): boolean {
    if (laserMode.value === 'writing') {
      if (isDrawingLaser() || laserStrokes.length === 0) return false
      if (laserWritingOpacity(now, laserReleasedAt) > 0) return false
      laserStrokes.length = 0
      releaseLaserWritingCache()
      markLaserChanged()
      return true
    }

    let removed = false
    for (let i = laserStrokes.length - 1; i >= 0; i--) {
      const stroke = laserStrokes[i]
      const pruned = pruneAgedLaserPoints(stroke.action.points, now)
      if (pruned.length !== stroke.action.points.length) {
        stroke.action.points = pruned
        removed = true
      }
      if (isLaserTrailGone(stroke.action.points, now)) {
        laserStrokes.splice(i, 1)
        removed = true
      }
    }

    const cur = currentAction.value
    if (cur?.tool === 'laser' && cur.points.length > 1) {
      const pruned = pruneAgedLaserPoints(cur.points, now)
      if (pruned.length !== cur.points.length && pruned.length > 0) {
        cur.points = pruned
        removed = true
      }
    }

    if (removed) markLaserChanged()
    return removed
  }

  function needsLaserAnimation() {
    return laserStrokes.length > 0 || isDrawingLaser()
  }

  function ensureLaserAnimation() {
    if (laserRafId !== null) return
    const tick = () => {
      laserRafId = null
      const now = performance.now()
      const removed = pruneExpiredLaserStrokes(now)
      // Resting writing-mode strokes are static until the fade starts; skip redundant repaints.
      const idle = laserMode.value === 'writing' && !isDrawingLaser() && laserWritingOpacity(now, laserReleasedAt) >= 1
      if (removed || !idle) {
        previewDirty = true
        scheduleRender()
      }
      if (needsLaserAnimation()) {
        laserRafId = window.setTimeout(tick, 16)
      }
    }
    laserRafId = window.setTimeout(tick, 16)
  }

  /** Bake finished writing-mode strokes into a canvas matching `target` (device pixels). */
  function syncLaserWritingCache(target: HTMLCanvasElement, dpr: number): HTMLCanvasElement | null {
    if (
      !laserWritingCanvas ||
      laserWritingCanvas.width !== target.width ||
      laserWritingCanvas.height !== target.height ||
      laserWritingDpr !== dpr
    ) {
      laserWritingCanvas ??= document.createElement('canvas')
      laserWritingCanvas.width = target.width
      laserWritingCanvas.height = target.height
      laserWritingCtx = laserWritingCanvas.getContext('2d')
      laserWritingDpr = dpr
      laserWritingBaked = 0
    }
    const ctx = laserWritingCtx
    if (!ctx) return null
    if (laserWritingBaked > laserStrokes.length) resetLaserWritingCache()
    if (laserWritingBaked < laserStrokes.length) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      for (let i = laserWritingBaked; i < laserStrokes.length; i++) {
        const { action } = laserStrokes[i]
        drawLaserTrail(ctx, action.points, action.color, action.lineWidth, 0, false, true)
      }
      laserWritingBaked = laserStrokes.length
    }
    return laserWritingCanvas
  }

  function drawLaserStrokes(ctx: CanvasRenderingContext2D, now = performance.now()) {
    if (laserMode.value === 'writing') {
      const opacity = isDrawingLaser() ? 1 : laserWritingOpacity(now, laserReleasedAt)
      const cache = opacity > 0 ? syncLaserWritingCache(ctx.canvas, getEffectiveDpr()) : null
      if (!cache) return
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.globalAlpha = opacity
      ctx.drawImage(cache, 0, 0)
      ctx.restore()
      return
    }
    for (let i = 0; i < laserStrokes.length; i++) {
      const { action } = laserStrokes[i]
      drawLaserTrail(ctx, action.points, action.color, action.lineWidth, now, false)
    }
  }
  const currentAction = shallowRef<DrawAction | null>(null)
  const previewAction = shallowRef<DrawAction | null>(null)
  /** Selected elements (shallow refs into history). Cleared when leaving select tool. */
  const selectedActions = shallowRef<DrawAction[]>([])
  /** Member of a multi-selection under the pointer — gets a light one-off frame. */
  let hoveredSelectionAction: DrawAction | null = null
  const marqueeRect = shallowRef<SelectionRect | null>(null)
  /** Actions the live rectangle marquee would select; previewed during the drag. */
  const marqueeHits = shallowRef<DrawAction[]>([])
  /** Select tool shape: rectangular marquee (default) or free-form lasso. */
  const selectionMode = ref<SelectionMode>('rect')
  /** Live lasso outline (CSS px); null outside a lasso gesture. */
  const lassoPath = shallowRef<readonly Point[] | null>(null)
  /** Actions the live lasso would select; shown with a solid frame until release. */
  const lassoHits = shallowRef<DrawAction[]>([])
  /** Ink-hugging blue glow bitmaps for the current lasso, built once per hit action. */
  const lassoGlowCache = new Map<DrawAction, LassoGlow>()
  let lassoGlowPixels = 0

  let cacheCanvas: HTMLCanvasElement | null = null
  let cacheCtx: CanvasRenderingContext2D | null = null
  let historyCtx: CanvasRenderingContext2D | null = null
  let previewCtx: CanvasRenderingContext2D | null = null
  let cacheValid = false
  let rafId: number | null = null
  let historyDirty = true
  let historyDirtyRect: PixelRect | null = null
  let previewDirty = true
  let prevPreviewDirtyRect: PixelRect | null = null
  let previewCanvasBlank = true

  // Live ink preview: settled stroke points are rasterized once into strokeCanvas as
  // overlapping chunks at full opacity; only the tail behind the tip is re-outlined per
  // frame, so cost stays flat as the stroke grows. Opacity is applied when compositing.
  let strokeCanvas: HTMLCanvasElement | null = null
  let strokeCtx: CanvasRenderingContext2D | null = null
  let strokeDirtyRect: PixelRect | null = null
  let inkComposeCanvas: HTMLCanvasElement | null = null
  let inkComposeCtx: CanvasRenderingContext2D | null = null
  let inkLiveAction: DrawAction | null = null
  let inkLiveKey = ''
  /** Index of the first sample still re-outlined behind the live tip. */
  let inkChunkStart = 0
  /** EMA cache so frozen chunks and the live tail share one phase with the final render. */
  let inkSamples: SweptSampleCache | null = null
  let inkHasFrozen = false
  let inkTailPath: Path2D | null = null
  let inkPreviewIncremental = false
  let inkPrevTailRect: PixelRect | null = null
  let inkCurTailRect: PixelRect | null = null
  let inkNewlyFrozenRect: PixelRect | null = null

  // Pre-rendered drag element canvas (avoids per-frame path reconstruction)
  let dragCanvas: HTMLCanvasElement | null = null
  let dragCtx: CanvasRenderingContext2D | null = null
  let dragOffsetX = 0
  let dragOffsetY = 0
  let dragBboxX = 0
  let dragBboxY = 0
  let useDragCanvas = false
  /** Actions currently being dragged (supports multi-select move). */
  let draggingActions: DrawAction[] = []
  let draggingSet = new Set<DrawAction>()
  /** Multi-action reshape: group rotate / uniform scale around the selection box. */
  interface GroupReshapeOrigin {
    points: Point[]
    attachedErasers: Point[][] | null
    rotation?: number
    fontSize?: number
    textWidth?: number
    stretchX?: number
  }
  interface GroupReshapeState {
    actions: DrawAction[]
    handleId: ReshapeHandleId
    before: DragSnapshot[]
    origins: GroupReshapeOrigin[]
  }
  let groupReshaping: GroupReshapeState | null = null
  let groupReshapeOriginBounds: ReshapeBounds | null = null
  let groupReshapeRotateStartAngle = 0
  /** Single-action reshape (Select tool handle drag). */
  let reshapingAction: DrawAction | null = null
  let reshapeHandleId: ReshapeHandleId | null = null
  let reshapeBeforeSnap: DragSnapshot | null = null
  /** Gesture-start geometry so Shift can toggle mid-drag without compounding. */
  let reshapeOriginPoints: Point[] | null = null
  let reshapeOriginEraserPoints: Point[][] | null = null
  let reshapeOriginBounds: ReshapeBounds | null = null
  let reshapeOriginAspect = 1
  let reshapeOriginRotation = 0
  let reshapeOriginFontSize: number | null = null
  let reshapeOriginTextWidth: number | null = null
  let reshapeOriginStretchX: number | null = null
  let reshapeRotateStartAngle = 0
  /** Endpoint anchors frozen at reshape start, excluding the reshaped action itself. */
  let reshapeSnapAnchors: Point[] = []
  /** Endpoint anchors frozen at stroke start for the line / arrow being drawn. */
  let activeSnapAnchors: Point[] = []
  /** Existing endpoint the current line / arrow endpoint is snapped to (for the UI marker). */
  const snapAnchor = ref<Point | null>(null)
  /** Pointer-down point for the active shape stroke (center for perfect circles). */
  let drawGestureOrigin: Point | null = null

  function setSnapAnchor(anchor: Point | null) {
    const current = snapAnchor.value
    if (!anchor) {
      if (current) snapAnchor.value = null
      return
    }
    if (current && current.x === anchor.x && current.y === anchor.y) return
    snapAnchor.value = { x: anchor.x, y: anchor.y }
  }

  function clearActiveSnap() {
    activeSnapAnchors = []
    setSnapAnchor(null)
  }
  let tempCanvas: HTMLCanvasElement | null = null
  let tempCtx: CanvasRenderingContext2D | null = null
  let pathCache = new WeakMap<DrawAction, Path2D>()

  // O(1) action→history-index lookup (replaces O(n) lastIndexOf in findActionAt).
  // Lazily rebuilt when splice operations invalidate it.
  const historyIndexMap = new WeakMap<DrawAction, number>()
  let historyIndexDirty = true

  function ensureHistoryIndex() {
    if (!historyIndexDirty) return
    for (let i = 0; i < history.length; i++) {
      historyIndexMap.set(history[i], i)
    }
    historyIndexDirty = false
  }

  function trackHistoryPush(action: DrawAction) {
    historyIndexMap.set(action, history.length - 1)
  }

  /** After ensureHistoryIndex(), removed actions may still have a stale WeakMap entry. */
  function liveHistoryIndex(action: DrawAction): number {
    const index = historyIndexMap.get(action)
    return index !== undefined && history[index] === action ? index : -1
  }

  function liveActions(actions: DrawAction[]): DrawAction[] {
    if (!actions.length) return []
    ensureHistoryIndex()
    return actions.filter((action) => liveHistoryIndex(action) !== -1)
  }

  let hitGridDirty = true
  const hitGrid = new Map<string, DrawAction[]>()
  let hitGridOverflow: DrawAction[] = []
  const hitGridCells = new WeakMap<DrawAction, string[] | null>()
  const hitGridOrder = new WeakMap<DrawAction, number>()
  let nextHitGridOrder = 1

  // Effective DPR cached to avoid repeated parseFloat(canvas.style.width)
  // inside renderFrame (called 3-5× per frame). Must key on CSS width too:
  // WebView2 DPI catch-up often keeps the bitmap at physical pixels while
  // style.width / innerWidth shrink to logical CSS (same canvas.width, new dpr).
  let cachedDpr = 0
  let cachedDprCanvasW = 0
  let cachedDprCssW = 0
  let cacheAppliedDpr = 0

  function getEffectiveDpr(): number {
    const canvas = previewCanvasRef.value ?? historyCanvasRef.value
    if (!canvas) return window.devicePixelRatio || 1
    const cssW = parseFloat(canvas.style.width)
    const width = cssW > 0 ? cssW : window.innerWidth
    if (width <= 0) return window.devicePixelRatio || 1
    if (canvas.width === cachedDprCanvasW && width === cachedDprCssW && cachedDpr > 0) {
      return cachedDpr
    }
    cachedDpr = canvas.width / width
    cachedDprCanvasW = canvas.width
    cachedDprCssW = width
    return cachedDpr
  }

  // Both stacked transparent canvases must stay on the standard compositor path
  // (`{ alpha: true }` without `desynchronized: true`). On Windows 11 WebView2 /
  // Chromium, `desynchronized: true` promotes the actively-updating top canvas
  // (`previewCanvas`) to a low-latency DirectComposition swapchain whose color
  // management / alpha blending differs from the Viz-composited `historyCanvas`,
  // causing shapes to temporarily shift color while moving or resizing (issue #121)
  // and breaking atomic frame handoff between the two layers.
  function getHistoryCtx(): CanvasRenderingContext2D | null {
    const canvas = historyCanvasRef.value
    if (!canvas) {
      historyCtx = null
      return null
    }
    if (!historyCtx) {
      historyCtx = canvas.getContext('2d', { alpha: true })
    }
    return historyCtx
  }

  function getPreviewCtx(): CanvasRenderingContext2D | null {
    const canvas = previewCanvasRef.value
    if (!canvas) {
      previewCtx = null
      return null
    }
    if (!previewCtx) {
      previewCtx = canvas.getContext('2d', { alpha: true })
    }
    return previewCtx
  }

  function clearHitGridState() {
    hitGrid.clear()
    hitGridOverflow = []
    nextHitGridOrder = 1
  }

  function getHitGridCells(bbox: DrawAction['bbox']): string[] | null {
    if (!bbox) return null

    const startCellX = Math.floor(bbox.x1 / HIT_GRID_SIZE)
    const endCellX = Math.floor(bbox.x2 / HIT_GRID_SIZE)
    const startCellY = Math.floor(bbox.y1 / HIT_GRID_SIZE)
    const endCellY = Math.floor(bbox.y2 / HIT_GRID_SIZE)
    const cellCount = (endCellX - startCellX + 1) * (endCellY - startCellY + 1)

    if (cellCount > HIT_GRID_MAX_CELLS) return null

    const cells: string[] = []
    for (let cy = startCellY; cy <= endCellY; cy++) {
      for (let cx = startCellX; cx <= endCellX; cx++) {
        cells.push(`${cx},${cy}`)
      }
    }
    return cells
  }

  function removeActionRef(list: DrawAction[], action: DrawAction) {
    const idx = list.lastIndexOf(action)
    if (idx !== -1) list.splice(idx, 1)
  }

  function actionHitGridCells(action: DrawAction) {
    // Match resolveActionBbox for text restored from scenes with older cached bounds.
    return getHitGridCells(action.tool === 'text' && action.bbox ? computeTextBbox(action) : action.bbox)
  }

  function insertHitGridAction(list: DrawAction[], action: DrawAction, previousOrder?: number) {
    if (previousOrder === undefined) {
      list.push(action)
      return
    }

    // findActionAt merges buckets and overflow back to front, so both must stay in layer order.
    let low = 0
    let high = list.length
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if ((hitGridOrder.get(list[mid]) ?? 0) < previousOrder) low = mid + 1
      else high = mid
    }
    list.splice(low, 0, action)
  }

  function addActionToHitGrid(action: DrawAction, previousOrder?: number, cells = actionHitGridCells(action)) {
    hitGridCells.set(action, cells)
    hitGridOrder.set(action, previousOrder ?? nextHitGridOrder++)

    if (!cells) {
      insertHitGridAction(hitGridOverflow, action, previousOrder)
      return
    }

    for (let i = 0; i < cells.length; i++) {
      const key = cells[i]
      let bucket = hitGrid.get(key)
      if (!bucket) {
        bucket = []
        hitGrid.set(key, bucket)
      }
      insertHitGridAction(bucket, action, previousOrder)
    }
  }

  function removeActionFromHitGrid(action: DrawAction) {
    const cells = hitGridCells.get(action)
    if (cells === undefined) return

    if (cells === null) {
      removeActionRef(hitGridOverflow, action)
    } else {
      for (let i = 0; i < cells.length; i++) {
        const key = cells[i]
        const bucket = hitGrid.get(key)
        if (!bucket) continue
        removeActionRef(bucket, action)
        if (bucket.length === 0) hitGrid.delete(key)
      }
    }

    hitGridCells.delete(action)
    hitGridOrder.delete(action)
  }

  function appendActionToHitGrid(action: DrawAction) {
    if (hitGridDirty) return
    addActionToHitGrid(action)
  }

  function deleteActionFromHitGrid(action: DrawAction) {
    if (hitGridDirty) return
    removeActionFromHitGrid(action)
  }

  function refreshActionInHitGrid(action: DrawAction, moveToTop = false) {
    if (hitGridDirty) return
    const cells = actionHitGridCells(action)
    const previousOrder = moveToTop ? undefined : hitGridOrder.get(action)
    if (previousOrder !== undefined) {
      const prev = hitGridCells.get(action)
      if (
        prev === cells ||
        (prev && cells && prev.length === cells.length && prev.every((key, i) => key === cells[i]))
      ) {
        return
      }
    }
    removeActionFromHitGrid(action)
    addActionToHitGrid(action, previousOrder, cells)
  }

  function ensureHitGrid() {
    if (!hitGridDirty) return

    clearHitGridState()

    for (let i = 0; i < history.length; i++) {
      addActionToHitGrid(history[i])
    }

    hitGridDirty = false
  }

  function ensureCache(): boolean {
    const canvas = historyCanvasRef.value
    if (!canvas) return false

    if (!cacheCanvas) {
      cacheCanvas = document.createElement('canvas')
      cacheCtx = null
    }

    const dpr = getEffectiveDpr()
    if (!cacheCtx || cacheCanvas.width !== canvas.width || cacheCanvas.height !== canvas.height) {
      if (cacheCanvas.width !== canvas.width) cacheCanvas.width = canvas.width
      if (cacheCanvas.height !== canvas.height) cacheCanvas.height = canvas.height
      cacheCtx = cacheCanvas.getContext('2d')
      cacheValid = false
      cacheAppliedDpr = 0
    }

    if (cacheAppliedDpr !== dpr) {
      cacheAppliedDpr = dpr
      cacheValid = false
    }

    if (!cacheCtx) return false

    cacheCtx.setTransform(dpr, 0, 0, dpr, 0, 0)

    if (!cacheValid) {
      cacheCtx.setTransform(1, 0, 0, 1, 0, 0)
      cacheCtx.clearRect(0, 0, cacheCanvas.width, cacheCanvas.height)
      cacheCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      for (let i = 0; i < history.length; i++) {
        if (draggingSet.has(history[i])) continue
        drawActionOn(cacheCtx, history[i])
      }
      cacheValid = true
      return true
    }
    return false
  }

  function invalidateCache() {
    cacheValid = false
    historyDirty = true
    historyDirtyRect = null
  }

  function resetPreviewDirtyState() {
    prevPreviewDirtyRect = null
    previewCanvasBlank = false
    inkPreviewIncremental = false
    inkPrevTailRect = null
    inkCurTailRect = null
    inkNewlyFrozenRect = null
  }

  function markHistoryAppendDirty(action: DrawAction, cacheRebuilt: boolean) {
    if (cacheRebuilt || (historyDirty && historyDirtyRect === null)) {
      historyDirty = true
      historyDirtyRect = null
      return
    }
    const canvas = historyCanvasRef.value
    const bbox = action.bbox
    if (!canvas || !bbox) {
      historyDirty = true
      historyDirtyRect = null
      return
    }
    const extraPad =
      action.tool === 'arrow'
        ? Math.max(8, action.lineWidth * 2.5)
        : action.tool === 'pen' || action.tool === 'highlighter'
          ? Math.max(8, action.lineWidth * 0.5)
          : 4
    const rect = cssBoundsToPixelRect(
      bbox.x1,
      bbox.y1,
      bbox.x2,
      bbox.y2,
      extraPad,
      getEffectiveDpr(),
      canvas.width,
      canvas.height,
    )
    historyDirty = true
    historyDirtyRect = rect ? unionPixelRect(historyDirtyRect, rect) : null
  }

  function initStrokeCanvas() {
    const canvas = previewCanvasRef.value
    if (!canvas) return
    if (!strokeCanvas) strokeCanvas = document.createElement('canvas')
    // Reassigning width/height reallocates the backing store even when unchanged.
    if (!strokeCtx || strokeCanvas.width !== canvas.width || strokeCanvas.height !== canvas.height) {
      strokeCanvas.width = canvas.width
      strokeCanvas.height = canvas.height
      strokeCtx = strokeCanvas.getContext('2d')
      strokeDirtyRect = null
    }
    clearStrokeCanvas()
  }

  function clearStrokeCanvas() {
    if (strokeCtx && strokeCanvas) {
      strokeCtx.setTransform(1, 0, 0, 1, 0, 0)
      if (strokeDirtyRect) {
        strokeCtx.clearRect(strokeDirtyRect.x, strokeDirtyRect.y, strokeDirtyRect.w, strokeDirtyRect.h)
      } else if (inkHasFrozen) {
        strokeCtx.clearRect(0, 0, strokeCanvas.width, strokeCanvas.height)
      }
    }
    strokeDirtyRect = null
    inkLiveAction = null
    inkLiveKey = ''
    inkChunkStart = 0
    inkSamples = null
    inkHasFrozen = false
    inkTailPath = null
    inkPreviewIncremental = false
    inkPrevTailRect = null
    inkCurTailRect = null
    inkNewlyFrozenRect = null
    inkPreviewDirty = true
  }

  function getInkComposeCtx(): CanvasRenderingContext2D | null {
    if (!strokeCanvas) return null
    if (!inkComposeCanvas) inkComposeCanvas = document.createElement('canvas')
    if (
      !inkComposeCtx ||
      inkComposeCanvas.width !== strokeCanvas.width ||
      inkComposeCanvas.height !== strokeCanvas.height
    ) {
      inkComposeCanvas.width = strokeCanvas.width
      inkComposeCanvas.height = strokeCanvas.height
      inkComposeCtx = inkComposeCanvas.getContext('2d')
    }
    return inkComposeCtx
  }

  function resolveActionBbox(action: DrawAction): DrawAction['bbox'] {
    // Always recompute text bounds so selection frames pick up geometry fixes
    // (cached action.bbox may predate computeTextBbox changes in this session).
    if (action.tool === 'text') return computeTextBbox(action)
    if (action.tool === 'stamp') return action.bbox ?? computeStampBbox(action)
    if (action.bbox) return action.bbox
    const pad = Math.max(20, action.lineWidth / 2 + 10)
    return computeBbox(action, pad)
  }

  function refreshActionGeometry(action: DrawAction) {
    if (action.tool === 'text' && action.textWidth != null) {
      action.bbox = computeTextBbox(action)
    } else if (action.tool === 'stamp') {
      action.bbox = computeStampBbox(action)
    } else {
      const pad = Math.max(20, action.lineWidth / 2 + 10)
      action.bbox = computeBbox(action, pad)
    }
    updateShapeHitCache(action)
  }

  /** Tight world bounds of one action's selection frame (rotation included). */
  function actionSelectionBounds(action: DrawAction): ReshapeBounds | null {
    const local = getActionReshapeBounds(action)
    if (!local) {
      const bbox = resolveActionBbox(action)
      return bbox ? { x0: bbox.x1, y0: bbox.y1, x1: bbox.x2, y1: bbox.y2 } : null
    }
    const rot = getShapeRotation(action)
    if (!rot) return local
    const cx = (local.x0 + local.x1) / 2
    const cy = (local.y0 + local.y1) / 2
    const corners = [
      rotatePointAround({ x: local.x0, y: local.y0 }, cx, cy, rot),
      rotatePointAround({ x: local.x1, y: local.y0 }, cx, cy, rot),
      rotatePointAround({ x: local.x1, y: local.y1 }, cx, cy, rot),
      rotatePointAround({ x: local.x0, y: local.y1 }, cx, cy, rot),
    ]
    let x0 = corners[0].x
    let y0 = corners[0].y
    let x1 = corners[0].x
    let y1 = corners[0].y
    for (let i = 1; i < corners.length; i++) {
      const p = corners[i]
      if (p.x < x0) x0 = p.x
      if (p.y < y0) y0 = p.y
      if (p.x > x1) x1 = p.x
      if (p.y > y1) y1 = p.y
    }
    return { x0, y0, x1, y1 }
  }

  /** Union of the selected actions' world bounds — the multi-select frame. */
  function getSelectionGroupBounds(): ReshapeBounds | null {
    const boxes: Array<ReshapeBounds | null> = []
    for (const action of selectedActions.value) {
      boxes.push(actionSelectionBounds(action))
    }
    return unionReshapeBounds(boxes)
  }

  /** True when a multi-selection is active and the point lies inside its group frame. */
  function isPointInsideSelectionGroup(p: Point): boolean {
    if (selectedActions.value.length < 2) return false
    // Cheap reject with cached world AABBs (a padded superset of the tight frame).
    // Computing the exact frame walks every ink point; hovering far outside it must not.
    let hitX0 = Infinity
    let hitY0 = Infinity
    let hitX1 = -Infinity
    let hitY1 = -Infinity
    for (const action of selectedActions.value) {
      const bbox = resolveActionBbox(action)
      if (!bbox) continue
      if (bbox.x1 < hitX0) hitX0 = bbox.x1
      if (bbox.y1 < hitY0) hitY0 = bbox.y1
      if (bbox.x2 > hitX1) hitX1 = bbox.x2
      if (bbox.y2 > hitY1) hitY1 = bbox.y2
    }
    if (p.x < hitX0 || p.x > hitX1 || p.y < hitY0 || p.y > hitY1) return false
    const bounds = getSelectionGroupBounds()
    if (!bounds) return false
    return p.x >= bounds.x0 && p.x <= bounds.x1 && p.y >= bounds.y0 && p.y <= bounds.y1
  }

  /** Dashed (or hovered) frame for one action, following its own rotation. */
  function strokeActionSelectionFrame(ctx: CanvasRenderingContext2D, action: DrawAction, ox: number, oy: number) {
    // Corner handles sit on geometric bounds. The dashed frame must share that
    // box so its stroke runs through the handle centers. The padded hit bbox is
    // for picking only and would leave the frame outside the four handles.
    const localBounds = selectionFrameBounds(action)
    if (localBounds) {
      const rot = getShapeRotation(action)
      const cx = (localBounds.x0 + localBounds.x1) / 2
      const cy = (localBounds.y0 + localBounds.y1) / 2
      ctx.save()
      ctx.translate(cx + ox, cy + oy)
      if (rot !== 0) ctx.rotate(rot)
      ctx.translate(-cx, -cy)
      ctx.strokeRect(localBounds.x0, localBounds.y0, localBounds.x1 - localBounds.x0, localBounds.y1 - localBounds.y0)
      ctx.restore()
      return
    }
    const bbox = resolveActionBbox(action)
    if (!bbox) return
    ctx.strokeRect(bbox.x1 + ox, bbox.y1 + oy, bbox.x2 - bbox.x1, bbox.y2 - bbox.y1)
  }

  function drawReshapeHandleSet(
    ctx: CanvasRenderingContext2D,
    handles: ReshapeHandle[],
    ox: number,
    oy: number,
    stemFrom: Point | null,
  ) {
    const half = RESHAPE_HANDLE_HALF
    ctx.setLineDash([])
    ctx.lineWidth = 1
    const rotateHandle = handles.find((h) => h.id === 'rotate')
    if (stemFrom && rotateHandle) {
      ctx.beginPath()
      ctx.strokeStyle = 'rgba(0, 122, 255, 0.75)'
      ctx.moveTo(stemFrom.x + ox, stemFrom.y + oy)
      ctx.lineTo(rotateHandle.x + ox, rotateHandle.y + oy)
      ctx.stroke()
    }
    for (const h of handles) {
      const hx = h.x + ox
      const hy = h.y + oy
      ctx.fillStyle = 'rgba(255, 255, 255, 0.95)'
      ctx.strokeStyle = 'rgba(0, 122, 255, 0.95)'
      if (h.id === 'rotate' || h.id === 'bend') {
        // Circular bend handle distinguishes "drag the curve" from endpoint squares.
        const r = h.id === 'rotate' ? half + 1.5 : half + 0.5
        ctx.beginPath()
        ctx.arc(hx, hy, r, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      } else {
        ctx.fillRect(hx - half, hy - half, half * 2, half * 2)
        ctx.strokeRect(hx - half, hy - half, half * 2, half * 2)
      }
    }
  }

  function drawSelectionOverlay(ctx: CanvasRenderingContext2D) {
    const selected = selectedActions.value
    const marquee = marqueeRect.value
    const rectHits = marqueeHits.value
    const lasso = lassoPath.value
    const liveHits = lassoHits.value
    if (selected.length === 0 && !marquee && !lasso && liveHits.length === 0) return

    const dx = draggingSet.size > 0 && !reshapingAction ? dragOffsetX : 0
    const dy = draggingSet.size > 0 && !reshapingAction ? dragOffsetY : 0
    const multi = selected.length > 1

    ctx.save()
    ctx.lineWidth = 1.5
    ctx.setLineDash([6, 4])
    ctx.strokeStyle = 'rgba(0, 122, 255, 0.95)'

    // A multi-selection is represented by its group frame only. Drawing every
    // member's frame as well turns into noise and competes with the group handles.
    if (!multi) {
      for (const action of selected) {
        const ox = draggingSet.has(action) && !reshapingAction ? dx : 0
        const oy = draggingSet.has(action) && !reshapingAction ? dy : 0
        strokeActionSelectionFrame(ctx, action, ox, oy)
      }
    }

    if (multi) {
      const ox = draggingSet.size > 0 && !reshapingAction ? dx : 0
      const oy = draggingSet.size > 0 && !reshapingAction ? dy : 0
      // Scattered selections: reveal the member under the pointer with a light,
      // non-persistent frame so the group box cannot imply the wrong items.
      if (
        !groupReshaping &&
        hoveredSelectionAction &&
        selected.includes(hoveredSelectionAction) &&
        history.indexOf(hoveredSelectionAction) !== -1
      ) {
        ctx.save()
        ctx.setLineDash([4, 3])
        ctx.lineWidth = 1
        ctx.strokeStyle = 'rgba(0, 122, 255, 0.55)'
        strokeActionSelectionFrame(ctx, hoveredSelectionAction, ox, oy)
        ctx.restore()
      }
      // Multi-selection frame: scale / rotate the whole group from one box.
      const bounds = getSelectionGroupBounds()
      if (bounds) {
        ctx.strokeRect(bounds.x0 + ox, bounds.y0 + oy, bounds.x1 - bounds.x0, bounds.y1 - bounds.y0)
        const topMid = { x: (bounds.x0 + bounds.x1) / 2, y: bounds.y0 }
        drawReshapeHandleSet(ctx, getGroupReshapeHandles(bounds), ox, oy, topMid)
      }
    } else if (selected.length === 1 && isReshapeableTool(selected[0].tool)) {
      const action = selected[0]
      const ox = draggingSet.has(action) && !reshapingAction ? dx : 0
      const oy = draggingSet.has(action) && !reshapingAction ? dy : 0
      const handles = getReshapeHandles(action)
      const bounds = getActionReshapeBounds(action)
      let stemFrom: Point | null = null
      if (bounds) {
        const rot = getShapeRotation(action)
        const cx = (bounds.x0 + bounds.x1) / 2
        const cy = (bounds.y0 + bounds.y1) / 2
        stemFrom = rotatePointAround({ x: cx, y: bounds.y0 }, cx, cy, rot)
      }
      drawReshapeHandleSet(ctx, handles, ox, oy, stemFrom)
    }

    if (marquee) {
      const r = normalizeSelectionRect(marquee)
      const w = r.x2 - r.x1
      const h = r.y2 - r.y1
      ctx.setLineDash([4, 3])
      ctx.fillStyle = 'rgba(0, 122, 255, 0.12)'
      ctx.fillRect(r.x1, r.y1, w, h)

      // Rectangle marquee preview: the same light frame the pointer reveals on a selected
      // member after release, so strokes highlight as the box passes over them.
      // Selected members in an additive gesture already have a frame.
      if (rectHits.length > 0) {
        const previewHits = rectHits.filter((action) => !selected.includes(action))
        if (previewHits.length > 0) {
          ctx.save()
          ctx.setLineDash([4, 3])
          ctx.lineWidth = 1
          ctx.strokeStyle = 'rgba(0, 122, 255, 0.55)'
          for (const action of previewHits) strokeActionSelectionFrame(ctx, action, 0, 0)
          ctx.restore()
        }
      }

      ctx.setLineDash([4, 3])
      ctx.strokeStyle = 'rgba(0, 122, 255, 0.85)'
      ctx.strokeRect(r.x1, r.y1, w, h)
    }

    if (liveHits.length > 0) {
      // Ink-hugging preview: a blue halo around each hit action's visible ink. Falls back
      // to a soft solid frame for very large strokes when the bitmap budget is exhausted.
      const selectedSet = selected.length ? new Set(selected) : null
      const previewHits = selectedSet ? liveHits.filter((action) => !selectedSet.has(action)) : liveHits
      if (previewHits.length > 0) {
        ctx.save()
        const fallback: DrawAction[] = []
        for (const action of previewHits) {
          const glow = getLassoHitGlow(action)
          if (glow) ctx.drawImage(glow.canvas, glow.x, glow.y, glow.w, glow.h)
          else fallback.push(action)
        }
        if (fallback.length > 0) {
          ctx.setLineDash([])
          ctx.lineWidth = 4
          ctx.strokeStyle = 'rgba(0, 122, 255, 0.14)'
          for (const action of fallback) strokeActionSelectionFrame(ctx, action, 0, 0)
          ctx.lineWidth = 1
          ctx.strokeStyle = 'rgba(0, 122, 255, 0.5)'
          for (const action of fallback) strokeActionSelectionFrame(ctx, action, 0, 0)
        }
        ctx.restore()
      }
    }

    if (lasso && lasso.length > 1) {
      // Open, dotted trail like a pen loop: never close or fill the area while dragging,
      // so the gesture ends cleanly at the pointer instead of snapping a chord back home.
      ctx.beginPath()
      ctx.moveTo(lasso[0].x, lasso[0].y)
      for (let i = 1; i < lasso.length; i++) ctx.lineTo(lasso[i].x, lasso[i].y)
      ctx.setLineDash([0.01, 9])
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.lineWidth = 3.5
      ctx.strokeStyle = 'rgba(0, 122, 255, 0.9)'
      ctx.stroke()
    }

    ctx.restore()
  }

  /** Handle under point for the current single selection (Select tool). */
  function findReshapeHandleAt(p: Point): ReshapeHandle | null {
    if (selectedActions.value.length !== 1) return null
    const action = selectedActions.value[0]
    if (!isReshapeableTool(action.tool)) return null
    if (history.indexOf(action) === -1) return null
    return hitTestReshapeHandle(action, p)
  }

  /** Handle on the multi-selection frame (corners scale, top handle rotates). */
  function findGroupReshapeHandleAt(p: Point): ReshapeHandle | null {
    if (selectedActions.value.length < 2) return null
    const bounds = getSelectionGroupBounds()
    if (!bounds) return null
    return hitTestGroupReshapeHandle(bounds, p)
  }

  function clearSelection() {
    hoveredSelectionAction = null
    if (selectedActions.value.length === 0 && marqueeRect.value == null && lassoPath.value == null) return
    selectedActions.value = []
    marqueeRect.value = null
    marqueeHits.value = []
    lassoPath.value = null
    lassoHits.value = []
    clearLassoGlowCache()
    previewDirty = true
    scheduleRender()
  }

  function setSelection(actions: DrawAction[]) {
    if (actions.length) ensureHistoryIndex()
    const unique: DrawAction[] = []
    const seen = new Set<DrawAction>()
    for (const a of actions) {
      if (seen.has(a) || liveHistoryIndex(a) === -1) continue
      seen.add(a)
      unique.push(a)
    }
    hoveredSelectionAction = null
    selectedActions.value = unique
    previewDirty = true
    scheduleRender()
  }

  /**
   * Record a pure selection change (typically clicking blank to deselect) so Ctrl+Z
   * can restore the previous selection without touching the drawing.
   */
  function pushSelectionUndo(before: DrawAction[]) {
    const after = [...selectedActions.value]
    if (before.length === after.length && before.every((action, i) => action === after[i])) return
    undoStack.push({ type: 'selection', before: [...before], after })
    redoStack.length = 0
    markHistoryStacksChanged()
  }

  /**
   * Track the action under the pointer so a multi-selection can reveal one member's
   * frame without painting every member all the time.
   */
  function setSelectionHover(action: DrawAction | null) {
    if (hoveredSelectionAction === action) return
    hoveredSelectionAction = action
    previewDirty = true
    scheduleRender()
  }

  /**
   * Select every annotation on the canvas (Ctrl/⌘+A).
   * Returns how many actions are selected — 0 means there is nothing to select.
   */
  function selectAll(): number {
    if (isDrawing.value) return 0
    marqueeRect.value = null
    marqueeHits.value = []
    lassoPath.value = null
    lassoHits.value = []
    clearLassoGlowCache()
    // History already holds unique action refs; Set only guards against accidental duplicates.
    const all = [...new Set(history)]
    selectedActions.value = all
    previewDirty = true
    scheduleRender()
    return all.length
  }

  /** True when every annotation on the canvas is selected (and history is non-empty). */
  function areAllActionsSelected(): boolean {
    const all = new Set(history)
    if (all.size === 0 || selectedActions.value.length !== all.size) return false
    const selected = new Set(selectedActions.value)
    return selected.size === all.size && [...all].every((action) => selected.has(action))
  }

  /**
   * Toggle select-all: select every annotation, or clear the selection when
   * everything is already selected (kept for programmatic/test callers).
   */
  function toggleSelectAll(): { count: number; cleared: boolean } {
    if (isDrawing.value) return { count: selectedActions.value.length, cleared: false }
    if (areAllActionsSelected()) {
      clearSelection()
      return { count: 0, cleared: true }
    }
    return { count: selectAll(), cleared: false }
  }

  function toggleInSelection(action: DrawAction) {
    if (history.indexOf(action) === -1) return
    const cur = selectedActions.value
    const idx = cur.indexOf(action)
    selectedActions.value = idx === -1 ? [...cur, action] : cur.filter((a) => a !== action)
    previewDirty = true
    scheduleRender()
  }

  function isActionSelected(action: DrawAction): boolean {
    return selectedActions.value.includes(action)
  }

  /** True if point lies inside a selected action's bbox (for drag-from-selection-frame). */
  function findSelectedActionAt(p: Point): DrawAction | null {
    if (selectedActions.value.length === 0) return null
    ensureHistoryIndex()
    let best: DrawAction | null = null
    let bestIdx = -1
    for (const action of selectedActions.value) {
      const idx = liveHistoryIndex(action)
      if (idx <= bestIdx) continue
      const bbox = resolveActionBbox(action)
      if (!bbox) continue
      if (p.x < bbox.x1 || p.x > bbox.x2 || p.y < bbox.y1 || p.y > bbox.y2) continue
      bestIdx = idx
      best = action
    }
    return best
  }

  function setMarqueeRect(rect: SelectionRect | null) {
    marqueeRect.value = rect
    if (rect) {
      const r = normalizeSelectionRect(rect)
      // Match the overlay's 5px click-vs-drag threshold so a plain click never flashes
      // preview frames for whatever happens to sit under the press point.
      const dragged = Math.hypot(r.x2 - r.x1, r.y2 - r.y1) > 5
      marqueeHits.value = dragged ? findActionsInRect(r) : []
    } else {
      marqueeHits.value = []
    }
    previewDirty = true
    scheduleRender()
  }

  function setLassoPath(points: readonly Point[] | null) {
    if (!points) clearLassoGlowCache()
    // DrawingOverlay appends to one array per gesture and replaces it on release/cancel.
    // Share it with the renderer without copying the entire trail on each pointer event.
    if (points && points === lassoPath.value) triggerRef(lassoPath)
    else lassoPath.value = points
    previewDirty = true
    scheduleRender()
  }

  /** Preview which actions the in-progress lasso would select. */
  function setLassoHits(actions: DrawAction[]) {
    if (lassoHits.value.length === 0 && actions.length === 0) return
    lassoHits.value = actions
    previewDirty = true
    scheduleRender()
  }

  function clearLassoGlowCache() {
    if (lassoGlowCache.size === 0) return
    lassoGlowCache.clear()
    lassoGlowPixels = 0
  }

  /**
   * Solid mask of the action's visible ink, erased parts included, painted white at
   * full opacity. Text, stamps and translucent highlighter all reduce to their
   * silhouette, so the halo hugs the real shape instead of a bounding box.
   */
  function lassoGlowMask(action: DrawAction, bbox: NonNullable<DrawAction['bbox']>): DrawAction {
    const filled = (action.fill ?? 0) > 0
    return {
      ...action,
      color: '#FFFFFF',
      opacity: 1,
      // A translucent fill must still make an opaque silhouette for the mask.
      ...(filled ? { fill: 1 } : {}),
      bbox,
    }
  }

  /** Build (or reuse) the blue halo bitmap for one lasso hit. */
  function getLassoHitGlow(action: DrawAction): LassoGlow | null {
    const cached = lassoGlowCache.get(action)
    if (cached) return cached

    const bbox = resolveActionBbox(action)
    if (!bbox) return null
    const w = bbox.x2 - bbox.x1
    const h = bbox.y2 - bbox.y1
    if (!(w > 0) || !(h > 0)) return null

    const cssW = w + LASSO_GLOW_PAD * 2
    const cssH = h + LASSO_GLOW_PAD * 2
    const dpr = getEffectiveDpr()
    const scale = Math.min(
      dpr,
      LASSO_GLOW_MAX_DIM / cssW,
      LASSO_GLOW_MAX_DIM / cssH,
      Math.sqrt(LASSO_GLOW_MAX_PIXELS / (cssW * cssH)),
    )
    // Very large actions would produce a blurry, clipped halo; the soft-frame fallback
    // is cleaner than allocating a tiny bitmap stretched over a huge box.
    if (!Number.isFinite(scale) || scale < 0.15) return null
    const pw = Math.max(1, Math.ceil(cssW * scale))
    const ph = Math.max(1, Math.ceil(cssH * scale))
    if (lassoGlowPixels + pw * ph > LASSO_GLOW_CACHE_PIXELS) return null

    const mask = document.createElement('canvas')
    mask.width = pw
    mask.height = ph
    const maskCtx = mask.getContext('2d')
    if (!maskCtx) return null
    maskCtx.setTransform(scale, 0, 0, scale, 0, 0)
    maskCtx.translate(-(bbox.x1 - LASSO_GLOW_PAD), -(bbox.y1 - LASSO_GLOW_PAD))
    drawActionOn(maskCtx, lassoGlowMask(action, bbox))

    const glow = document.createElement('canvas')
    glow.width = pw
    glow.height = ph
    const glowCtx = glow.getContext('2d')
    if (!glowCtx) return null
    glowCtx.save()
    // Crisp inner line + wider soft bloom, then cut the ink core back out so the
    // original stroke keeps its own color and only the surrounding halo is added.
    glowCtx.shadowColor = 'rgba(0, 122, 255, 1)'
    glowCtx.shadowBlur = Math.max(1, 4.5 * scale)
    glowCtx.drawImage(mask, 0, 0)
    glowCtx.shadowColor = 'rgba(0, 122, 255, 0.72)'
    glowCtx.shadowBlur = Math.max(2, 14 * scale)
    glowCtx.drawImage(mask, 0, 0)
    glowCtx.shadowColor = 'transparent'
    glowCtx.shadowBlur = 0
    glowCtx.globalCompositeOperation = 'destination-out'
    glowCtx.drawImage(mask, 0, 0)
    glowCtx.restore()

    const entry: LassoGlow = {
      canvas: glow,
      x: bbox.x1 - LASSO_GLOW_PAD,
      y: bbox.y1 - LASSO_GLOW_PAD,
      w: cssW,
      h: cssH,
    }
    lassoGlowCache.set(action, entry)
    lassoGlowPixels += pw * ph
    return entry
  }

  /** Current select shape; mirrored to the toolbar so the button can show the lasso icon. */
  function setSelectionMode(mode: SelectionMode) {
    if (selectionMode.value === mode) return
    selectionMode.value = mode
  }

  /** Toggle rect ↔ lasso and return the new mode (V / toolbar re-click). */
  function cycleSelectionMode(): SelectionMode {
    const next: SelectionMode = selectionMode.value === 'rect' ? 'lasso' : 'rect'
    selectionMode.value = next
    return next
  }

  /**
   * Actions enclosed by a rectangular marquee (≥ 80% of arc length for strokes /
   * outlines, ≥ 60% of area for filled shapes, text, and stamps), matching lasso
   * selection so boxing an inner shape leaves long crossing strokes and background
   * blocks untouched.
   */
  function findActionsInRect(rect: SelectionRect): DrawAction[] {
    const r = normalizeSelectionRect(rect)
    const hits: DrawAction[] = []
    for (const action of history) {
      const bbox = resolveActionBbox(action)
      if (!bbox) continue
      if (actionSelectedByRect(action, r, bbox)) hits.push(action)
    }
    return hits
  }

  /** Use the existing grid for local scans. Large or crowded regions are cheaper to scan in order. */
  function lassoCandidates(bounds: NonNullable<DrawAction['bbox']>): Set<DrawAction> | null {
    if (draggingSet.size || history.length < LASSO_GRID_MIN_ACTIONS) return null
    const cells = getHitGridCells(bounds)
    if (!cells) return null
    ensureHitGrid()
    let count = hitGridOverflow.length
    if (count >= history.length / 2) return null
    const buckets: DrawAction[][] = []
    for (const key of cells) {
      const bucket = hitGrid.get(key)
      if (!bucket) continue
      count += bucket.length
      if (count >= history.length / 2) return null
      buckets.push(bucket)
    }
    const candidates = new Set(hitGridOverflow)
    for (const bucket of buckets) {
      for (const action of bucket) candidates.add(action)
    }
    return candidates
  }

  /**
   * Actions enclosed by a free-form lasso outline (≥ 80% of arc length for strokes /
   * outlines, ≥ 60% of area for filled shapes, text, and stamps), so circling an inner
   * shape leaves long crossing strokes and background blocks untouched.
   */
  function findActionsInLasso(points: readonly Point[]): DrawAction[] {
    const lasso = prepareLassoPolygon(points)
    if (!lasso) return []
    const bounds = { x1: lasso.minX, y1: lasso.minY, x2: lasso.maxX, y2: lasso.maxY }
    const candidates = lassoCandidates(bounds)
    const hits: DrawAction[] = []
    for (const action of candidates ?? history) {
      const bbox = resolveActionBbox(action)
      if (!bbox || !bboxesIntersect(bbox, bounds)) continue
      if (actionSelectedByLasso(action, lasso, bbox)) hits.push(action)
    }
    if (candidates && hits.length > 1) {
      ensureHistoryIndex()
      hits.sort((a, b) => liveHistoryIndex(a) - liveHistoryIndex(b))
    }
    return hits
  }

  function pruneSelection(removed: Iterable<DrawAction>) {
    const drop = removed instanceof Set ? removed : new Set(removed)
    if (drop.size === 0) return
    if (hoveredSelectionAction && drop.has(hoveredSelectionAction)) hoveredSelectionAction = null
    const next = selectedActions.value.filter((a) => !drop.has(a))
    if (next.length !== selectedActions.value.length) {
      selectedActions.value = next
      previewDirty = true
    }
  }

  function removeSelected() {
    const selected = selectedActions.value
    if (selected.length === 0) return
    hoveredSelectionAction = null

    const removed: { action: DrawAction; index: number }[] = []
    for (const action of selected) {
      const idx = history.indexOf(action)
      if (idx !== -1) removed.push({ action, index: idx })
    }
    if (removed.length === 0) {
      selectedActions.value = []
      marqueeRect.value = null
      marqueeHits.value = []
      lassoPath.value = null
      lassoHits.value = []
      clearLassoGlowCache()
      previewDirty = true
      flushRender()
      return
    }

    // High→low splice keeps original indices valid for each removal and for undo.
    removed.sort((a, b) => b.index - a.index)
    for (const item of removed) {
      history.splice(item.index, 1)
      deleteActionFromHitGrid(item.action)
    }
    historyIndexDirty = true
    selectedActions.value = []
    marqueeRect.value = null
    marqueeHits.value = []
    lassoPath.value = null
    lassoHits.value = []
    clearLassoGlowCache()
    undoStack.push({ type: 'removeBatch', removed: [...removed] })
    redoStack.length = 0
    invalidateCache()
    previewDirty = true
    markHistoryStacksChanged()
    flushRender()
  }

  /**
   * Copy the current selection into the internal vector clipboard (Mod+C).
   * Returns how many actions were copied — 0 means nothing was selected, so the
   * caller can fall back to copying the rendered screen / whiteboard bitmap.
   */
  function copySelection(): number {
    const selected = selectedActions.value.filter((action) => history.indexOf(action) !== -1)
    if (selected.length === 0) return 0
    // Keep z-order so the pasted group stacks exactly like the original.
    const ordered = [...selected].sort((a, b) => history.indexOf(a) - history.indexOf(b))
    copiedActions = ordered.map((action) => cloneActionWithOffset(action, 0, 0))
    pasteCascade = 0
    return copiedActions.length
  }

  function hasCopiedActions(): boolean {
    return copiedActions.length > 0
  }

  /**
   * Paste the copied actions as 1:1 clones cascaded below-right of the originals,
   * then select them so they can be dragged straight away. The whole paste is a
   * single undo step.
   */
  function pasteClipboard(): number {
    if (copiedActions.length === 0 || isDrawing.value) return 0

    pasteCascade += 1
    const offset = PASTE_CASCADE_OFFSET_PX * pasteCascade
    const pasted: DrawAction[] = []
    const items: { action: DrawAction; index: number }[] = []

    for (const source of copiedActions) {
      const action = cloneActionWithOffset(source, offset, offset)
      refreshActionGeometry(action)
      history.push(action)
      appendActionToHitGrid(action)
      pasted.push(action)
      items.push({ action, index: history.length - 1 })
    }

    historyIndexDirty = true
    undoStack.push({ type: 'paste', items })
    redoStack.length = 0
    setSelection(pasted)
    markHistoryStacksChanged()
    // A pasted block now covers a different region than the one it sampled.
    resampleMosaicAfterMove(pasted)
    invalidateCache()
    previewDirty = true
    flushRender()
    return pasted.length
  }

  function isInkTool(tool: Tool): boolean {
    return tool === 'pen' || tool === 'highlighter'
  }

  /**
   * Bring the live ink preview up to date: freeze settled chunks into strokeCanvas
   * and rebuild the tail path. Raw samples are stored, so smoothing happens here
   * (per chunk) and the tip stays on the pointer. Width / DPR changes restart from
   * the first sample.
   */
  function bakeIncrementalStroke(action: DrawAction) {
    if (!strokeCtx || !strokeCanvas) return
    if (!isInkTool(action.tool)) return
    const pts = action.points
    if (pts.length === 0) return

    const dpr = getEffectiveDpr()
    const taperFlag = isInkTaperEnabled() ? 1 : 0
    const key = `${action.color}|${action.lineWidth}|${action.pointerType ?? ''}|${taperFlag}|${dpr}|${strokeCanvas.width}x${strokeCanvas.height}`
    if (action !== inkLiveAction || key !== inkLiveKey || inkChunkStart > pts.length) {
      clearStrokeCanvas()
      inkLiveAction = action
      inkLiveKey = key
    }

    // Every slice must sit on the same EMA phase as the final `buildInkPath`, else the
    // frozen chunks stick out and the stroke visibly re-renders on pointer up.
    const cache = (inkSamples ??= new SweptSampleCache(
      action.lineWidth,
      SWEPT_STYLE,
      action.pointerType,
      brushProfileFor(action.tool, action.lockedLine === true),
    ))
    cache.sync(pts)
    const taper = taperStyleFor(action.tool, action.lockedLine === true)
    // The ramp length comes from the whole stroke, so the live tail tapers exactly like
    // the committed path. Only the lifted tip gets a 锋: a frozen chunk's end is covered
    // by the live tail, and a ramp there would leave an unpainted notch mid-stroke.
    const strokeLength = cache.length(pts)
    const pathFor = (from: number, to: number): { path: Path2D; rect: PixelRect | null } => {
      const nodes = cache.nodes(pts, from, to)
      const pruned = pruneNodes(nodes, SWEPT_STYLE)
      const tapered = taperNodes(pruned, action.lineWidth, strokeLength, taper, {
        taperStart: from === 0,
        taperEnd: to === pts.length - 1,
        metrics: taperMetrics(nodes),
      })
      return {
        path: buildSweptPath(tapered),
        rect: stylusNodesPixelRect(tapered, dpr, strokeCanvas!.width, strokeCanvas!.height),
      }
    }

    if (pts.length === 1) {
      // A tap uses the same pressure-aware radius as the committed path
      // (`drawActionDirect`), so the dot does not jump on pointer up.
      const radius = dotRadius(pts[0], action.lineWidth, SWEPT_STYLE, action.pointerType)
      const path = new Path2D()
      path.arc(pts[0].x, pts[0].y, radius, 0, Math.PI * 2)
      inkTailPath = path
      inkCurTailRect = cssBoundsToPixelRect(
        pts[0].x - radius,
        pts[0].y - radius,
        pts[0].x + radius,
        pts[0].y + radius,
        4,
        dpr,
        strokeCanvas.width,
        strokeCanvas.height,
      )
      inkPreviewDirty = false
      return
    }

    let plan = planSweptFreeze(pts.length, inkChunkStart)
    if (plan) {
      strokeCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
      strokeCtx.globalCompositeOperation = 'source-over'
      strokeCtx.globalAlpha = 1
      strokeCtx.fillStyle = action.color
    }
    while (plan) {
      const chunk = pathFor(inkChunkStart, plan.end)
      strokeCtx.fill(chunk.path)
      inkHasFrozen = true
      strokeDirtyRect = unionPixelRect(strokeDirtyRect, chunk.rect)
      inkNewlyFrozenRect = unionPixelRect(inkNewlyFrozenRect, chunk.rect)
      inkChunkStart = plan.nextStart
      plan = planSweptFreeze(pts.length, inkChunkStart)
    }

    const tail = pathFor(inkChunkStart, pts.length - 1)
    inkTailPath = tail.path
    inkCurTailRect = tail.rect
    inkPreviewDirty = false
  }

  /** Frozen chunks + live tail. Overlaps are composited at full alpha so opacity stays uniform. */
  function drawLiveInk(ctx: CanvasRenderingContext2D, action: DrawAction, dpr: number) {
    if (!strokeCanvas || !inkTailPath) return
    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    if (action.opacity >= 1 || !inkHasFrozen) {
      if (inkHasFrozen) {
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.globalAlpha = 1
        ctx.drawImage(strokeCanvas, 0, 0)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.globalAlpha = action.opacity
      ctx.fillStyle = action.color
      ctx.fill(inkTailPath)
    } else {
      const compose = getInkComposeCtx()
      if (compose && inkComposeCanvas) {
        compose.setTransform(1, 0, 0, 1, 0, 0)
        compose.globalCompositeOperation = 'source-over'
        compose.globalAlpha = 1
        compose.clearRect(0, 0, inkComposeCanvas.width, inkComposeCanvas.height)
        compose.drawImage(strokeCanvas, 0, 0)
        compose.setTransform(dpr, 0, 0, dpr, 0, 0)
        compose.fillStyle = action.color
        compose.fill(inkTailPath)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.globalAlpha = action.opacity
        ctx.drawImage(inkComposeCanvas, 0, 0)
      }
    }
    ctx.restore()
  }

  /** Dirty-rect version of `drawLiveInk`: only clears and composites the changed pixels. */
  function drawLiveInkInRect(ctx: CanvasRenderingContext2D, action: DrawAction, dpr: number, dirty: PixelRect) {
    if (!strokeCanvas || !inkTailPath) return
    ctx.save()
    ctx.globalCompositeOperation = 'source-over'
    if (action.opacity >= 1 || !inkHasFrozen) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(dirty.x, dirty.y, dirty.w, dirty.h)
      if (inkHasFrozen) {
        ctx.globalAlpha = 1
        ctx.drawImage(strokeCanvas, dirty.x, dirty.y, dirty.w, dirty.h, dirty.x, dirty.y, dirty.w, dirty.h)
      }
      ctx.beginPath()
      ctx.rect(dirty.x, dirty.y, dirty.w, dirty.h)
      ctx.clip()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.globalAlpha = action.opacity
      ctx.fillStyle = action.color
      ctx.fill(inkTailPath)
    } else {
      const compose = getInkComposeCtx()
      if (compose && inkComposeCanvas) {
        compose.save()
        compose.setTransform(1, 0, 0, 1, 0, 0)
        compose.globalCompositeOperation = 'source-over'
        compose.globalAlpha = 1
        compose.clearRect(dirty.x, dirty.y, dirty.w, dirty.h)
        compose.drawImage(strokeCanvas, dirty.x, dirty.y, dirty.w, dirty.h, dirty.x, dirty.y, dirty.w, dirty.h)
        compose.beginPath()
        compose.rect(dirty.x, dirty.y, dirty.w, dirty.h)
        compose.clip()
        compose.setTransform(dpr, 0, 0, dpr, 0, 0)
        compose.fillStyle = action.color
        compose.fill(inkTailPath)
        compose.restore()

        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(dirty.x, dirty.y, dirty.w, dirty.h)
        ctx.globalAlpha = action.opacity
        ctx.drawImage(inkComposeCanvas, dirty.x, dirty.y, dirty.w, dirty.h, dirty.x, dirty.y, dirty.w, dirty.h)
      }
    }
    ctx.restore()
  }

  function releaseOffscreenCanvases() {
    releaseLaserWritingCache()
    releaseCanvas(strokeCanvas)
    strokeCanvas = null
    strokeCtx = null
    strokeDirtyRect = null
    releaseCanvas(inkComposeCanvas)
    inkComposeCanvas = null
    inkComposeCtx = null
    releaseCanvas(dragCanvas)
    dragCanvas = null
    dragCtx = null
    releaseCanvas(tempCanvas)
    tempCanvas = null
    tempCtx = null
    releaseCanvas(cacheCanvas)
    cacheCanvas = null
    cacheCtx = null
    cacheValid = false
    cacheAppliedDpr = 0
  }

  function renderHistoryFrame() {
    const ctx = getHistoryCtx()
    const canvas = historyCanvasRef.value
    if (!ctx || !canvas) return

    if (history.length === 0 && !cacheCanvas) {
      ctx.save()
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.restore()
      historyDirty = false
      historyDirtyRect = null
      return
    }

    const rebuilt = ensureCache()
    const action = currentAction.value
    const strokeErasing = !!(
      action &&
      action.tool === 'eraser' &&
      eraserMode.value === 'stroke' &&
      action.points.length > 0
    )

    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const dirty = !rebuilt && !strokeErasing ? historyDirtyRect : null
    if (dirty && cacheCanvas) {
      ctx.clearRect(dirty.x, dirty.y, dirty.w, dirty.h)
      ctx.drawImage(cacheCanvas, dirty.x, dirty.y, dirty.w, dirty.h, dirty.x, dirty.y, dirty.w, dirty.h)
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      if (cacheCanvas) ctx.drawImage(cacheCanvas, 0, 0)
    }

    if (strokeErasing && action) {
      const dpr = getEffectiveDpr()
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawActionDirect(ctx, action, pathCache)
    }

    ctx.restore()
    historyDirty = false
    historyDirtyRect = null
  }

  function renderPreviewFrame() {
    const ctx = getPreviewCtx()
    const canvas = previewCanvasRef.value
    if (!ctx || !canvas) return

    const action = currentAction.value
    const preview = previewAction.value
    const dpr = getEffectiveDpr()
    const hasSelectionOverlay =
      selectedActions.value.length > 0 ||
      marqueeRect.value != null ||
      lassoPath.value != null ||
      lassoHits.value.length > 0
    const simplePreview = !preview && laserStrokes.length === 0 && !hasSelectionOverlay

    // Fast path: nothing left to show on previewCanvas — clear only the previous dirty rect.
    if (simplePreview && (!action || action.tool === 'eraser')) {
      if (!previewCanvasBlank) {
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        if (prevPreviewDirtyRect) {
          ctx.clearRect(prevPreviewDirtyRect.x, prevPreviewDirtyRect.y, prevPreviewDirtyRect.w, prevPreviewDirtyRect.h)
        } else {
          ctx.clearRect(0, 0, canvas.width, canvas.height)
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        ctx.restore()
        previewCanvasBlank = true
      }
      prevPreviewDirtyRect = null
      inkPreviewIncremental = false
      inkPrevTailRect = null
      inkNewlyFrozenRect = null
      previewDirty = false
      return
    }

    // Fast path: live solid pen / highlighter ink — clear and composite only the moving tip region.
    if (simplePreview && action && isInkTool(action.tool) && strokeCanvas && !isNonSolidDashStyle(action.dashStyle)) {
      if (inkPreviewDirty) bakeIncrementalStroke(action)

      if (!inkHasFrozen) {
        if (!previewCanvasBlank && prevPreviewDirtyRect === null) {
          ctx.save()
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          ctx.restore()
          previewCanvasBlank = true
        }
        const dirty = unionPixelRect(previewCanvasBlank ? null : prevPreviewDirtyRect, inkCurTailRect)
        if (dirty) drawLiveInkInRect(ctx, action, dpr, dirty)
        prevPreviewDirtyRect = inkCurTailRect
        previewCanvasBlank = inkCurTailRect === null
        inkPrevTailRect = inkCurTailRect
        inkNewlyFrozenRect = null
        inkPreviewIncremental = false
      } else if (inkPreviewIncremental) {
        const dirty = unionPixelRect(unionPixelRect(inkPrevTailRect, inkCurTailRect), inkNewlyFrozenRect)
        if (dirty) drawLiveInkInRect(ctx, action, dpr, dirty)
        prevPreviewDirtyRect = unionPixelRect(prevPreviewDirtyRect, dirty)
        previewCanvasBlank = prevPreviewDirtyRect === null
        inkPrevTailRect = inkCurTailRect
        inkNewlyFrozenRect = null
      } else {
        if (!previewCanvasBlank && prevPreviewDirtyRect === null) {
          ctx.save()
          ctx.setTransform(1, 0, 0, 1, 0, 0)
          ctx.clearRect(0, 0, canvas.width, canvas.height)
          ctx.restore()
          previewCanvasBlank = true
        }
        const fullStrokeRect = unionPixelRect(strokeDirtyRect, inkCurTailRect)
        const dirty = unionPixelRect(previewCanvasBlank ? null : prevPreviewDirtyRect, fullStrokeRect)
        if (dirty) drawLiveInkInRect(ctx, action, dpr, dirty)
        prevPreviewDirtyRect = fullStrokeRect
        previewCanvasBlank = fullStrokeRect === null
        inkPrevTailRect = inkCurTailRect
        inkNewlyFrozenRect = null
        inkPreviewIncremental = true
      }

      previewDirty = false
      return
    }

    // Fast path: single active shape / dashed pen / locked ink — clear only the previous bbox.
    if (simplePreview && action && action.tool !== 'laser') {
      const pad = Math.max(24, action.lineWidth * 3 + 12)
      const bbox = computeBbox(action, pad)
      const curRect = bbox
        ? cssBoundsToPixelRect(bbox.x1, bbox.y1, bbox.x2, bbox.y2, 0, dpr, canvas.width, canvas.height)
        : null
      if (curRect) {
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        if (!previewCanvasBlank) {
          if (prevPreviewDirtyRect) {
            ctx.clearRect(
              prevPreviewDirtyRect.x,
              prevPreviewDirtyRect.y,
              prevPreviewDirtyRect.w,
              prevPreviewDirtyRect.h,
            )
          } else {
            ctx.clearRect(0, 0, canvas.width, canvas.height)
          }
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        drawActionOn(ctx, action)
        ctx.restore()
        prevPreviewDirtyRect = curRect
        previewCanvasBlank = false
        inkPreviewIncremental = false
        inkPrevTailRect = null
        inkNewlyFrozenRect = null
        previewDirty = false
        return
      }
    }

    // Full-canvas fallback (lasers, selection overlay, drag/reshape preview, or unbounded action).
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    prevPreviewDirtyRect = null
    previewCanvasBlank = false
    inkPreviewIncremental = false
    inkPrevTailRect = null
    inkNewlyFrozenRect = null

    if (preview && useDragCanvas && dragCanvas) {
      const drawX = Math.round((dragBboxX + dragOffsetX) * dpr)
      const drawY = Math.round((dragBboxY + dragOffsetY) * dpr)
      ctx.drawImage(dragCanvas, drawX, drawY)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      if (laserStrokes.length > 0) {
        drawLaserStrokes(ctx)
      }
      drawSelectionOverlay(ctx)
      ctx.restore()
      previewDirty = false
      return
    }

    if (laserStrokes.length > 0) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      drawLaserStrokes(ctx)
    }

    if (action && action.tool !== 'eraser') {
      if (action.tool === 'laser') {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        drawLaserTrail(
          ctx,
          action.points,
          action.color,
          action.lineWidth,
          performance.now(),
          true,
          laserMode.value === 'writing',
        )
      } else if (isInkTool(action.tool) && strokeCanvas && !isNonSolidDashStyle(action.dashStyle)) {
        if (inkPreviewDirty) bakeIncrementalStroke(action)
        drawLiveInk(ctx, action, dpr)
      } else {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        drawActionOn(ctx, action)
      }
    }

    if (preview) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      // A group reshape previews every member; single reshape / drag previews one.
      const previewActions = groupReshaping ? groupReshaping.actions : [preview]
      if (dragOffsetX !== 0 || dragOffsetY !== 0) {
        ctx.save()
        ctx.translate(dragOffsetX, dragOffsetY)
        for (const action of previewActions) drawActionOn(ctx, action)
        ctx.restore()
      } else {
        for (const action of previewActions) drawActionOn(ctx, action)
      }
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    drawSelectionOverlay(ctx)

    ctx.restore()
    previewDirty = false
  }

  function renderFrame() {
    if (historyDirty) renderHistoryFrame()
    if (previewDirty) renderPreviewFrame()
  }

  function scheduleRender() {
    if (rafId !== null) return
    rafId = requestAnimationFrame(() => {
      rafId = null
      renderFrame()
    })
  }

  function flushRender() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    renderFrame()
  }

  function addTextAction(
    text: string,
    x: number,
    y: number,
    width: number,
    fontSize: number,
    color?: string,
    textOutline?: TextOutlineStyle,
    rotation?: number,
    stretchX?: number,
  ) {
    const normalizedOutline = normalizeTextOutline(textOutline)
    const stretch = typeof stretchX === 'number' && Number.isFinite(stretchX) && stretchX > 0 ? stretchX : 1
    const action: DrawAction = {
      tool: 'text',
      color: color ?? currentColor.value,
      lineWidth: lineWidths.value.text,
      opacity: 1,
      points: [{ x, y }],
      text,
      fontSize,
    }
    if (typeof rotation === 'number' && Number.isFinite(rotation) && rotation !== 0) action.rotation = rotation
    if (normalizedOutline.enabled) {
      action.textOutline = normalizedOutline
    }

    const ctx = getPreviewCtx()
    if (ctx) {
      ctx.font = `${fontSize}px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif`
      const lines = text.split('\n')
      let maxWidth = 0
      for (const line of lines) {
        const w = ctx.measureText(line).width
        if (w > maxWidth) maxWidth = w
      }
      action.textWidth = Math.max(1, maxWidth * stretch)
      if (Math.abs(stretch - 1) >= 1e-6) action.stretchX = stretch
      action.bbox = computeTextBbox(action)
    }

    redoStack.length = 0
    const cacheRebuilt = ensureCache()
    if (cacheCtx) drawActionOn(cacheCtx, action)
    history.push(action)
    trackHistoryPush(action)
    undoStack.push({ type: 'add', action })
    appendActionToHitGrid(action)
    markHistoryAppendDirty(action, cacheRebuilt)
    previewDirty = true
    markHistoryStacksChanged()
    flushRender()
  }

  function addStampAction(text: string, x: number, y: number, fontSize?: number, color?: string) {
    const fs = fontSize ?? stampFontSizeFromWidth(lineWidths.value.text)
    const action: DrawAction = {
      tool: 'stamp',
      color: color ?? currentColor.value,
      lineWidth: lineWidths.value.text,
      opacity: 1,
      points: [{ x, y }],
      text,
      fontSize: fs,
    }
    action.bbox = computeStampBbox(action)

    redoStack.length = 0
    const cacheRebuilt = ensureCache()
    if (cacheCtx) drawActionOn(cacheCtx, action)
    history.push(action)
    trackHistoryPush(action)
    undoStack.push({ type: 'add', action })
    appendActionToHitGrid(action)
    markHistoryAppendDirty(action, cacheRebuilt)
    previewDirty = true
    markHistoryStacksChanged()
    flushRender()
  }

  /**
   * Every action whose paint overlaps the eraser footprint, topmost first.
   *
   * The hit grid is bucketed per action bbox, so the footprint bounds have to widen
   * the cell query: an action whose bbox sits in a neighbouring cell is still within
   * reach of a large eraser.
   */
  function collectActionsTouchingFootprint(
    footprint: EraserFootprint,
    out: { action: DrawAction; kind: FootprintHitKind }[],
  ) {
    ensureHitGrid()
    const { x1, y1, x2, y2 } = footprint.bounds
    const minCellX = Math.floor(x1 / HIT_GRID_SIZE)
    const maxCellX = Math.floor(x2 / HIT_GRID_SIZE)
    const minCellY = Math.floor(y1 / HIT_GRID_SIZE)
    const maxCellY = Math.floor(y2 / HIT_GRID_SIZE)

    const seen = new Set<DrawAction>()
    const consider = (candidate: DrawAction) => {
      if (seen.has(candidate)) return
      seen.add(candidate)
      const kind = classifyFootprintHit(candidate, footprint)
      if (kind !== 'none') out.push({ action: candidate, kind })
    }

    for (let cy = minCellY; cy <= maxCellY; cy++) {
      for (let cx = minCellX; cx <= maxCellX; cx++) {
        const bucket = hitGrid.get(`${cx},${cy}`)
        if (!bucket) continue
        for (let i = 0; i < bucket.length; i++) consider(bucket[i])
      }
    }
    for (let i = 0; i < hitGridOverflow.length; i++) consider(hitGridOverflow[i])

    out.sort((a, b) => (hitGridOrder.get(b.action) ?? 0) - (hitGridOrder.get(a.action) ?? 0))
  }

  /** Remove one action because the object eraser touched it; returns true when it was live. */
  function removeObjectEraserTarget(target: DrawAction): boolean {
    if (objectEraserRemovedSet.has(target)) return false
    objectEraserRemovedSet.add(target)
    const liveIdx = history.indexOf(target)
    if (liveIdx === -1) return false
    // Undo re-inserts by ascending index, so the batch must carry the gesture-start
    // index — the live index shifts for every earlier removal in the same sweep.
    objectEraserBatch.push({ action: target, index: objectEraserIndexSnapshot?.get(target) ?? liveIdx })
    history.splice(liveIdx, 1)
    historyIndexDirty = true
    deleteActionFromHitGrid(target)
    pruneSelection([target])
    return true
  }

  /**
   * Object eraser: drop every element the eraser footprint touches, except that a
   * filled shape touched only on its interior survives while the same sample also
   * erases ink on it (see `resolveObjectEraserSample`).
   *
   * The footprint is swept along the eraser path — a slow drag stores sub-pixel steps
   * and a fast drag stores whole 20–30px jumps, so testing the stored points alone
   * would let the eraser jump across a stroke without touching it. Sub-stepping the
   * segments keeps the swept footprints overlapping, so "the eraser graphic touches the
   * ink" and "the ink is erased" stay the same instant.
   */
  function processObjectEraserHits(action: DrawAction) {
    const pts = action.points
    if (pts.length === 0) return
    // The footprint is the glyph the cursor draws, so the ink can never disappear
    // outside the eraser icon.
    const cursorSize = eraserGlyphSize(action.lineWidth)
    let removedAny = false
    const hits: { action: DrawAction; kind: FootprintHitKind }[] = []
    const isProtected = (target: DrawAction) => objectEraserProtectedSet.has(target)

    for (let i = objectEraserLastProcessedPt; i < pts.length; i++) {
      const from = i > 0 ? pts[i - 1] : pts[i]
      const to = pts[i]
      const dx = to.x - from.x
      const dy = to.y - from.y
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / OBJECT_ERASER_MAX_STEP_PX))
      for (let s = 1; s <= steps; s++) {
        const t = s / steps
        hits.length = 0
        collectActionsTouchingFootprint(buildEraserFootprint(from.x + dx * t, from.y + dy * t, cursorSize), hits)
        if (hits.length === 0) continue
        const { remove, protect } = resolveObjectEraserSample(hits, isProtected)
        for (let p = 0; p < protect.length; p++) objectEraserProtectedSet.add(protect[p])
        for (let r = 0; r < remove.length; r++) {
          if (removeObjectEraserTarget(remove[r])) removedAny = true
        }
      }
    }

    objectEraserLastProcessedPt = pts.length
    if (removedAny) {
      markHistoryStacksChanged()
      invalidateCache()
    }
  }

  function startDraw(point: Point & { timeStamp?: number }) {
    if (currentTool.value === 'text' || currentTool.value === 'stamp' || currentTool.value === 'select') return
    isDrawing.value = true
    resetLineLockState()
    const snapTool = currentTool.value
    activeSnapAnchors = shouldSnapEndpointsForTool(snapTool) ? collectEndpointAnchors(history) : []
    const startSnap = activeSnapAnchors.length ? findEndpointSnap({ x: point.x, y: point.y }, activeSnapAnchors) : null
    const startX = startSnap ? startSnap.x : point.x
    const startY = startSnap ? startSnap.y : point.y
    setSnapAnchor(startSnap)
    drawGestureOrigin = { x: startX, y: startY }
    reverseArrowStroke = currentTool.value === 'arrow' && reverseArrowDirection
    if (redoStack.length > 0) {
      redoStack.length = 0
      markHistoryStacksChanged()
    }

    const dashNow =
      isDashableTool(currentTool.value) && isNonSolidDashStyle(shapeDashStyle.value) ? shapeDashStyle.value : undefined
    const useInkBuffer = isInkTool(currentTool.value) && !dashNow
    if (useInkBuffer) initStrokeCanvas()

    const opacity = currentTool.value === 'highlighter' ? 0.35 : 1
    const width = resolveDrawLineWidth(currentTool.value)
    const startPoint: Point =
      currentTool.value === 'laser'
        ? { x: startX, y: startY, t: performance.now() }
        : {
            x: startX,
            y: startY,
            pressure: normalizePressure(point.pressure),
            // 起笔也要带时间戳，否则第一个采样间隔算不出速度，起笔处会有一个宽度台阶。
            // 只有 ink 工具需要它；合成输入（测试 / 脚本）没有事件时间戳时保持等宽回退。
            ...(isInkTool(currentTool.value) && point.timeStamp != null ? { t: point.timeStamp } : {}),
          }

    lastMosaicPreviewAt = 0
    mosaicPreviewInFlight = false
    mosaicGestureStartedAt = performance.now()
    currentAction.value = {
      tool: currentTool.value,
      color: currentTool.value === 'eraser' ? 'rgba(0,0,0,1)' : currentColor.value,
      lineWidth: width,
      opacity,
      points: [startPoint],
      pointerType: point.pointerType ?? 'mouse',
      ...(dashNow ? { dashStyle: dashNow } : {}),
      ...(shapeFill.value > 0 && isFillableTool(currentTool.value) ? { fill: shapeFill.value } : {}),
      ...(shapeFillColor.value &&
      shapeFillMode.value !== 'mosaic' &&
      shapeFill.value > 0 &&
      isFillableTool(currentTool.value)
        ? { fillColor: shapeFillColor.value }
        : {}),
      // M arms the mosaic for the *next* shape too, so the committed action has to carry
      // the mode; the surface itself is sampled when the shape is final (endDraw).
      ...(shapeFillMode.value === 'mosaic' && shapeFill.value > 0 && isFillableTool(currentTool.value)
        ? {
            fillMode: 'mosaic' as const,
            ...(mosaicGrain.value !== 'medium' ? { mosaicGrain: mosaicGrain.value } : {}),
          }
        : {}),
      ...(shapeBorderless.value && shapeFill.value > 0 && isFillableTool(currentTool.value)
        ? { borderless: true }
        : {}),
    }
    previewDirty = true
    if (useInkBuffer) {
      inkPreviewDirty = true
      bakeIncrementalStroke(currentAction.value)
    }
    if (currentTool.value === 'laser') {
      // A stroke started after the hold window begins a new passage; drop the fading one.
      if (
        laserMode.value === 'writing' &&
        laserStrokes.length > 0 &&
        performance.now() - laserReleasedAt > LASER_WRITING_HOLD_MS
      ) {
        clearLaserStrokes()
      }
      ensureLaserAnimation()
    }
    if (currentTool.value === 'eraser') {
      if (eraserMode.value === 'object') {
        objectEraserBatch = []
        objectEraserRemovedSet = new Set()
        objectEraserProtectedSet = new Set()
        objectEraserIndexSnapshot = new Map(history.map((action, index) => [action, index]))
        objectEraserLastProcessedPt = 0
      } else {
        historyDirty = true
        historyDirtyRect = null
      }
    }
    if (currentTool.value === 'pen' || currentTool.value === 'highlighter') {
      lineLockStillX = point.x
      lineLockStillY = point.y
      scheduleLineLockTimer()
    }
    scheduleRender()
  }

  function draw(point: InputPointLike, isPerfect = false) {
    drawBatch([point], isPerfect)
  }

  function drawBatch(points: ArrayLike<InputPointLike>, isPerfect = false) {
    if (!isDrawing.value) return
    const action = currentAction.value
    if (!action || points.length === 0) return

    const pts = action.points
    const inkLockedToLine = strokeLineLocked && (action.tool === 'pen' || action.tool === 'highlighter')
    const isFreehand =
      !inkLockedToLine &&
      (action.tool === 'pen' || action.tool === 'highlighter' || action.tool === 'laser' || action.tool === 'eraser')

    if (isFreehand) {
      let last = pts[pts.length - 1]
      let appended = false
      // Ink and laser keep (almost) every sample: both outline generators need
      // dense nodes for a smooth tangent hull, and raw points let the renderer
      // smooth without shortening the stroke. Other freehand tools keep the
      // adaptive thinning.
      // The object eraser tests the live pointer through a swept footprint, so it must
      // not thin its samples: a thinned path can lag the cursor by a couple of pixels,
      // and ink under the glyph would survive the gesture.
      const objectEraser = action.tool === 'eraser' && eraserMode.value === 'object'
      const minDist = objectEraser
        ? 0
        : isInkTool(action.tool) || action.tool === 'laser'
          ? INK_MIN_DIST_SQ
          : getMinDistSq()

      for (let i = 0; i < points.length; i++) {
        const point = points[i]
        const x = point.x ?? point.clientX
        const y = point.y ?? point.clientY
        if (x == null || y == null) continue

        const dx = x - last.x
        const dy = y - last.y
        if (dx * dx + dy * dy < minDist) continue

        let nextPoint: Point
        if (action.tool === 'laser') {
          nextPoint = { x, y, t: performance.now() }
        } else if (isInkTool(action.tool)) {
          // 毛笔字 width follows nib speed, so every sample keeps the event timestamp.
          // Synthetic input (tests, scripted strokes) has none — the renderer then paints
          // at the chosen width instead of guessing a speed from `performance.now()`.
          nextPoint = {
            x,
            y,
            pressure: normalizePressure(point.pressure),
            ...(point.timeStamp != null ? { t: point.timeStamp } : {}),
          }
        } else {
          nextPoint = { x, y }
        }
        pts.push(nextPoint)
        last = nextPoint
        appended = true
      }

      if (!appended) return
      if (action.tool === 'pen' || action.tool === 'highlighter') {
        noteLineLockPointerActivity(last.x, last.y)
      }
      if (action.tool === 'laser') {
        ensureLaserAnimation()
      } else if (isInkTool(action.tool)) {
        // Rebuilt once per frame in renderPreviewFrame, not per pointer sample.
        inkPreviewDirty = true
      } else if (action.tool === 'eraser' && eraserMode.value === 'object') {
        processObjectEraserHits(action)
      }
    } else {
      const point = points[points.length - 1]
      const x = point.x ?? point.clientX
      const y = point.y ?? point.clientY
      if (x == null || y == null) return

      let finalPoint: Point = { x, y }
      if (inkLockedToLine) {
        // Width is frozen at lock time: the tip is dragged, not re-pressed, so the
        // live pen pressure must not repaint the whole line — a light hold at the
        // end of a stroke used to collapse the locked line into a hairline.
        finalPoint = { x, y, pressure: pts[0]?.pressure }
      }
      if (pts.length > 0) {
        // A reversed arrow rewrites pts[0] on every move, so snap against the press point.
        const start = reverseArrowStroke && action.tool === 'arrow' && drawGestureOrigin ? drawGestureOrigin : pts[0]
        if (inkLockedToLine) {
          const snapped = isPerfect ? snapPointToAngle(start, { x, y }, angleSnapStep.value) : { x, y }
          finalPoint = { ...finalPoint, x: snapped.x, y: snapped.y }
        } else if (action.tool === 'line' || action.tool === 'arrow') {
          // Connect to an existing endpoint first; Shift angle-snapping only applies
          // when the pointer is not near one, so a deliberate connection wins.
          const anchor = findEndpointSnap({ x, y }, activeSnapAnchors, { exclude: [start] })
          if (anchor) {
            finalPoint = anchor
            setSnapAnchor(anchor)
          } else {
            finalPoint = isPerfect ? snapPointToAngle(start, { x, y }, angleSnapStep.value) : { x, y }
            setSnapAnchor(null)
          }
        } else if (action.tool === 'rect' || action.tool === 'ellipse') {
          // Keep the press point as gesture origin so Alt can toggle mid-drag.
          const origin = drawGestureOrigin ?? start
          if (isPerfect && action.tool === 'ellipse') {
            const corners = perfectCircleCornersFromCenter(origin, { x, y })
            pts[0] = { ...pts[0], x: corners.start.x, y: corners.start.y }
            finalPoint = corners.end
          } else {
            pts[0] = { ...pts[0], x: origin.x, y: origin.y }
            if (isPerfect) {
              const dx = x - origin.x
              const dy = y - origin.y
              const maxDist = Math.max(Math.abs(dx), Math.abs(dy))
              finalPoint = {
                x: origin.x + (dx < 0 ? -maxDist : maxDist),
                y: origin.y + (dy < 0 ? -maxDist : maxDist),
              }
            } else {
              finalPoint = { x, y }
            }
          }
        }
      }

      if (reverseArrowStroke && action.tool === 'arrow' && drawGestureOrigin) {
        // Head stays on the press point; the pointer drags the tail.
        pts[0] = finalPoint
        pts[1] = { x: drawGestureOrigin.x, y: drawGestureOrigin.y }
      } else if (pts.length === 1) {
        pts.push(finalPoint)
      } else {
        pts[1] = finalPoint
      }
    }

    previewDirty = true
    if (action.tool === 'eraser' && eraserMode.value === 'stroke') {
      historyDirty = true
      historyDirtyRect = null
    }
    scheduleRender()
    sampleMosaicPreview()
  }

  /**
   * Reuse the incremental `SweptSampleCache` built during live drawing to seed
   * `pathCache` on commit, avoiding a full-stroke resmoothing pass on pointer up.
   */
  function seedCommittedInkPathCache(action: DrawAction) {
    if (
      !isInkTool(action.tool) ||
      isNonSolidDashStyle(action.dashStyle) ||
      isCurvedLinearAction(action) ||
      action.points.length < 2
    ) {
      return
    }
    const taperFlag = isInkTaperEnabled() ? 1 : 0
    if (
      action !== inkLiveAction ||
      !inkSamples ||
      inkSamples.sampleCount > action.points.length ||
      !inkLiveKey.startsWith(`${action.lineWidth}|${action.pointerType ?? ''}|${taperFlag}|`)
    ) {
      return
    }
    const pts = action.points
    inkSamples.sync(pts)
    const nodes = inkSamples.nodes(pts, 0, pts.length - 1)
    const pruned = pruneNodes(nodes, SWEPT_STYLE)
    const tapered = taperNodes(
      pruned,
      action.lineWidth,
      polylineLength(nodes),
      taperStyleFor(action.tool, action.lockedLine === true),
      { metrics: taperMetrics(nodes) },
    )
    pathCache.set(action, buildSweptPath(tapered))
  }

  function endDraw() {
    if (!isDrawing.value) return
    const action = currentAction.value
    if (!action) return
    isDrawing.value = false
    resetLineLockState()
    drawGestureOrigin = null
    clearActiveSnap()

    if (action.tool !== 'laser') {
      const pad = Math.max(20, action.lineWidth / 2 + 10)
      action.bbox = computeBbox(action, pad)
      updateShapeHitCache(action)
      seedCommittedInkPathCache(action)
    }

    clearStrokeCanvas()

    if (action.tool === 'laser') {
      laserStrokes.push({ action })
      laserReleasedAt = performance.now()
      markLaserChanged()
      currentAction.value = null
      previewDirty = true
      ensureLaserAnimation()
      flushRender()
      return
    }

    if (action.tool === 'eraser' && eraserMode.value === 'object') {
      if (objectEraserLastProcessedPt < action.points.length) {
        processObjectEraserHits(action)
      }
      currentAction.value = null
      previewDirty = true
      if (objectEraserBatch.length > 0) {
        undoStack.push({ type: 'removeBatch', removed: [...objectEraserBatch] })
        redoStack.length = 0
        markHistoryStacksChanged()
      }
      objectEraserBatch = []
      objectEraserRemovedSet = new Set()
      objectEraserProtectedSet = new Set()
      objectEraserIndexSnapshot = null
      objectEraserLastProcessedPt = 0
      flushRender()
      return
    }

    if (action.tool === 'eraser') {
      if (action.bbox) {
        const eraseTargets: {
          action: DrawAction
          before: DrawAction['attachedErasers']
          after: DrawAction['attachedErasers']
        }[] = []

        for (let i = 0; i < history.length; i++) {
          const target = history[i]
          if (!target.bbox || !bboxesIntersect(target.bbox, action.bbox!)) continue

          const before = target.attachedErasers ? [...target.attachedErasers] : undefined
          if (!target.attachedErasers) target.attachedErasers = []
          target.attachedErasers.push(action)
          const after = [...target.attachedErasers]
          eraseTargets.push({ action: target, before, after })
          pathCache.delete(target)
        }

        if (eraseTargets.length > 0) {
          undoStack.push({ type: 'erase', targets: eraseTargets })
          redoStack.length = 0
          markHistoryStacksChanged()
        }
      }
      invalidateCache()
    } else {
      const cacheRebuilt = ensureCache()
      if (cacheCtx) drawActionOn(cacheCtx, action)
      history.push(action)
      trackHistoryPush(action)
      undoStack.push({ type: 'add', action })
      appendActionToHitGrid(action)
      markHistoryAppendDirty(action, cacheRebuilt)
      markHistoryStacksChanged()
      // The desktop can only be read for the final box at the commit, so the preview patch
      // (a mid-drag sample) is replaced here. Until it lands — or if it is refused — the
      // block keeps whatever it has, down to the flat fill.
      if (action.fillMode === 'mosaic') {
        void attachMosaicPatch(action).then((ok) => {
          if (history.indexOf(action) === -1) return
          if (!ok) {
            // Nothing to mask with: fall back to the flat block. An outline-only shape
            // would quietly stop hiding whatever the user wanted to cover.
            action.fillMode = undefined
            action.mosaic = undefined
          }
          invalidateCache()
          previewDirty = true
          flushRender()
        })
      }
    }

    currentAction.value = null
    previewDirty = true
    flushRender()
  }

  function cancelDraw() {
    if (!isDrawing.value) return
    if (currentAction.value?.tool === 'laser') laserReleasedAt = performance.now()
    isDrawing.value = false
    resetLineLockState()
    drawGestureOrigin = null
    clearActiveSnap()
    currentAction.value = null
    clearStrokeCanvas()
    objectEraserBatch = []
    objectEraserRemovedSet = new Set()
    objectEraserProtectedSet = new Set()
    objectEraserIndexSnapshot = null
    objectEraserLastProcessedPt = 0
    previewDirty = true
    flushRender()
  }

  function drawActionOn(ctx: CanvasRenderingContext2D, action: DrawAction) {
    if (action.tool !== 'eraser' && action.attachedErasers?.length) {
      const bbox = action.bbox
      if (!bbox) {
        drawActionDirect(ctx, action, pathCache)
        return
      }

      const dpr = getEffectiveDpr()
      const w = bbox.x2 - bbox.x1
      const h = bbox.y2 - bbox.y1
      const pw = Math.ceil(w * dpr)
      const ph = Math.ceil(h * dpr)
      if (pw <= 0 || ph <= 0) return

      if (!tempCanvas) {
        tempCanvas = document.createElement('canvas')
        tempCtx = null
      }
      // Round up to 256px multiples to avoid frequent GPU texture reallocation
      // when many erased strokes of varying sizes trigger cache rebuilds.
      const alignedW = (pw + 255) & ~255
      const alignedH = (ph + 255) & ~255
      if (tempCanvas.width < pw || tempCanvas.height < ph) {
        tempCanvas.width = Math.max(tempCanvas.width || 0, alignedW)
        tempCanvas.height = Math.max(tempCanvas.height || 0, alignedH)
        tempCtx = null
      }
      if (!tempCtx) tempCtx = tempCanvas.getContext('2d')
      const tctx = tempCtx
      if (!tctx) {
        drawActionDirect(ctx, action, pathCache)
        return
      }

      tctx.setTransform(1, 0, 0, 1, 0, 0)
      tctx.clearRect(0, 0, pw, ph)
      tctx.scale(dpr, dpr)
      tctx.translate(-bbox.x1, -bbox.y1)

      drawActionDirect(tctx, action, pathCache)
      for (let i = 0; i < action.attachedErasers.length; i++) {
        drawActionDirect(tctx, action.attachedErasers[i], pathCache)
      }

      ctx.save()
      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = 1
      ctx.drawImage(tempCanvas, 0, 0, pw, ph, bbox.x1, bbox.y1, w, h)
      ctx.restore()
      return
    }
    drawActionDirect(ctx, action, pathCache)
  }

  function redrawAll() {
    invalidateCache()
    resetPreviewDirtyState()
    // resizeCanvas() clears bitmap state; keep the live ink buffer matched so
    // preview→history commit after a late DPI/geometry pass does not jump.
    const action = currentAction.value
    if (isDrawing.value && action && isInkTool(action.tool) && !isNonSolidDashStyle(action.dashStyle)) {
      initStrokeCanvas()
      bakeIncrementalStroke(action)
    } else {
      const canvas = previewCanvasRef.value
      if (canvas && strokeCanvas && (strokeCanvas.width !== canvas.width || strokeCanvas.height !== canvas.height)) {
        initStrokeCanvas()
      }
    }
    previewDirty = true
    flushRender()
  }

  function beginDrag(action: DrawAction) {
    beginDragMany([action])
  }

  function beginDragMany(actions: DrawAction[]) {
    const list = liveActions(actions)
    if (list.length === 0) return

    draggingActions = list
    draggingSet = new Set(list)
    previewAction.value = list[0]
    invalidateCache()
    ensureCache()

    useDragCanvas = false
    dragOffsetX = 0
    dragOffsetY = 0

    const canvas = previewCanvasRef.value
    if (canvas) {
      const dpr = getEffectiveDpr()
      let union: NonNullable<DrawAction['bbox']> | null = null
      for (const action of list) {
        const pad = Math.max(20, action.lineWidth / 2 + 10) + 2
        const bbox =
          action.tool === 'text'
            ? computeTextBbox(action)
            : action.tool === 'stamp'
              ? computeStampBbox(action)
              : computeBbox(action, pad)
        if (!bbox) continue
        if (!union) {
          union = { ...bbox }
        } else {
          union.x1 = Math.min(union.x1, bbox.x1)
          union.y1 = Math.min(union.y1, bbox.y1)
          union.x2 = Math.max(union.x2, bbox.x2)
          union.y2 = Math.max(union.y2, bbox.y2)
        }
      }
      if (union) {
        const bw = Math.ceil((union.x2 - union.x1) * dpr)
        const bh = Math.ceil((union.y2 - union.y1) * dpr)
        if (bw > 0 && bh > 0) {
          dragBboxX = union.x1
          dragBboxY = union.y1
          if (!dragCanvas) dragCanvas = document.createElement('canvas')
          dragCanvas.width = bw
          dragCanvas.height = bh
          dragCtx = dragCanvas.getContext('2d')
          if (dragCtx) {
            dragCtx.setTransform(1, 0, 0, 1, 0, 0)
            dragCtx.clearRect(0, 0, bw, bh)
            dragCtx.scale(dpr, dpr)
            dragCtx.translate(-union.x1, -union.y1)
            for (const action of list) {
              drawActionOn(dragCtx, action)
            }
            useDragCanvas = true
          }
        }
      }
    }

    previewDirty = true
    scheduleRender()
  }

  function updateDragOffset(dx: number, dy: number) {
    dragOffsetX = dx
    dragOffsetY = dy
    previewDirty = true
    scheduleRender()
  }

  /** Raise the group in canvas order, independently of the order it was selected in. */
  function raiseDraggedActions(actions: DrawAction[]): DrawAction[] {
    if (actions.length === 1) {
      const action = actions[0]
      history.splice(liveHistoryIndex(action), 1)
      history.push(action)
      historyIndexDirty = true
      refreshActionInHitGrid(action, true)
      return actions
    }

    // Compact the untouched entries once instead of shifting the array for every removal.
    const raised: DrawAction[] = []
    let write = 0
    for (const action of history) {
      if (draggingSet.has(action)) raised.push(action)
      else history[write++] = action
    }
    for (const action of raised) history[write++] = action
    historyIndexDirty = true
    // Rebuilding on the next hit test avoids repeatedly splicing dense buckets.
    if (raised.length >= history.length / 2) {
      hitGridDirty = true
    } else {
      for (const action of raised) refreshActionInHitGrid(action, true)
    }
    return raised
  }

  function endDrag() {
    const actions = liveActions(
      draggingActions.length > 0 ? draggingActions : previewAction.value ? [previewAction.value] : [],
    )
    if (actions.length > 0) {
      const hasMoved = dragOffsetX !== 0 || dragOffsetY !== 0

      const beforeSnaps = hasMoved ? actions.map((action) => takeDragSnapshot(action, liveHistoryIndex(action))) : null

      if (hasMoved) {
        for (const action of actions) {
          for (const pt of action.points) {
            pt.x += dragOffsetX
            pt.y += dragOffsetY
          }
          offsetAttachedErasers(action, dragOffsetX, dragOffsetY)
          pathCache.delete(action)
        }
      }

      for (const action of actions) {
        refreshActionGeometry(action)
      }

      // Raise group to top (including zero-move click), preserving relative order.
      const ordered = raiseDraggedActions(actions)
      if (hasMoved) resampleMosaicAfterMove(ordered)

      if (hasMoved && beforeSnaps) {
        if (actions.length > 1) ensureHistoryIndex()
        const items = actions.map((action, i) => ({
          action,
          from: beforeSnaps[i],
          to: takeDragSnapshot(action, actions.length === 1 ? history.length - 1 : liveHistoryIndex(action)),
        }))
        if (items.length === 1) {
          undoStack.push({ type: 'drag', action: items[0].action, from: items[0].from, to: items[0].to })
        } else {
          undoStack.push({ type: 'dragBatch', items })
        }
        redoStack.length = 0
        markHistoryStacksChanged()
      }
    }
    previewAction.value = null
    draggingActions = []
    draggingSet = new Set()
    useDragCanvas = false
    dragOffsetX = 0
    dragOffsetY = 0
    invalidateCache()
    previewDirty = true
    flushRender()
  }

  /**
   * Move the selected actions by (dx, dy) — arrow-key nudging.
   * Consecutive nudges on the same selection within a short window merge into a
   * single undo entry, so holding an arrow key is one undo step.
   */
  function nudgeSelected(dx: number, dy: number): boolean {
    if (dx === 0 && dy === 0) return false
    // A live drag/reshape already owns the undo baseline; folding a nudge into it
    // would make the key press impossible to undo on its own.
    if (draggingSet.size > 0 || reshapingAction) return false
    const targets = selectedActions.value.filter((action) => history.indexOf(action) !== -1)
    if (targets.length === 0) return false

    const fromSnaps = targets.map((action) => takeDragSnapshot(action, history.indexOf(action)))
    for (const action of targets) {
      for (const pt of action.points) {
        pt.x += dx
        pt.y += dy
      }
      offsetAttachedErasers(action, dx, dy)
      pathCache.delete(action)
      refreshActionGeometry(action)
      refreshActionInHitGrid(action)
    }
    const items = targets.map((action, i) => ({
      action,
      from: fromSnaps[i],
      to: takeDragSnapshot(action, history.indexOf(action)),
    }))

    const now = Date.now()
    const last = undoStack[undoStack.length - 1]
    const canMerge =
      last?.type === 'nudge' &&
      now - lastNudgeAt <= NUDGE_COALESCE_MS &&
      last.items.length === items.length &&
      last.items.every((item) => targets.includes(item.action))

    if (canMerge && last?.type === 'nudge') {
      // Extend the previous nudge; `from` stays at the original position.
      for (const item of last.items) {
        item.to = takeDragSnapshot(item.action, history.indexOf(item.action))
      }
    } else {
      undoStack.push({ type: 'nudge', items })
    }
    redoStack.length = 0
    markHistoryStacksChanged()
    lastNudgeAt = now
    scheduleMosaicResample(targets)

    invalidateCache()
    previewDirty = true
    flushRender()
    return true
  }

  function clearReshapeState() {
    reshapingAction = null
    reshapeHandleId = null
    reshapeBeforeSnap = null
    reshapeOriginPoints = null
    reshapeOriginEraserPoints = null
    reshapeOriginBounds = null
    reshapeOriginAspect = 1
    reshapeOriginRotation = 0
    reshapeOriginFontSize = null
    reshapeOriginTextWidth = null
    reshapeOriginStretchX = null
    reshapeRotateStartAngle = 0
    reshapeSnapAnchors = []
    setSnapAnchor(null)
  }

  function restoreReshapeOriginGeometry(action: DrawAction) {
    if (!reshapeOriginPoints || reshapeOriginPoints.length !== action.points.length) return
    for (let i = 0; i < action.points.length; i++) {
      const src = reshapeOriginPoints[i]
      const dst = action.points[i]
      dst.x = src.x
      dst.y = src.y
      if (src.pressure != null) dst.pressure = src.pressure
      else delete dst.pressure
      if (src.t != null) dst.t = src.t
      else delete dst.t
    }
    if (action.attachedErasers && reshapeOriginEraserPoints) {
      for (let i = 0; i < action.attachedErasers.length; i++) {
        const srcPts = reshapeOriginEraserPoints[i]
        const ae = action.attachedErasers[i]
        if (!srcPts || !ae) continue
        for (let j = 0; j < ae.points.length && j < srcPts.length; j++) {
          ae.points[j].x = srcPts[j].x
          ae.points[j].y = srcPts[j].y
        }
      }
    }
    if (action.tool === 'rect' || action.tool === 'ellipse' || action.tool === 'text' || action.tool === 'stamp') {
      if (Math.abs(reshapeOriginRotation) < 1e-10) delete action.rotation
      else action.rotation = reshapeOriginRotation
    }
    if (reshapeOriginFontSize != null) action.fontSize = reshapeOriginFontSize
    if (reshapeOriginTextWidth != null) action.textWidth = reshapeOriginTextWidth
    if (reshapeOriginStretchX != null) action.stretchX = reshapeOriginStretchX
    else delete action.stretchX
  }

  /** Abandon an in-progress drag / reshape without committing (e.g. Delete mid-gesture). */
  function cancelDrag() {
    if (groupReshaping) {
      restoreGroupReshapeOrigins()
      for (const action of groupReshaping.actions) refreshActionGeometry(action)
    }
    clearGroupReshapeState()
    if (reshapingAction && reshapeBeforeSnap) {
      restoreDragSnapshot(reshapingAction, reshapeBeforeSnap)
      refreshActionGeometry(reshapingAction)
      pathCache.delete(reshapingAction)
    }
    clearReshapeState()
    previewAction.value = null
    draggingActions = []
    draggingSet = new Set()
    useDragCanvas = false
    dragOffsetX = 0
    dragOffsetY = 0
    invalidateCache()
    previewDirty = true
    flushRender()
  }

  function beginReshape(action: DrawAction, handleId: ReshapeHandleId, pointer?: Point) {
    if (history.indexOf(action) === -1) return
    if (!isReshapeableTool(action.tool)) return
    if (action.points.length === 0) return
    // Text / stamps anchor on a single point and only expose corner + rotate handles.
    if (action.points.length < 2 && action.tool !== 'text' && action.tool !== 'stamp') return

    // Snapshot before promotion so undo/cancel restore the straight two-point arrow.
    const beforeSnap = takeDragSnapshot(action, history.indexOf(action))

    // A straight line/arrow/locked ink keeps two points; promote it to a bent curve.
    if (
      handleId === 'bend' &&
      (action.tool === 'arrow' || action.tool === 'line' || isLockedInkAction(action)) &&
      action.points.length === 2
    ) {
      const [p0, p1] = action.points
      action.points.splice(1, 0, {
        x: (p0.x + p1.x) / 2,
        y: (p0.y + p1.y) / 2,
        ...(p0.pressure != null ? { pressure: p0.pressure } : {}),
      })
      pathCache.delete(action)
    }

    reshapingAction = action
    reshapeHandleId = handleId
    reshapeBeforeSnap = beforeSnap
    reshapeSnapAnchors = shouldSnapEndpointsForTool(action.tool) ? collectEndpointAnchors(history, action) : []
    setSnapAnchor(null)
    // Deep-clone ink eraser attachments so live scale does not mutate the undo snapshot.
    if (isInkReshapeTool(action.tool) && action.attachedErasers?.length) {
      action.attachedErasers = action.attachedErasers.map((ae) => cloneActionWithOffset(ae, 0, 0))
    }
    reshapeOriginPoints = action.points.map(clonePoint)
    reshapeOriginEraserPoints = action.attachedErasers?.map((ae) => ae.points.map(clonePoint)) ?? null
    reshapeOriginBounds = getActionReshapeBounds(action)
    reshapeOriginAspect = reshapeOriginBounds ? aspectRatioOfBounds(reshapeOriginBounds) : 1
    reshapeOriginRotation = getShapeRotation(action)
    reshapeOriginFontSize = action.fontSize ?? null
    reshapeOriginTextWidth = action.textWidth ?? null
    reshapeOriginStretchX = action.stretchX ?? null
    if (handleId === 'rotate' && reshapeOriginBounds) {
      const cx = (reshapeOriginBounds.x0 + reshapeOriginBounds.x1) / 2
      const cy = (reshapeOriginBounds.y0 + reshapeOriginBounds.y1) / 2
      const px = pointer?.x ?? cx
      const py = pointer?.y ?? reshapeOriginBounds.y0 - RESHAPE_ROTATE_HANDLE_OFFSET
      reshapeRotateStartAngle = Math.atan2(py - cy, px - cx)
    } else {
      reshapeRotateStartAngle = 0
    }
    draggingActions = [action]
    draggingSet = new Set([action])
    previewAction.value = action
    useDragCanvas = false
    dragOffsetX = 0
    dragOffsetY = 0
    invalidateCache()
    previewDirty = true
    scheduleRender()
  }

  function updateReshape(p: Point, constrain = false, fromCenter = false) {
    if (groupReshaping) {
      updateGroupReshape(p, constrain, fromCenter)
      return
    }
    if (!reshapingAction || !reshapeHandleId) return
    restoreReshapeOriginGeometry(reshapingAction)
    let target = p
    let endpointSnapped = false
    if ((reshapeHandleId === 'p0' || reshapeHandleId === 'p1') && shouldSnapEndpointsForTool(reshapingAction.tool)) {
      const pts = reshapingAction.points
      const fixed = reshapeHandleId === 'p0' ? pts[pts.length - 1] : pts[0]
      const anchor = findEndpointSnap(p, reshapeSnapAnchors, { exclude: fixed ? [fixed] : undefined })
      if (anchor) {
        target = anchor
        endpointSnapped = true
        setSnapAnchor(anchor)
      } else {
        setSnapAnchor(null)
      }
    } else {
      setSnapAnchor(null)
    }
    applyReshapeHandle(reshapingAction, reshapeHandleId, target, {
      // A snapped endpoint lands exactly on the anchor, so Shift angle-snapping yields.
      constrain: constrain && !endpointSnapped,
      fromCenter,
      originAspect: reshapeOriginAspect,
      originBounds: reshapeOriginBounds ?? undefined,
      angleSnapStep: angleSnapStep.value,
      originRotation: reshapeOriginRotation,
      rotateStartAngle: reshapeRotateStartAngle,
      originFontSize: reshapeOriginFontSize ?? undefined,
      originTextWidth: reshapeOriginTextWidth ?? undefined,
      originStretchX: reshapeOriginStretchX ?? undefined,
    })
    pathCache.delete(reshapingAction)
    if (reshapingAction.attachedErasers) {
      for (const ae of reshapingAction.attachedErasers) pathCache.delete(ae)
    }
    refreshActionGeometry(reshapingAction)
    previewDirty = true
    scheduleRender()
  }

  function endReshape() {
    if (groupReshaping) {
      endGroupReshape()
      return
    }
    const action = reshapingAction
    const before = reshapeBeforeSnap
    const handleId = reshapeHandleId
    clearReshapeState()

    if (!action || !before || !handleId || history.indexOf(action) === -1) {
      draggingActions = []
      draggingSet = new Set()
      previewAction.value = null
      useDragCanvas = false
      invalidateCache()
      previewDirty = true
      flushRender()
      return
    }

    // A bend gesture that ends on the chord midpoint is visually straight again; drop
    // the promoted control point so a plain click leaves no phantom three-point curve.
    if (
      handleId === 'bend' &&
      (action.tool === 'arrow' || action.tool === 'line' || isLockedInkAction(action)) &&
      action.points.length === 3
    ) {
      const [p0, c, p1] = action.points
      if (Math.abs(c.x - (p0.x + p1.x) / 2) < 1e-9 && Math.abs(c.y - (p0.y + p1.y) / 2) < 1e-9) {
        action.points.splice(1, 1)
      }
    }

    const changed = dragSnapshotChanged(action, before)

    // Geometric shapes: attachments no longer match after a real corner rewrite.
    // Only clear when geometry actually changed — a zero-move handle click must not drop erasers.
    // Ink: attachments were scaled with the stroke — keep them.
    if (changed && !isInkReshapeTool(action.tool) && action.attachedErasers?.length) {
      action.attachedErasers = undefined
    }
    pathCache.delete(action)
    if (action.attachedErasers) {
      for (const ae of action.attachedErasers) pathCache.delete(ae)
    }
    refreshActionGeometry(action)

    const idx = history.indexOf(action)
    // Raise to top (same as endDrag) for consistent stacking after edit.
    if (idx !== -1 && idx !== history.length - 1) {
      history.splice(idx, 1)
      history.push(action)
      historyIndexDirty = true
    }
    refreshActionInHitGrid(action, true)

    if (changed) {
      const to = takeDragSnapshot(action, history.indexOf(action))
      undoStack.push({ type: 'drag', action, from: before, to })
      redoStack.length = 0
      markHistoryStacksChanged()
      // A resized block now covers pixels it never sampled; the mosaic would otherwise
      // stop at its old footprint.
      resampleMosaicAfterMove([action])
    }

    draggingActions = []
    draggingSet = new Set()
    previewAction.value = null
    useDragCanvas = false
    dragOffsetX = 0
    dragOffsetY = 0
    invalidateCache()
    previewDirty = true
    flushRender()
  }

  function cancelReshape() {
    cancelDrag()
  }

  function clearGroupReshapeState() {
    groupReshaping = null
    groupReshapeOriginBounds = null
    groupReshapeRotateStartAngle = 0
    setSnapAnchor(null)
  }

  /** Rewind every group member to its gesture-start geometry before applying a new delta. */
  function restoreGroupReshapeOrigins() {
    if (!groupReshaping) return
    const { actions, origins } = groupReshaping
    for (let i = 0; i < actions.length; i++) {
      const action = actions[i]
      const origin = origins[i]
      if (!origin) continue
      for (let j = 0; j < action.points.length && j < origin.points.length; j++) {
        const src = origin.points[j]
        const dst = action.points[j]
        dst.x = src.x
        dst.y = src.y
        if (src.pressure != null) dst.pressure = src.pressure
        else delete dst.pressure
        if (src.t != null) dst.t = src.t
        else delete dst.t
      }
      if (action.attachedErasers && origin.attachedErasers) {
        for (let j = 0; j < action.attachedErasers.length; j++) {
          const srcPts = origin.attachedErasers[j]
          const ae = action.attachedErasers[j]
          if (!srcPts || !ae) continue
          for (let k = 0; k < ae.points.length && k < srcPts.length; k++) {
            ae.points[k].x = srcPts[k].x
            ae.points[k].y = srcPts[k].y
          }
        }
      }
      if (action.tool === 'rect' || action.tool === 'ellipse' || action.tool === 'text' || action.tool === 'stamp') {
        if (origin.rotation == null || Math.abs(origin.rotation) < 1e-10) delete action.rotation
        else action.rotation = origin.rotation
      }
      if (origin.fontSize != null) action.fontSize = origin.fontSize
      else delete action.fontSize
      if (origin.textWidth != null) action.textWidth = origin.textWidth
      else delete action.textWidth
      if (origin.stretchX != null) action.stretchX = origin.stretchX
      else delete action.stretchX
      pathCache.delete(action)
      if (action.attachedErasers) {
        for (const ae of action.attachedErasers) pathCache.delete(ae)
      }
    }
  }

  /** Start a group scale / rotate gesture from the multi-selection frame. */
  function beginGroupReshape(handleId: ReshapeHandleId, pointer?: Point) {
    const actions = selectedActions.value.filter((action) => history.indexOf(action) !== -1)
    if (actions.length < 2) return
    const bounds = getSelectionGroupBounds()
    if (!bounds) return

    // The pointer is on a group handle, not on a member — drop the hover hint so it
    // cannot flash back while the group is being scaled / rotated.
    hoveredSelectionAction = null
    setSnapAnchor(null)
    const before = actions.map((action) => takeDragSnapshot(action, history.indexOf(action)))
    // Deep-clone eraser attachments so live rotation does not mutate the undo snapshot.
    for (const action of actions) {
      if (action.attachedErasers?.length) {
        action.attachedErasers = action.attachedErasers.map((ae) => cloneActionWithOffset(ae, 0, 0))
      }
    }
    groupReshaping = {
      actions,
      handleId,
      before,
      origins: actions.map((action) => ({
        points: action.points.map(clonePoint),
        attachedErasers: action.attachedErasers?.map((ae) => ae.points.map(clonePoint)) ?? null,
        rotation: action.rotation,
        fontSize: action.fontSize,
        textWidth: action.textWidth,
        stretchX: action.stretchX,
      })),
    }
    groupReshapeOriginBounds = { ...bounds }
    const cx = (bounds.x0 + bounds.x1) / 2
    const cy = (bounds.y0 + bounds.y1) / 2
    if (handleId === 'rotate') {
      const px = pointer?.x ?? cx
      const py = pointer?.y ?? bounds.y0 - RESHAPE_ROTATE_HANDLE_OFFSET
      groupReshapeRotateStartAngle = Math.atan2(py - cy, px - cx)
    } else {
      groupReshapeRotateStartAngle = 0
    }

    draggingActions = actions
    draggingSet = new Set(actions)
    previewAction.value = actions[0]
    useDragCanvas = false
    dragOffsetX = 0
    dragOffsetY = 0
    invalidateCache()
    previewDirty = true
    scheduleRender()
  }

  function updateGroupReshape(p: Point, constrain = false, fromCenter = false) {
    const state = groupReshaping
    const bounds = groupReshapeOriginBounds
    if (!state || !bounds) return
    restoreGroupReshapeOrigins()
    const cx = (bounds.x0 + bounds.x1) / 2
    const cy = (bounds.y0 + bounds.y1) / 2
    if (state.handleId === 'rotate') {
      const currentAngle = Math.atan2(p.y - cy, p.x - cx)
      const delta = snapRotationDelta(0, currentAngle - groupReshapeRotateStartAngle, constrain, angleSnapStep.value)
      if (delta !== 0) {
        for (const action of state.actions) rotateActionAround(action, cx, cy, delta)
      }
    } else {
      const corner = getGroupReshapeHandles(bounds).find((h) => h.id === state.handleId)
      if (!corner) return
      const anchor = fromCenter ? { x: cx, y: cy } : oppositeCorner(bounds, state.handleId)
      // Lines / flat groups have a zero-height box; ignore that axis for the min-size guard.
      const w = bounds.x1 - bounds.x0
      const h = bounds.y1 - bounds.y0
      const span = Math.min(w > 0 ? w : Infinity, h > 0 ? h : Infinity)
      const minScale = Number.isFinite(span) ? RESHAPE_MIN_SIZE / span : 0.01
      const scale = uniformScaleFromDrag(anchor, corner, p, minScale)
      if (scale !== 1) {
        for (const action of state.actions) scaleActionAround(action, anchor.x, anchor.y, scale)
      }
    }
    for (const action of state.actions) {
      pathCache.delete(action)
      if (action.attachedErasers) {
        for (const ae of action.attachedErasers) pathCache.delete(ae)
      }
      refreshActionGeometry(action)
    }
    previewDirty = true
    scheduleRender()
  }

  function endGroupReshape() {
    const state = groupReshaping
    if (!state) return

    const valid: { action: DrawAction; before: DragSnapshot }[] = []
    for (let i = 0; i < state.actions.length; i++) {
      const action = state.actions[i]
      const before = state.before[i]
      if (!action || !before || history.indexOf(action) === -1) continue
      valid.push({ action, before })
    }

    let changedAny = false
    for (const { action, before } of valid) {
      if (!dragSnapshotChanged(action, before)) continue
      changedAny = true
      // Shape geometry changed: eraser attachments no longer match (ink keeps its own).
      if (!isInkReshapeTool(action.tool) && action.attachedErasers?.length) {
        action.attachedErasers = undefined
      }
    }

    // Raise the edited group to the top, preserving relative stacking order.
    const ordered = valid.map((item) => item.action).sort((a, b) => history.indexOf(a) - history.indexOf(b))
    if (ordered.length > 0) {
      for (let i = ordered.length - 1; i >= 0; i--) {
        const idx = history.indexOf(ordered[i])
        if (idx !== -1) history.splice(idx, 1)
      }
      history.push(...ordered)
      historyIndexDirty = true
      for (const action of ordered) {
        refreshActionInHitGrid(action, true)
      }
    }

    // The whole group is raised, so the undo entry must cover every raised action —
    // including any that happened to keep identical geometry — to restore z-order.
    // Snapshot `to` after the raise so redo restores the post-edit stacking order.
    const items = changedAny
      ? valid.map(({ action, before }) => ({
          action,
          from: before,
          to: takeDragSnapshot(action, history.indexOf(action)),
        }))
      : []

    if (items.length > 0) {
      undoStack.push({ type: 'dragBatch', items })
      redoStack.length = 0
      markHistoryStacksChanged()
      resampleMosaicAfterMove(ordered)
    }

    clearGroupReshapeState()
    draggingActions = []
    draggingSet = new Set()
    previewAction.value = null
    useDragCanvas = false
    dragOffsetX = 0
    dragOffsetY = 0
    invalidateCache()
    previewDirty = true
    flushRender()
  }

  /**
   * Re-select the elements an undo/redo entry touched. Selection itself is not a
   * document change, but after undoing a transform / style edit the affected objects
   * should be active again so the user can keep adjusting them.
   */
  function selectEntryActions(entry: UndoEntry, direction: 'undo' | 'redo') {
    // Selection is a Select-tool concept; never resurrect frames while another tool
    // is active (Ctrl+Z is global and can be pressed from any tool).
    if (currentTool.value !== 'select') return
    if (entry.type === 'selection') {
      setSelection(direction === 'undo' ? entry.before : entry.after)
      return
    }
    let actions: DrawAction[] | null = null
    switch (entry.type) {
      case 'drag':
        actions = [entry.action]
        break
      case 'dragBatch':
      case 'nudge':
      case 'style':
      case 'fill':
      case 'color':
      case 'lineWidth':
        actions = entry.items.map((item) => item.action)
        break
      case 'remove':
        actions = [entry.action]
        break
      case 'removeBatch':
        actions = entry.removed.map((item) => item.action)
        break
      default:
        return
    }
    // Removed actions cannot be selected; leave any unrelated selection untouched.
    const available = liveActions(actions)
    if (available.length === 0) return
    setSelection(available)
  }

  /** Actions an undo / redo entry moved, so their mosaic crop can follow the new box. */
  function movedEntryActions(entry: UndoEntry): DrawAction[] {
    let moved: DrawAction[] = []
    if (entry.type === 'drag') moved = [entry.action]
    else if (entry.type === 'dragBatch' || entry.type === 'nudge') moved = entry.items.map((item) => item.action)
    return liveActions(moved)
  }

  /** Merge the group back into its saved slots without repeatedly shifting the rest of the stack. */
  function restoreDragBatch(entry: Extract<UndoEntry, { type: 'dragBatch' }>, side: 'from' | 'to') {
    const moved = new Set<DrawAction>()
    for (const item of entry.items) {
      restoreDragSnapshot(item.action, item[side])
      moved.add(item.action)
    }
    const remaining = history.filter((action) => !moved.has(action))
    const ordered = [...entry.items].sort((a, b) => a[side].index - b[side].index)
    history.length = 0
    let next = 0
    for (const item of ordered) {
      while (history.length < item[side].index && next < remaining.length) history.push(remaining[next++])
      history.push(item.action)
    }
    while (next < remaining.length) history.push(remaining[next++])
    historyIndexDirty = true
    hitGridDirty = true
  }

  function undo() {
    if (undoStack.length === 0) return
    historyIndexDirty = true
    lastNudgeAt = -Infinity
    const entry = undoStack.pop()!

    if (entry.type === 'add') {
      const idx = history.lastIndexOf(entry.action)
      if (idx !== -1) {
        history.splice(idx, 1)
        deleteActionFromHitGrid(entry.action)
      }
      pruneSelection([entry.action])
    } else if (entry.type === 'remove') {
      const target = Math.min(entry.index, history.length)
      history.splice(target, 0, entry.action)
      // Reinserted mid-stack: rebuild so hit order follows z-order again (see removeBatch).
      hitGridDirty = true
    } else if (entry.type === 'drag') {
      restoreDragSnapshot(entry.action, entry.from)
      const cur = history.indexOf(entry.action)
      if (cur !== -1) {
        history.splice(cur, 1)
        const target = Math.min(entry.from.index, history.length)
        history.splice(target, 0, entry.action)
      }
      // Reinserted mid-stack: rebuild so hit order follows z-order again (see removeBatch).
      hitGridDirty = true
    } else if (entry.type === 'style') {
      for (const item of entry.items) {
        item.action.dashStyle = item.before
        pathCache.delete(item.action)
      }
    } else if (entry.type === 'fill') {
      for (const item of entry.items) applyFillSnapshot(item.action, item.before)
    } else if (entry.type === 'color') {
      for (const item of entry.items) {
        item.action.color = item.before
        if ('beforeFillColor' in item) item.action.fillColor = item.beforeFillColor
        pathCache.delete(item.action)
      }
    } else if (entry.type === 'lineWidth') {
      for (const item of entry.items) {
        restoreLineWidthSnapshot(item.action, item.before)
        refreshActionGeometry(item.action)
        refreshActionInHitGrid(item.action)
      }
    } else if (entry.type === 'nudge') {
      for (const item of entry.items) {
        restoreDragSnapshot(item.action, item.from)
        refreshActionInHitGrid(item.action)
      }
    } else if (entry.type === 'dragBatch') {
      restoreDragBatch(entry, 'from')
    } else if (entry.type === 'erase') {
      for (const t of entry.targets) {
        t.action.attachedErasers = t.before ? [...t.before] : undefined
        pathCache.delete(t.action)
      }
    } else if (entry.type === 'removeBatch') {
      const sorted = [...entry.removed].sort((a, b) => a.index - b.index)
      for (const item of sorted) {
        history.splice(item.index, 0, item.action)
      }
      // Re-appending would hand the restored actions the highest hit order, so
      // `findActionAt` would pick them over the shapes drawn above them. Rebuild the
      // grid instead so hit order follows z-order again.
      hitGridDirty = true
      historyIndexDirty = true
    } else if (entry.type === 'paste') {
      const sorted = [...entry.items].sort((a, b) => b.index - a.index)
      for (const item of sorted) {
        const idx = history.indexOf(item.action)
        if (idx !== -1) {
          history.splice(idx, 1)
          deleteActionFromHitGrid(item.action)
        }
      }
      historyIndexDirty = true
      pruneSelection(sorted.map((item) => item.action))
    } else if (entry.type === 'clear') {
      history.push(...entry.actions)
      undoStack.push(...entry.prevUndoStack)
      hitGridDirty = true
    }

    // The box jumped back, so a mosaic on it must re-read the pixels it now covers.
    resampleMosaicAfterMove(movedEntryActions(entry))
    selectEntryActions(entry, 'undo')
    redoStack.push(entry)
    invalidateCache()
    previewDirty = true
    markHistoryStacksChanged()
    flushRender()
  }

  function redo() {
    if (redoStack.length === 0) return
    historyIndexDirty = true
    lastNudgeAt = -Infinity
    const entry = redoStack.pop()!

    let incrementalAddAction: DrawAction | null = null
    if (entry.type === 'add') {
      history.push(entry.action)
      appendActionToHitGrid(entry.action)
      if (
        cacheValid &&
        draggingSet.size === 0 &&
        entry.action.tool !== 'eraser' &&
        entry.action.fillMode !== 'mosaic' &&
        !entry.action.attachedErasers?.length &&
        entry.action.bbox
      ) {
        incrementalAddAction = entry.action
      }
    } else if (entry.type === 'remove') {
      const idx = history.indexOf(entry.action)
      if (idx !== -1) {
        history.splice(idx, 1)
        deleteActionFromHitGrid(entry.action)
        pruneSelection([entry.action])
      }
    } else if (entry.type === 'drag') {
      restoreDragSnapshot(entry.action, entry.to)
      const cur = history.indexOf(entry.action)
      if (cur !== -1) {
        history.splice(cur, 1)
        const target = Math.min(entry.to.index, history.length)
        history.splice(target, 0, entry.action)
      }
      // Reinserted mid-stack: rebuild so hit order follows z-order again (see removeBatch).
      hitGridDirty = true
    } else if (entry.type === 'style') {
      for (const item of entry.items) {
        item.action.dashStyle = item.after
        pathCache.delete(item.action)
      }
    } else if (entry.type === 'fill') {
      for (const item of entry.items) applyFillSnapshot(item.action, item.after)
    } else if (entry.type === 'color') {
      for (const item of entry.items) {
        item.action.color = item.after
        if ('afterFillColor' in item) item.action.fillColor = item.afterFillColor
        pathCache.delete(item.action)
      }
    } else if (entry.type === 'lineWidth') {
      for (const item of entry.items) {
        restoreLineWidthSnapshot(item.action, item.after)
        refreshActionGeometry(item.action)
        refreshActionInHitGrid(item.action)
      }
    } else if (entry.type === 'nudge') {
      for (const item of entry.items) {
        restoreDragSnapshot(item.action, item.to)
        refreshActionInHitGrid(item.action)
      }
    } else if (entry.type === 'dragBatch') {
      restoreDragBatch(entry, 'to')
    } else if (entry.type === 'erase') {
      for (const t of entry.targets) {
        t.action.attachedErasers = t.after ? [...t.after] : undefined
        pathCache.delete(t.action)
      }
    } else if (entry.type === 'removeBatch') {
      const sorted = [...entry.removed].sort((a, b) => b.index - a.index)
      for (const item of sorted) {
        const idx = history.indexOf(item.action)
        if (idx !== -1) {
          history.splice(idx, 1)
          deleteActionFromHitGrid(item.action)
        }
      }
      historyIndexDirty = true
      pruneSelection(sorted.map((item) => item.action))
    } else if (entry.type === 'paste') {
      const sorted = [...entry.items].sort((a, b) => a.index - b.index)
      for (const item of sorted) {
        const target = Math.min(item.index, history.length)
        history.splice(target, 0, item.action)
        appendActionToHitGrid(item.action)
      }
      historyIndexDirty = true
      setSelection(sorted.map((item) => item.action))
    } else if (entry.type === 'clear') {
      entry.actions = [...history]
      entry.prevUndoStack = [...undoStack]
      history.length = 0
      undoStack.length = 0
      clearHitGridState()
      hitGridDirty = false
      selectedActions.value = []
      marqueeRect.value = null
      marqueeHits.value = []
      lassoPath.value = null
      lassoHits.value = []
      clearLassoGlowCache()
    }

    // Re-applied move: same re-read as undo, or the block keeps the crop from the old box.
    resampleMosaicAfterMove(movedEntryActions(entry))
    selectEntryActions(entry, 'redo')
    undoStack.push(entry)
    if (incrementalAddAction) {
      const cacheRebuilt = ensureCache()
      if (!cacheRebuilt && cacheCtx) {
        drawActionOn(cacheCtx, incrementalAddAction)
      }
      markHistoryAppendDirty(incrementalAddAction, cacheRebuilt)
    } else {
      invalidateCache()
    }
    previewDirty = true
    markHistoryStacksChanged()
    flushRender()
  }

  function clearAll() {
    const clearedLasers = clearLaserStrokes()
    if (history.length === 0) {
      if (clearedLasers) {
        currentAction.value = null
        previewAction.value = null
        previewDirty = true
        flushRender()
      }
      return
    }
    historyIndexDirty = true

    const entry: UndoEntry = {
      type: 'clear',
      actions: [...history],
      prevUndoStack: [...undoStack],
    }

    history.length = 0
    undoStack.length = 0
    redoStack.length = 0
    clearHitGridState()
    hitGridDirty = false
    hoveredSelectionAction = null
    selectedActions.value = []
    marqueeRect.value = null
    marqueeHits.value = []
    lassoPath.value = null
    lassoHits.value = []
    clearLassoGlowCache()

    undoStack.push(entry)

    invalidateCache()
    resetPreviewDirtyState()
    currentAction.value = null
    previewAction.value = null
    previewDirty = true
    markHistoryStacksChanged()
    flushRender()
  }

  /**
   * Dotted board baked once and reused by every export. Rasterising the dot lattice costs
   * tens of milliseconds on a 4K canvas, which Alt+S cannot spare inside Rust's ink wait.
   */
  let exportBoard: { key: string; canvas: HTMLCanvasElement } | null = null

  function releaseExportBoard() {
    if (!exportBoard) return
    releaseCanvas(exportBoard.canvas)
    exportBoard = null
  }

  function bakedExportBoard(fill: WhiteboardFill, width: number, height: number): HTMLCanvasElement | null {
    const dpr = getEffectiveDpr()
    // Size and scale are part of the key: a resize or DPI change bakes a fresh board.
    // So is where the grid lands, not how it got there: pinning it in place keeps the bake.
    const originX = whiteboardGridAxis(width, dpr, fill.dotOrigin?.x).origin
    const originY = whiteboardGridAxis(height, dpr, fill.dotOrigin?.y).origin
    const key = `${fill.color}|${fill.dotColor}|${width}x${height}@${dpr}+${originX},${originY}`
    if (exportBoard?.key === key) return exportBoard.canvas
    releaseExportBoard()
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    // CPU-backed like the capture export canvas, so blitting it never waits on a GPU readback.
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      releaseCanvas(canvas)
      return null
    }
    paintWhiteboardFill(ctx, fill, width, height, dpr)
    exportBoard = { key, canvas }
    return canvas
  }

  /**
   * Bake the dotted board ahead of an export so the first Alt+S only has to blit it.
   * A plain board (or null) drops the bake: a solid fill needs no cache.
   */
  function prepareExportBackground(fill: WhiteboardFill | null) {
    const canvas = historyCanvasRef.value
    if (!fill?.dotColor || !canvas || canvas.width < 1 || canvas.height < 1) {
      releaseExportBoard()
      return
    }
    bakedExportBoard(fill, canvas.width, canvas.height)
  }

  /** Opaque backdrop under exported ink: a solid color or the whiteboard fill (color + dot grid). */
  function paintExportBackground(
    ctx: CanvasRenderingContext2D,
    background: string | WhiteboardFill,
    width: number,
    height: number,
  ) {
    const fill = typeof background === 'string' ? { color: background, dotColor: null } : background
    const baked = fill.dotColor ? bakedExportBoard(fill, width, height) : null
    if (baked) ctx.drawImage(baked, 0, 0)
    else paintWhiteboardFill(ctx, fill, width, height, getEffectiveDpr())
  }

  /**
   * PNG of the committed ink (plus live laser strokes).
   * `backgroundImage` is stretched under the ink, e.g. the frozen view of static zoom.
   */
  async function exportClipboardPng(background?: string | WhiteboardFill, backgroundImage?: HTMLCanvasElement | null) {
    const canvas = historyCanvasRef.value
    if (!canvas) return null

    const exportCanvas = document.createElement('canvas')
    try {
      exportCanvas.width = canvas.width
      exportCanvas.height = canvas.height
      const ctx = exportCanvas.getContext('2d')
      if (!ctx) throw new Error('Clipboard canvas unavailable')

      if (backgroundImage && backgroundImage.width > 0 && backgroundImage.height > 0) {
        ctx.drawImage(backgroundImage, 0, 0, exportCanvas.width, exportCanvas.height)
      } else if (background) {
        paintExportBackground(ctx, background, exportCanvas.width, exportCanvas.height)
      }
      ctx.drawImage(canvas, 0, 0)

      if (laserStrokes.length > 0) {
        const dpr = getEffectiveDpr()
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        drawLaserStrokes(ctx)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
      }

      const png = await new Promise<Blob>((resolve, reject) => {
        exportCanvas.toBlob((blob) => {
          if (blob?.size && blob.type === 'image/png') resolve(blob)
          else reject(new Error('PNG encoding failed'))
        }, 'image/png')
      })
      return png.arrayBuffer()
    } finally {
      releaseCanvas(exportCanvas)
    }
  }

  /** Pack the canvas pixel buffer to base64 without spreading a giant arg list. */
  function bytesToBase64(bytes: Uint8Array | Uint8ClampedArray) {
    let binary = ''
    const chunk = 0x8000
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
    }
    return btoa(binary)
  }

  /**
   * Export only the non-transparent ink bounds for bake-ink Alt+S.
   * Sparse strokes become a tiny RGBA payload (no full-screen PNG encode).
   */
  function exportCaptureInkLayer(background?: string | WhiteboardFill): {
    rgbaBase64?: string
    pngBase64?: string
    width: number
    height: number
    offsetX: number
    offsetY: number
  } | null {
    const canvas = historyCanvasRef.value
    if (!canvas || canvas.width < 1 || canvas.height < 1) return null

    // Fast path: nothing drawn and no opaque whiteboard background to bake.
    if (!background && history.length === 0 && laserStrokes.length === 0) return null

    const dpr = getEffectiveDpr()
    let readRect: PixelRect = { x: 0, y: 0, w: canvas.width, h: canvas.height }
    if (!background && laserStrokes.length === 0) {
      const scoped = computeHistoryExportRect(history, resolveActionBbox, dpr, canvas.width, canvas.height)
      if (scoped === null) return null
      if (scoped !== 'full') readRect = scoped
    }

    const exportCanvas = document.createElement('canvas')
    exportCanvas.width = readRect.w
    exportCanvas.height = readRect.h
    const ctx = exportCanvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      releaseCanvas(exportCanvas)
      return null
    }

    try {
      // A backdrop always exports the full canvas, so the dot grid stays screen-anchored.
      if (background) paintExportBackground(ctx, background, readRect.w, readRect.h)
      if (readRect.x === 0 && readRect.y === 0 && readRect.w === canvas.width && readRect.h === canvas.height) {
        ctx.drawImage(canvas, 0, 0)
      } else {
        ctx.drawImage(canvas, readRect.x, readRect.y, readRect.w, readRect.h, 0, 0, readRect.w, readRect.h)
      }
      if (laserStrokes.length > 0) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
        drawLaserStrokes(ctx)
        ctx.setTransform(1, 0, 0, 1, 0, 0)
      }

      const imageData = ctx.getImageData(0, 0, readRect.w, readRect.h)
      const bounds = findAlphaBounds(imageData.data, readRect.w, readRect.h)
      if (!bounds) return null

      // Pad for antialiased stroke edges.
      const minX = Math.max(0, bounds.minX - 2)
      const minY = Math.max(0, bounds.minY - 2)
      const maxX = Math.min(readRect.w - 1, bounds.maxX + 2)
      const maxY = Math.min(readRect.h - 1, bounds.maxY + 2)
      const cropW = maxX - minX + 1
      const cropH = maxY - minY + 1
      const offsetX = readRect.x + minX
      const offsetY = readRect.y + minY
      const area = canvas.width * canvas.height
      const cropArea = cropW * cropH
      // Dense fills (whiteboard / huge marks): PNG compresses better than raw IPC.
      if (background || cropArea > area * 0.35) {
        let dataUrl: string
        if (minX === 0 && minY === 0 && cropW === readRect.w && cropH === readRect.h) {
          dataUrl = exportCanvas.toDataURL('image/png')
        } else {
          const croppedCanvas = document.createElement('canvas')
          croppedCanvas.width = cropW
          croppedCanvas.height = cropH
          try {
            const croppedCtx = croppedCanvas.getContext('2d')
            if (!croppedCtx) return null
            croppedCtx.drawImage(exportCanvas, minX, minY, cropW, cropH, 0, 0, cropW, cropH)
            dataUrl = croppedCanvas.toDataURL('image/png')
          } finally {
            releaseCanvas(croppedCanvas)
          }
        }
        const marker = 'base64,'
        const idx = dataUrl.indexOf(marker)
        if (idx < 0) return null
        return {
          pngBase64: dataUrl.slice(idx + marker.length),
          width: cropW,
          height: cropH,
          offsetX,
          offsetY,
        }
      }

      const croppedBytes = cropRgbaSubrect(imageData.data, readRect.w, minX, minY, cropW, cropH)
      return {
        rgbaBase64: bytesToBase64(croppedBytes),
        width: cropW,
        height: cropH,
        offsetX,
        offsetY,
      }
    } finally {
      releaseCanvas(exportCanvas)
    }
  }

  function hardReset() {
    historyIndexDirty = true
    // Keep the vector clipboard (like an OS clipboard) but restart the cascade so
    // the first paste on a fresh canvas lands right next to the pointer origin.
    pasteCascade = 0
    history.length = 0
    undoStack.length = 0
    redoStack.length = 0
    clearLaserStrokes()
    clearHitGridState()
    hitGridDirty = false
    objectEraserBatch = []
    objectEraserRemovedSet = new Set()
    objectEraserProtectedSet = new Set()
    objectEraserIndexSnapshot = null
    objectEraserLastProcessedPt = 0
    selectedActions.value = []
    hoveredSelectionAction = null
    marqueeRect.value = null
    marqueeHits.value = []
    lassoPath.value = null
    lassoHits.value = []
    clearLassoGlowCache()
    draggingActions = []
    draggingSet = new Set()
    clearGroupReshapeState()
    clearReshapeState()
    clearActiveSnap()
    invalidateCache()
    resetPreviewDirtyState()
    currentAction.value = null
    previewAction.value = null
    useDragCanvas = false
    dragOffsetX = 0
    dragOffsetY = 0
    resetLineLockState()
    clearStrokeCanvas()
    releaseOffscreenCanvases()
    previewDirty = true
    markHistoryStacksChanged()
    flushRender()
  }

  /**
   * Move the current scene (actions + undo / redo) aside and start from an empty canvas.
   * The vector clipboard is kept, like `hardReset`. Pair with `restoreScene`.
   */
  function stashScene(): DrawingSceneSnapshot {
    const snapshot: DrawingSceneSnapshot = {
      actions: [...history],
      undo: [...undoStack],
      redo: [...redoStack],
    }
    hardReset()
    return snapshot
  }

  /** Replace whatever is on the canvas with a scene taken by `stashScene`. */
  function restoreScene(snapshot: DrawingSceneSnapshot) {
    hardReset()
    history.push(...snapshot.actions)
    undoStack.push(...(snapshot.undo as UndoEntry[]))
    redoStack.push(...(snapshot.redo as UndoEntry[]))
    // Same bookkeeping as undoing a clear: rebuild hit order and the bitmap cache.
    hitGridDirty = true
    historyIndexDirty = true
    invalidateCache()
    previewDirty = true
    markHistoryStacksChanged()
    flushRender()
  }

  /** Topmost action under `p`. `fillInterior` = false ignores the inside of solid blocks. */
  function findActionAt(p: Point, extraMargin = 0, fillInterior = true): { action: DrawAction; index: number } | null {
    ensureHitGrid()
    ensureHistoryIndex()

    const bucket = hitGrid.get(`${Math.floor(p.x / HIT_GRID_SIZE)},${Math.floor(p.y / HIT_GRID_SIZE)}`)
    /** Topmost translucent fill touched only on its interior, kept while looking for ink below. */
    let translucentFallback: { action: DrawAction; index: number } | null = null
    let bucketPos = bucket ? bucket.length - 1 : -1
    let overflowPos = hitGridOverflow.length - 1

    while (bucketPos >= 0 || overflowPos >= 0) {
      let action: DrawAction
      if (overflowPos < 0) {
        action = bucket![bucketPos--]
      } else if (bucketPos < 0) {
        action = hitGridOverflow[overflowPos--]
      } else {
        const bucketAction = bucket![bucketPos]
        const overflowAction = hitGridOverflow[overflowPos]
        if ((hitGridOrder.get(bucketAction) ?? 0) >= (hitGridOrder.get(overflowAction) ?? 0)) {
          action = bucket![bucketPos--]
        } else {
          action = hitGridOverflow[overflowPos--]
        }
      }

      const index = liveHistoryIndex(action)
      if (index === -1) continue
      if (!hitTestAction(action, p, extraMargin, fillInterior)) continue

      const interiorOnly = fillInterior && isFilledShape(action) && !hitTestAction(action, p, extraMargin, false)
      if (!interiorOnly) return { action, index }
      // Ink showing through a translucent fill wins over the fill, the same rule the
      // object eraser follows. A solid block hides what lies below, so the search stops.
      if (shapeFillAlpha(action) >= 1) return translucentFallback ?? { action, index }
      translucentFallback ??= { action, index }
    }

    return translucentFallback
  }

  function removeAction(index: number) {
    if (index >= 0 && index < history.length) {
      const action = history[index]
      history.splice(index, 1)
      historyIndexDirty = true
      deleteActionFromHitGrid(action)
      pruneSelection([action])
      undoStack.push({ type: 'remove', action, index })
      redoStack.length = 0
      invalidateCache()
      markHistoryStacksChanged()
      flushRender()
    }
  }

  function destroy() {
    resetLineLockState()
    if (nudgeResampleTimer != null) {
      clearTimeout(nudgeResampleTimer)
      nudgeResampleTimer = null
    }
    clearLassoGlowCache()
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    stopLaserAnimation()
    laserStrokes.length = 0
    releaseOffscreenCanvases()
    // Not part of the scene: a hard reset keeps it, the whiteboard owner drops it.
    releaseExportBoard()
    cachedDpr = 0
    cachedDprCanvasW = 0
    cachedDprCssW = 0
    historyCtx = null
    previewCtx = null
    inkLiveAction = null
    inkTailPath = null
    historyDirtyRect = null
    prevPreviewDirtyRect = null
    previewCanvasBlank = true
    inkPreviewIncremental = false
    inkPrevTailRect = null
    inkCurTailRect = null
    inkNewlyFrozenRect = null
    objectEraserBatch = []
    objectEraserRemovedSet = new Set()
    objectEraserProtectedSet = new Set()
    objectEraserIndexSnapshot = null
    objectEraserLastProcessedPt = 0
  }

  return {
    currentTool,
    currentColor,
    setColor,
    lineWidth,
    lineWidths,
    setLineWidths,
    setLineWidth,
    angleSnapStep,
    /** Existing endpoint the active line / arrow endpoint is currently snapped to. */
    snapAnchor,
    eraserMode,
    setEraserMode,
    laserMode,
    setLaserMode,
    shapeDashStyle,
    setShapeDashStyle,
    cycleSelectedDashStyle,
    shapeFill,
    setShapeFill,
    cycleSelectedFill,
    shapeBorderless,
    setShapeBorderless,
    toggleSelectedBorder,
    shapeFillMode,
    setShapeFillMode,
    mosaicGrain,
    setMosaicGrain,
    shapeFillColor,
    setShapeFillColor,
    toggleShapeMosaic,
    setSelectedColor,
    cycleSelectedColor,
    setSelectedFillColor,
    cycleSelectedFillColor,
    setSelectedLineWidth,
    nudgeSelected,
    isDrawing,
    /** True after a still hold locked the active pen/highlighter stroke to a line. */
    isStrokeLineLocked: () => strokeLineLocked,
    /** Active stroke width (for tests / diagnostics); null when not drawing. */
    getActiveStrokeLineWidth: () => currentAction.value?.lineWidth ?? null,
    getActiveStrokeColor: () => currentAction.value?.color ?? null,
    getActiveStrokeFillColor: () => currentAction.value?.fillColor ?? null,
    getActiveStrokePointerType: () => currentAction.value?.pointerType ?? null,
    getActiveStrokeFirstPoint: () => {
      const pts = currentAction.value?.points
      if (!pts || pts.length === 0) return null
      // 只有 ink 工具带 `t`；条件展开保持无时间戳时的旧返回形状。
      return { x: pts[0].x, y: pts[0].y, ...(pts[0].t != null ? { t: pts[0].t } : {}) }
    },
    getActiveStrokePointCount: () => currentAction.value?.points.length ?? 0,
    getStrokeSamplingStats: () => ({
      minDistSq: getMinDistSq(),
      viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio || 1 },
    }),
    startDraw,
    draw,
    drawBatch,
    endDraw,
    cancelDraw,
    findActionAt,
    findActionsInRect,
    removeAction,
    removeSelected,
    copySelection,
    pasteClipboard,
    hasCopiedActions,
    selectedActions,
    marqueeRect,
    marqueeHits,
    lassoPath,
    lassoHits,
    selectionMode,
    setSelectionMode,
    cycleSelectionMode,
    clearSelection,
    setSelection,
    setSelectionHover,
    pushSelectionUndo,
    selectAll,
    areAllActionsSelected,
    toggleSelectAll,
    toggleInSelection,
    isActionSelected,
    findSelectedActionAt,
    setMarqueeRect,
    setLassoPath,
    setLassoHits,
    findActionsInLasso,
    addTextAction,
    addStampAction,
    undo,
    redo,
    canUndo,
    canRedo,
    canClear,
    clearAll,
    exportClipboardPng,
    exportCaptureInkLayer,
    prepareExportBackground,
    hardReset,
    stashScene,
    restoreScene,
    redrawAll,
    beginDrag,
    beginDragMany,
    updateDragOffset,
    endDrag,
    cancelDrag,
    findReshapeHandleAt,
    findGroupReshapeHandleAt,
    isPointInsideSelectionGroup,
    beginReshape,
    beginGroupReshape,
    updateReshape,
    endReshape,
    cancelReshape,
    destroy,
    setAngleSnapStep,
    setReverseArrowDirection,
    setInkTaper,
  }
}
