/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))

vi.mock('@tauri-apps/api/core', () => ({ invoke }))

import { sampleDesktopRegion } from './desktopSample'

interface CanvasContextStub {
  width: number
  height: number
  drawImage: ReturnType<typeof vi.fn>
  putImageData: ReturnType<typeof vi.fn>
}

interface ImageDataLike {
  data: Uint8ClampedArray
  width: number
  height: number
}

let canvases: CanvasContextStub[] = []

/** `sample_region` IPC body: `[width u32 LE][height u32 LE][RGBA8]`. */
function regionFrame(width: number, height: number): ArrayBuffer {
  const buffer = new ArrayBuffer(8 + width * height * 4)
  const view = new DataView(buffer)
  view.setUint32(0, width, true)
  view.setUint32(4, height, true)
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < width * height * 4; i++) bytes[8 + i] = i % 256
  return buffer
}

beforeEach(() => {
  invoke.mockReset()
  canvases = []
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const context: CanvasContextStub = {
      width: this.width,
      height: this.height,
      drawImage: vi.fn(),
      putImageData: vi.fn(),
    }
    canvases.push(context)
    return context as unknown as CanvasRenderingContext2D
  })
  class StubImageData implements ImageDataLike {
    data: Uint8ClampedArray
    width: number
    height: number
    constructor(data: Uint8ClampedArray, width: number, height: number) {
      this.data = data
      this.width = width
      this.height = height
    }
  }
  // jsdom has no ImageData; the adapter only constructs one from the decoded frame.
  vi.stubGlobal('ImageData', StubImageData)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('sampleDesktopRegion', () => {
  it('sends the region and the overlay viewport in camelCase and paints the decoded frame', async () => {
    invoke.mockResolvedValueOnce(regionFrame(4, 2))

    const result = await sampleDesktopRegion({ x: 10.5, y: 20, width: 200, height: 100 })

    expect(invoke).toHaveBeenCalledTimes(1)
    const [command, payload] = invoke.mock.calls[0] as [string, { request: Record<string, unknown> }]
    expect(command).toBe('sample_region')
    expect(payload.request).toEqual({
      x: 10.5,
      y: 20,
      width: 200,
      height: 100,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      allowHide: true,
    })
    expect(result?.width).toBe(4)
    expect(result?.height).toBe(2)
    expect(canvases[0].putImageData).toHaveBeenCalledTimes(1)
    const image = canvases[0].putImageData.mock.calls[0][0] as ImageDataLike
    expect(image.width).toBe(4)
    expect(image.height).toBe(2)
    expect(Array.from(image.data.slice(0, 8))).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  })

  it('forbids hiding the overlay for a live preview read', async () => {
    invoke.mockResolvedValueOnce(regionFrame(2, 2))

    await sampleDesktopRegion({ x: 0, y: 0, width: 10, height: 10 }, { requireExclusion: true })

    const payload = invoke.mock.calls[0][1] as { request: Record<string, unknown> }
    expect(payload.request.allowHide).toBe(false)
  })

  it('returns null for a failed read, a malformed frame, or a missing 2D context', async () => {
    invoke.mockRejectedValueOnce(new Error('A screen read is already in progress'))
    await expect(sampleDesktopRegion({ x: 0, y: 0, width: 5, height: 5 })).resolves.toBeNull()

    invoke.mockResolvedValueOnce(new ArrayBuffer(3))
    await expect(sampleDesktopRegion({ x: 0, y: 0, width: 5, height: 5 })).resolves.toBeNull()

    invoke.mockResolvedValueOnce(regionFrame(2, 2))
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null)
    await expect(sampleDesktopRegion({ x: 0, y: 0, width: 5, height: 5 })).resolves.toBeNull()
  })

  it('down-samples a crop whose longest side is over 512 px', async () => {
    invoke.mockResolvedValueOnce(regionFrame(600, 300))

    const result = await sampleDesktopRegion({ x: 0, y: 0, width: 600, height: 300 })

    expect(result?.width).toBe(512)
    expect(result?.height).toBe(256)
    // The first canvas is the decoded frame; the second is the shrunk copy.
    expect(canvases).toHaveLength(2)
    const source = canvases[1].drawImage.mock.calls[0][0] as HTMLCanvasElement
    expect(source.width).toBe(600)
    expect(source.height).toBe(300)
    expect(canvases[1].drawImage.mock.calls[0].slice(1)).toEqual([0, 0, 512, 256])
  })
})
