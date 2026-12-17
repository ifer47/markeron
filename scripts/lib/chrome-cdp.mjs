/**
 * Minimal zero-dependency Chrome/Edge DevTools Protocol (CDP) screenshot driver.
 * Requires Node 22+ (native WebSocket & fetch) and a local Chromium/Chrome/Edge binary.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'

const CANDIDATE_BROWSERS = [
  process.env.PLAYWRIGHT_CHROMIUM_PATH,
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean)

export function findBrowserBinary() {
  for (const p of CANDIDATE_BROWSERS) {
    if (fs.existsSync(p)) return p
  }
  throw new Error(
    'No Chrome/Edge/Chromium binary found. Set CHROME_PATH or PLAYWRIGHT_CHROMIUM_PATH to a browser executable.',
  )
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      srv.close(() => resolve(addr.port))
    })
  })
}

async function waitForJson(url, timeoutMs = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok) return await res.json()
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(`Timed out waiting for CDP endpoint: ${url}`)
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true })
      this.ws.addEventListener('error', reject, { once: true })
    })
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)))
        else resolve(msg.result)
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params)
      }
    })
  }

  async send(method, params = {}) {
    await this.ready
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set())
    this.listeners.get(event).add(fn)
    return () => this.listeners.get(event)?.delete(fn)
  }

  once(event, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off()
        reject(new Error(`Timed out waiting for CDP event ${event}`))
      }, timeoutMs)
      const off = this.on(event, (params) => {
        clearTimeout(timer)
        off()
        resolve(params)
      })
    })
  }

  close() {
    try {
      this.ws.close()
    } catch {
      // ignore
    }
  }
}

export async function launchHeadlessChrome({ width = 1920, height = 1080, deviceScaleFactor = 1.5 } = {}) {
  const browserPath = findBrowserBinary()
  const port = await getFreePort()
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'markeron-cdp-'))

  const proc = spawn(
    browserPath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      '--disable-background-networking',
      '--disable-extensions',
      '--disable-sync',
      '--metrics-recording-only',
      '--mute-audio',
      '--no-first-run',
      '--no-proxy-server',
      '--allow-file-access-from-files',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )

  try {
    const targets = await waitForJson(`http://127.0.0.1:${port}/json/list`)
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0]
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Could not find a page target in headless browser')
    }

    const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl)
    await cdp.send('Page.enable')
    await cdp.send('Runtime.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor,
      mobile: false,
    })

    const api = {
      async setViewport(w, h, scale = deviceScaleFactor) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: w,
          height: h,
          deviceScaleFactor: scale,
          mobile: false,
        })
      },
      async setTransparentBackground(transparent) {
        await cdp.send(
          'Emulation.setDefaultBackgroundColorOverride',
          transparent ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {},
        )
      },
      async goto(url, waitMs = 300) {
        const loaded = cdp.once('Page.loadEventFired', 8000).catch(() => null)
        await cdp.send('Page.navigate', { url })
        await loaded
        // Wait for DOM & fonts (with a hard cap so external resources never stall capture)
        await Promise.race([
          cdp.send('Runtime.evaluate', {
            expression: `Promise.all([
              document.readyState === 'complete'
                ? Promise.resolve()
                : new Promise((r) => window.addEventListener('load', r, { once: true })),
              document.fonts?.ready || Promise.resolve(),
            ])`,
            awaitPromise: true,
          }),
          new Promise((r) => setTimeout(r, 4000)),
        ])
        if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs))
      },
      async evaluate(expression) {
        const res = await cdp.send('Runtime.evaluate', {
          expression,
          returnByValue: true,
          awaitPromise: true,
        })
        if (res.exceptionDetails) {
          throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails))
        }
        return res.result?.value
      },
      async screenshot({ clip } = {}) {
        const params = { format: 'png' }
        if (clip) params.clip = { ...clip, scale: 1 }
        const { data } = await cdp.send('Page.captureScreenshot', params)
        return Buffer.from(data, 'base64')
      },
      async screenshotSelector(selector, { pad = 0 } = {}) {
        const box = await api.evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)})
          if (!el) return null
          const r = el.getBoundingClientRect()
          return { x: r.x, y: r.y, width: r.width, height: r.height }
        })()`)
        if (!box) throw new Error(`Selector not found: ${selector}`)
        return {
          box,
          buffer: await api.screenshot({
            clip: {
              x: Math.max(0, box.x - pad),
              y: Math.max(0, box.y - pad),
              width: box.width + pad * 2,
              height: box.height + pad * 2,
            },
          }),
        }
      },
      async close() {
        try {
          await cdp.send('Browser.close')
        } catch {
          // ignore
        }
        cdp.close()
        proc.kill()
        await new Promise((r) => setTimeout(r, 300))
        try {
          fs.rmSync(userDataDir, { recursive: true, force: true })
        } catch {
          // ignore Windows temp lock
        }
      },
    }

    return api
  } catch (err) {
    proc.kill()
    fs.rmSync(userDataDir, { recursive: true, force: true })
    throw err
  }
}
