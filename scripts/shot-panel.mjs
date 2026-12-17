/**
 * Capture authentic 2× Retina renders of MarkerOn's live Vue UI components:
 *   1. `ToolToolbar.vue` (standaloneWindow: true — both compact & expanded, zh-CN & en)
 *   2. `CaptureOverlay.vue` (real Alt+S capture toolbar + property sub-bar, zh-CN & en)
 *   3. `SettingsView.vue` (660×500 @ 2×, zh-CN & en)
 *
 * Usage: node scripts/shot-panel.mjs
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchHeadlessChrome } from './lib/chrome-cdp.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 1429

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
  throw new Error(`Timed out waiting for Vite dev server at ${url}`)
}

async function withViteServer(fn) {
  if (process.env.VITE_URL) return fn(process.env.VITE_URL.replace(/\/$/, ''))

  const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')
  const proc = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    cwd: root,
    stdio: 'ignore',
  })
  const baseUrl = `http://127.0.0.1:${PORT}`
  try {
    await waitForServer(baseUrl)
    return await fn(baseUrl)
  } finally {
    proc.kill()
  }
}

await withViteServer(async (baseUrl) => {
  const chrome = await launchHeadlessChrome({ width: 520, height: 1000, deviceScaleFactor: 2 })
  try {
    // 1. Capture real standalone ToolToolbar (both compact and expanded)
    await chrome.setViewport(520, 1000, 2)
    await chrome.setTransparentBackground(true)
    for (const [locale, suffix] of [
      ['zh-CN', 'zh'],
      ['en', 'en'],
    ]) {
      // Compact (default real floating toolbar)
      const compactUrl = `${baseUrl}/assets/store-screenshots/panel-shot.html?locale=${locale}&tool=pen&color=%23FF3B30&expanded=0`
      await chrome.goto(compactUrl, 700)
      const compactShot = await chrome.screenshotSelector('.overlay-panel-surface')
      const compactOut = `assets/store-screenshots/panel-compact-${suffix}.png`
      fs.writeFileSync(path.join(root, compactOut), compactShot.buffer)
      console.log('panel-compact', locale, compactShot.box, '->', compactOut, `(${compactShot.buffer.length} bytes)`)

      // Expanded (real floating toolbar expanded)
      const expUrl = `${baseUrl}/assets/store-screenshots/panel-shot.html?locale=${locale}&tool=pen&color=%23FF3B30&expanded=1`
      await chrome.goto(expUrl, 700)
      await chrome.evaluate(`(() => {
        const b = [...document.querySelectorAll('button')].find((x) => /展开|更多|Expand|More/.test(x.textContent || ''))
        b?.click()
      })()`)
      await new Promise((r) => setTimeout(r, 450))
      const expShot = await chrome.screenshotSelector('.overlay-panel-surface')
      const expOut = `assets/store-screenshots/panel-${suffix}.png`
      fs.writeFileSync(path.join(root, expOut), expShot.buffer)
      console.log('panel-expanded', locale, expShot.box, '->', expOut, `(${expShot.buffer.length} bytes)`)
    }

    // 2. Capture real Alt+S CaptureOverlay toolbar + property sub-bar
    await chrome.setViewport(1100, 760, 2)
    await chrome.setTransparentBackground(true)
    for (const [locale, suffix] of [
      ['zh-CN', 'zh'],
      ['en', 'en'],
    ]) {
      const capUrl = `${baseUrl}/assets/store-screenshots/capture-shot.html?locale=${locale}`
      await chrome.goto(capUrl, 600)
      // Wait for CaptureOverlay to become ready (.capture-selection or .capture-hint),
      // then drag a selection so .capture-toolbar-stack mounts, and click Arrow to open sub-bar.
      await chrome.evaluate(`new Promise((resolve) => {
        const deadline = Date.now() + 12000
        let dragged = false
        const step = () => {
          const stack = document.querySelector('.capture-toolbar-stack')
          if (stack) {
            const arrowBtn = document.querySelector('[data-capture-tool="arrow"]')
            arrowBtn?.click()
            setTimeout(resolve, 450)
            return
          }
          const readyEl = document.querySelector('.capture-selection, .capture-hint')
          const rootEl = document.querySelector('.capture-root')
          if (readyEl && rootEl && !dragged) {
            dragged = true
            const ev = (type, x, y, buttons) =>
              new PointerEvent(type, {
                bubbles: true,
                cancelable: true,
                pointerId: 1,
                pointerType: 'mouse',
                button: 0,
                buttons,
                clientX: x,
                clientY: y,
              })
            rootEl.dispatchEvent(ev('pointerdown', 180, 120, 1))
            rootEl.dispatchEvent(ev('pointermove', 840, 420, 1))
            rootEl.dispatchEvent(ev('pointerup', 840, 420, 0))
          }
          if (Date.now() > deadline) return resolve()
          setTimeout(step, 180)
        }
        step()
      })`)
      const capShot = await chrome.screenshotSelector('.capture-toolbar-stack', { pad: 8 })
      const capOut = `assets/store-screenshots/capture-bar-${suffix}.png`
      fs.writeFileSync(path.join(root, capOut), capShot.buffer)
      console.log('capture-bar', locale, capShot.box, '->', capOut, `(${capShot.buffer.length} bytes)`)
    }

    // 3. Capture real SettingsView (660×500 @2x)
    await chrome.setViewport(660, 500, 2)
    await chrome.setTransparentBackground(false)
    for (const [locale, relOut] of [
      ['zh-CN', 'assets/store-screenshots/settings-window-zh.png'],
      ['en', 'assets/store-screenshots/settings-window-en.png'],
    ]) {
      const url = `${baseUrl}/assets/store-screenshots/settings-shot.html?locale=${locale}#settings`
      await chrome.goto(url, 300)
      await chrome.evaluate(`new Promise((resolve) => {
        const deadline = Date.now() + 12000
        const check = () => {
          if (document.querySelector('aside, nav, button') && document.body.innerText.trim().length > 20) {
            setTimeout(resolve, 400)
            return
          }
          if (Date.now() > deadline) return resolve()
          setTimeout(check, 150)
        }
        check()
      })`)
      const buffer = await chrome.screenshot({ clip: { x: 0, y: 0, width: 660, height: 500 } })
      fs.writeFileSync(path.join(root, relOut), buffer)
      console.log('settings', locale, '->', relOut, `(${buffer.length} bytes)`)
    }
  } finally {
    await chrome.close()
  }
})
