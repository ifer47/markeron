// @vitest-environment jsdom
import { createApp, nextTick, ref, type App } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ZoomLayer from './ZoomLayer.vue'
import type { ZoomPhase } from '../utils/staticZoom'

describe('ZoomLayer adaptive smoothing quality', () => {
  let host: HTMLDivElement
  let app: App | null = null
  let rafQueue: FrameRequestCallback[] = []
  let rafSeq = 0
  let drawnQualities: ImageSmoothingQuality[] = []

  function createSourceCanvas(width = 1920, height = 1080) {
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    return c
  }

  function createMockCtx() {
    const ctx = {
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high' as ImageSmoothingQuality,
      setTransform: vi.fn(),
      drawImage: vi.fn(() => {
        drawnQualities.push(ctx.imageSmoothingQuality)
      }),
    }
    return ctx as unknown as CanvasRenderingContext2D
  }

  function stepRaf(now: number) {
    const callbacks = rafQueue.splice(0)
    for (const cb of callbacks) cb(now)
  }

  beforeEach(() => {
    host = document.createElement('div')
    document.body.appendChild(host)
    rafQueue = []
    rafSeq = 0
    drawnQualities = []

    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true })
    Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true })
    Object.defineProperty(window, 'devicePixelRatio', { value: 1.5, configurable: true })

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => createMockCtx())
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb)
      return ++rafSeq
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
      rafQueue = []
    })
  })

  afterEach(() => {
    app?.unmount()
    app = null
    host.remove()
    vi.restoreAllMocks()
  })

  it('uses medium quality during entrance/pan motion and finishes every settled frame at high quality', async () => {
    const source = createSourceCanvas()
    const phase = ref<Exclude<ZoomPhase, 'off'>>('pan')
    const zoomRef = ref<InstanceType<typeof ZoomLayer> | null>(null)

    app = createApp({
      components: { ZoomLayer },
      setup() {
        return { source, phase, zoomRef }
      },
      template:
        '<ZoomLayer ref="zoomRef" :source="source" :phase="phase" :initial-focus="{ x: 640, y: 400 }" :initial-scale="2" />',
    })
    app.mount(host)
    await nextTick()

    // Initial mount render paints immediately at high quality.
    expect(drawnQualities).toEqual(['high'])
    drawnQualities = []

    // Drive the entrance zoom animation until it settles.
    let t = 16
    for (let i = 0; i < 40 && rafQueue.length > 0; i++) {
      stepRaf(t)
      t += 16
    }

    expect(rafQueue).toHaveLength(0)
    expect(drawnQualities.length).toBeGreaterThan(2)
    // Intermediate frames use medium; the final settled frame MUST be high.
    expect(drawnQualities.slice(0, -1)).toContain('medium')
    expect(drawnQualities[drawnQualities.length - 1]).toBe('high')

    // At 2x, panning follows the pointer 1:1 (no easing), so a move paints once directly at high quality.
    drawnQualities = []
    const canvas = host.querySelector('canvas')!
    canvas.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 700, clientY: 420 }))
    stepRaf(t)
    t += 16
    expect(rafQueue).toHaveLength(0)
    expect(drawnQualities).toEqual(['high'])

    // Zoom in above 2x so pan smoothing is active: motion uses medium and settles at high.
    zoomRef.value!.zoomBy(1, 4)
    for (let i = 0; i < 60 && rafQueue.length > 0; i++) {
      stepRaf(t)
      t += 16
    }
    drawnQualities = []
    canvas.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 1100, clientY: 650 }))
    for (let i = 0; i < 60 && rafQueue.length > 0; i++) {
      stepRaf(t)
      t += 16
    }
    expect(rafQueue).toHaveLength(0)
    expect(drawnQualities.length).toBeGreaterThan(1)
    expect(drawnQualities.slice(0, -1)).toContain('medium')
    expect(drawnQualities[drawnQualities.length - 1]).toBe('high')
  })

  it('renders at high quality immediately when locking mid-animation or switching to draw phase', async () => {
    const source = createSourceCanvas()
    const phase = ref<Exclude<ZoomPhase, 'off'>>('pan')
    const zoomRef = ref<InstanceType<typeof ZoomLayer> | null>(null)

    app = createApp({
      components: { ZoomLayer },
      setup() {
        return { source, phase, zoomRef }
      },
      template:
        '<ZoomLayer ref="zoomRef" :source="source" :phase="phase" :initial-focus="{ x: 640, y: 400 }" :initial-scale="2.5" />',
    })
    app.mount(host)
    await nextTick()
    drawnQualities = []

    // One mid-animation frame runs at medium.
    stepRaf(16)
    expect(drawnQualities).toEqual(['medium'])

    // Exporting via viewCanvas() mid-animation repaints a crisp high-quality frame immediately.
    drawnQualities = []
    expect(zoomRef.value!.viewCanvas()).not.toBeNull()
    expect(drawnQualities).toEqual(['high'])

    // Locking mid-animation must immediately cancel rAF and paint a crisp high-quality frame.
    drawnQualities = []
    zoomRef.value!.lockAtPointer()
    expect(rafQueue).toHaveLength(0)
    expect(drawnQualities).toEqual(['high'])

    // Switching phase directly to 'draw' while a wheel animation is scheduled must also land on high.
    phase.value = 'pan'
    await nextTick()
    zoomRef.value!.zoomBy(1)
    phase.value = 'draw'
    await nextTick()
    drawnQualities = []
    stepRaf(32)
    expect(rafQueue).toHaveLength(0)
    expect(drawnQualities).toEqual(['high'])
  })

  it('animates out smoothly and finishes at high quality', async () => {
    const source = createSourceCanvas()
    const phase = ref<Exclude<ZoomPhase, 'off'>>('pan')
    const zoomRef = ref<InstanceType<typeof ZoomLayer> | null>(null)

    app = createApp({
      components: { ZoomLayer },
      setup() {
        return { source, phase, zoomRef }
      },
      template:
        '<ZoomLayer ref="zoomRef" :source="source" :phase="phase" :initial-focus="{ x: 640, y: 400 }" :initial-scale="2" />',
    })
    app.mount(host)
    await nextTick()
    let t = 16
    for (let i = 0; i < 40 && rafQueue.length > 0; i++) {
      stepRaf(t)
      t += 16
    }

    drawnQualities = []
    let resolved = false
    const outPromise = zoomRef.value!.animateOut().then(() => {
      resolved = true
    })
    for (let i = 0; i < 40 && rafQueue.length > 0; i++) {
      stepRaf(t)
      t += 16
    }
    await outPromise
    expect(resolved).toBe(true)
    expect(drawnQualities.length).toBeGreaterThan(1)
    expect(drawnQualities[drawnQualities.length - 1]).toBe('high')
  })
})
