/** @vitest-environment jsdom */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { DiagnosticEvent } from '../types/diagnostics'

const invoke = vi.hoisted(() => vi.fn((_command: string, _args?: unknown): Promise<void> => Promise.resolve()))

vi.mock('@tauri-apps/api/core', () => ({ invoke }))

function forwardedEvents(): DiagnosticEvent[] {
  return invoke.mock.calls.map((call) => (call[1] as { event: DiagnosticEvent }).event)
}

const nativeError = console.error
const nativeWarn = console.warn

describe('installDiagnosticCapture', () => {
  beforeEach(() => {
    vi.resetModules()
    invoke.mockClear()
    console.error = nativeError
    console.warn = nativeWarn
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
  })

  afterEach(() => {
    console.error = nativeError
    console.warn = nativeWarn
  })

  it('forwards console.error with stack into diagnostic events', async () => {
    const { installDiagnosticCapture } = await import('./installDiagnosticCapture')
    installDiagnosticCapture()

    console.error('toolbar config failed', new Error('boom'))

    const events = forwardedEvents()
    const errorEvent = events.find((e) => e.category === 'console' && e.level === 'error')
    expect(errorEvent).toBeDefined()
    expect(errorEvent?.message).toContain('toolbar config failed')
    expect(typeof errorEvent?.detail?.stack).toBe('string')
  })

  it('forwards console.warn into diagnostic events', async () => {
    const { installDiagnosticCapture } = await import('./installDiagnosticCapture')
    installDiagnosticCapture()

    console.warn('deprecated option used')

    const events = forwardedEvents()
    expect(events.some((e) => e.category === 'console' && e.level === 'warn')).toBe(true)
    expect(events.some((e) => e.message.includes('deprecated option used'))).toBe(true)
  })

  it('dedupes repeated console.warn messages within the window', async () => {
    const { installDiagnosticCapture } = await import('./installDiagnosticCapture')
    installDiagnosticCapture()

    console.warn('noisy warning')
    console.warn('noisy warning')
    console.warn('noisy warning')

    const warnEvents = forwardedEvents().filter((e) => e.category === 'console' && e.level === 'warn')
    expect(warnEvents).toHaveLength(1)
  })

  it('installVueErrorHandler captures Vue errors once with info and stack', async () => {
    const { installDiagnosticCapture, installVueErrorHandler } = await import('./installDiagnosticCapture')
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      installDiagnosticCapture()
      const fakeApp = { config: {} as { errorHandler?: (err: unknown, instance: unknown, info: string) => void } }
      installVueErrorHandler(fakeApp as unknown as import('vue').App)

      fakeApp.config.errorHandler?.(new Error('render crashed'), null, 'render function')
    } finally {
      errorSpy.mockRestore()
    }

    const events = forwardedEvents()
    expect(events).toHaveLength(1)
    expect(events[0]?.category).toBe('runtime')
    expect(events[0]?.message).toContain('render crashed')
    expect(events[0]?.level).toBe('error')
    expect(events[0]?.detail?.info).toBe('render function')
    expect(typeof events[0]?.detail?.stack).toBe('string')
  })
})
