/**
 * Capture the real Alt+S CaptureOverlay toolbar + secondary property sub-bar at 2× Retina.
 * Usage: node scripts/shot-capture-bar.mjs
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchHeadlessChrome } from './lib/chrome-cdp.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 1431

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url)
      if (res.ok || res.status === 404) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`Timed out waiting for Vite at ${url}`)
}

const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
const proc = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
  cwd: root,
  stdio: 'ignore',
})
const baseUrl = `http://127.0.0.1:${PORT}`

try {
  await waitForServer(baseUrl)
  const chrome = await launchHeadlessChrome({ width: 1100, height: 760, deviceScaleFactor: 2 })
  try {
    await chrome.setTransparentBackground(true)
    for (const [locale, suffix] of [
      ['zh-CN', 'zh'],
      ['en', 'en'],
    ]) {
      const url = `${baseUrl}/assets/store-screenshots/capture-shot.html?locale=${locale}`
      await chrome.goto(url, 800)
      const state = await chrome.evaluate(`new Promise((resolve) => {
        const deadline = Date.now() + 15000
        let dragged = false
        const step = () => {
          const stack = document.querySelector('.capture-toolbar-stack')
          if (stack) {
            const arrowBtn = document.querySelector('[data-capture-tool="arrow"]')
            arrowBtn?.click()
            setTimeout(() => resolve({ ok: true, sub: !!document.querySelector('.capture-subbar') }), 450)
            return
          }
          const readyEl = document.querySelector('.capture-selection, .capture-hint')
          const rootEl = document.querySelector('.capture-root')
          if (readyEl && rootEl && !dragged) {
            dragged = true
            const ev = (type, x, y, buttons) =>
              new PointerEvent(type, {
                bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse',
                button: 0, buttons, clientX: x, clientY: y,
              })
            rootEl.dispatchEvent(ev('pointerdown', 180, 120, 1))
            rootEl.dispatchEvent(ev('pointermove', 840, 420, 1))
            rootEl.dispatchEvent(ev('pointerup', 840, 420, 0))
          }
          if (Date.now() > deadline) {
            resolve({ ok: false, html: document.body.innerHTML.slice(0, 400) })
            return
          }
          setTimeout(step, 180)
        }
        step()
      })`)
      console.log('capture state', locale, state)
      if (!state.ok) throw new Error('CaptureOverlay toolbar did not appear: ' + state.html)
      const shot = await chrome.screenshotSelector('.capture-toolbar-stack', { pad: 8 })
      const relOut = `assets/store-screenshots/capture-bar-${suffix}.png`
      fs.writeFileSync(path.join(root, relOut), shot.buffer)
      console.log('capture-bar', locale, shot.box, '->', relOut, `(${shot.buffer.length} bytes)`)
    }
  } finally {
    await chrome.close()
  }
} finally {
  proc.kill()
}
