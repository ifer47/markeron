import type { App } from 'vue'
import { logDiagnostic } from './diagnosticEvents'

const MAX_ARG_CHARS = 240
const MAX_STACK_CHARS = 1500
const CONSOLE_DEDUPE_WINDOW_MS = 5000
const MAX_DEDUPE_ENTRIES = 64

let installed = false
let originalConsoleError: ((...args: unknown[]) => void) | null = null
const recentConsoleEvents = new Map<string, number>()

function shouldEmitConsoleEvent(level: 'error' | 'warn', message: string): boolean {
  const now = Date.now()
  const key = `${level}:${message}`
  const last = recentConsoleEvents.get(key)
  if (last !== undefined && now - last < CONSOLE_DEDUPE_WINDOW_MS) {
    return false
  }
  if (recentConsoleEvents.size >= MAX_DEDUPE_ENTRIES) {
    const oldest = recentConsoleEvents.keys().next().value
    if (oldest !== undefined) recentConsoleEvents.delete(oldest)
  }
  recentConsoleEvents.set(key, now)
  return true
}

function stringifyArg(value: unknown): string {
  if (value instanceof Error) {
    return value.message || value.name
  }
  if (typeof value === 'string') return value
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function truncate(text: string, maxChars = MAX_ARG_CHARS): string {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? text
  if (firstLine.length <= maxChars) return firstLine
  return `${firstLine.slice(0, maxChars - 1)}…`
}

function extractStack(value: unknown): string | undefined {
  if (!(value instanceof Error) || !value.stack) return undefined
  const stack = value.stack.trim()
  if (!stack) return undefined
  if (stack.length <= MAX_STACK_CHARS) return stack
  return `${stack.slice(0, MAX_STACK_CHARS - 1)}…`
}

function firstStackFromArgs(args: unknown[]): string | undefined {
  for (const arg of args) {
    const stack = extractStack(arg)
    if (stack) return stack
  }
  return undefined
}

function messageFromArgs(args: unknown[]): string {
  if (args.length === 0) return '(no message)'
  return truncate(args.map(stringifyArg).join(' '))
}

/** Capture console.error / console.warn + uncaught errors into the diagnostic event stream. */
export function installDiagnosticCapture(): void {
  if (installed) return
  installed = true

  const originalError = console.error.bind(console)
  originalConsoleError = originalError
  console.error = (...args: unknown[]) => {
    originalError(...args)
    try {
      const message = messageFromArgs(args)
      if (!shouldEmitConsoleEvent('error', message)) return
      const stack = firstStackFromArgs(args)
      logDiagnostic('console', message, stack ? { stack } : undefined, 'error')
    } catch {
      /* never break the host console */
    }
  }

  const originalWarn = console.warn.bind(console)
  console.warn = (...args: unknown[]) => {
    originalWarn(...args)
    try {
      const message = messageFromArgs(args)
      if (!shouldEmitConsoleEvent('warn', message)) return
      logDiagnostic('console', message, undefined, 'warn')
    } catch {
      /* never break the host console */
    }
  }

  if (typeof window === 'undefined') return

  window.addEventListener('error', (event) => {
    const message =
      event.error instanceof Error ? event.error.message || event.error.name : event.message || 'uncaught error'
    logDiagnostic(
      'runtime',
      truncate(message),
      {
        source: event.filename || undefined,
        line: event.lineno || undefined,
        col: event.colno || undefined,
        stack: extractStack(event.error),
      },
      'error',
    )
  })

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason
    const message = reason instanceof Error ? reason.message || reason.name : truncate(stringifyArg(reason))
    const stack = extractStack(reason)
    logDiagnostic('runtime', `unhandledrejection: ${truncate(message)}`, stack ? { stack } : undefined, 'error')
  })
}

/** Capture uncaught Vue component/lifecycle errors with stack and hook info. */
export function installVueErrorHandler(app: App): void {
  app.config.errorHandler = (err, _instance, info) => {
    const message = err instanceof Error ? err.message || err.name : stringifyArg(err)
    logDiagnostic(
      'runtime',
      `vue error: ${truncate(message)}`,
      {
        info: info || undefined,
        stack: extractStack(err),
      },
      'error',
    )
    const logDev = originalConsoleError ?? console.error.bind(console)
    logDev('[Vue error]', info, err)
  }
}
