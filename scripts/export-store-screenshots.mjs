/**
 * Export store-screenshot HTML scenes to marketing PNGs at 2880×1620 (1.5× of 1920×1080)
 * plus square and vertical brand covers. Uses local Chrome/Edge via CDP (zero extra deps).
 *
 * Usage: node scripts/export-store-screenshots.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launchHeadlessChrome } from './lib/chrome-cdp.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const scenes = path.join(root, 'assets', 'store-screenshots')

/** @type {{ html: string, outs: string[], width?: number, height?: number, scale?: number }[]} */
const jobs = [
  // English shots are shared by README and the website: one copy, in docs/assets/.
  { html: 'scene0-hero-en.html', outs: ['docs/assets/hero.png'] },
  { html: 'scene0-hero.html', outs: ['assets/MarkerOn.png'] },
  { html: 'scene1-desktop-en.html', outs: ['assets/desktop-annotation.png'] },
  { html: 'scene1-desktop.html', outs: ['assets/桌面标注场景.png'] },
  { html: 'scene2-tools-en.html', outs: ['docs/assets/tools.png'] },
  { html: 'scene2-tools.html', outs: ['assets/十种标注工具.png'] },
  { html: 'scene3-panel-en.html', outs: ['docs/assets/settings.png'] },
  { html: 'scene3-panel.html', outs: ['assets/设置面板.png'] },
  { html: 'scene4-shortcuts-en.html', outs: ['docs/assets/shortcuts.png'] },
  { html: 'scene4-shortcuts.html', outs: ['assets/快捷键一览.png'] },
  { html: 'scene5-settings-en.html', outs: ['docs/assets/settings-window.png'] },
  { html: 'scene5-settings.html', outs: ['assets/设置窗口.png'] },
  { html: 'scene6-stroke-en.html', outs: ['docs/assets/stroke-styles.png'] },
  { html: 'scene6-stroke.html', outs: ['assets/线型与线宽.png'] },
  { html: 'scene7-whiteboard-en.html', outs: ['docs/assets/whiteboard.png'] },
  { html: 'scene7-whiteboard.html', outs: ['assets/白板模式.png'] },
  { html: 'scene8-precision-en.html', outs: ['docs/assets/precision-editing.png'] },
  { html: 'scene8-precision.html', outs: ['assets/编辑与精修.png'] },
  { html: 'scene9-capture-pin-en.html', outs: ['docs/assets/capture-pin.png'] },
  { html: 'scene9-capture-pin.html', outs: ['assets/截图与贴图.png'] },
  { html: 'scene10-zoom-en.html', outs: ['docs/assets/screen-zoom.png'] },
  { html: 'scene10-zoom.html', outs: ['assets/屏幕放大.png'] },
  // Brand covers (square & vertical at 1× and 2×)
  { html: 'cover-square.html', outs: ['assets/酷图_1080x1080.png'], width: 1080, height: 1080, scale: 1 },
  { html: 'cover-square.html', outs: ['assets/酷图_2160x2160.png'], width: 1080, height: 1080, scale: 2 },
  { html: 'cover-vertical.html', outs: ['assets/招贴画_720x1080.png'], width: 720, height: 1080, scale: 1 },
  { html: 'cover-vertical.html', outs: ['assets/招贴画_1440x2160.png'], width: 720, height: 1080, scale: 2 },
]

const chrome = await launchHeadlessChrome({ width: 1920, height: 1080, deviceScaleFactor: 1.5 })
try {
  let curW = 1920
  let curH = 1080
  let curScale = 1.5

  for (const job of jobs) {
    const w = job.width ?? 1920
    const h = job.height ?? 1080
    const s = job.scale ?? 1.5
    if (w !== curW || h !== curH || s !== curScale) {
      await chrome.setViewport(w, h, s)
      curW = w
      curH = h
      curScale = s
    }

    const htmlPath = path.join(scenes, job.html)
    const url = pathToFileURL(htmlPath).href
    console.log('render', job.html, `${w * s}x${h * s}`)
    await chrome.goto(url, 160)
    const buf = await chrome.screenshot({ clip: { x: 0, y: 0, width: w, height: h } })
    for (const out of job.outs) {
      const dest = path.join(root, out)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.writeFileSync(dest, buf)
      console.log('  ->', out, `(${buf.length} bytes)`)
    }
  }
} finally {
  await chrome.close()
}
console.log('done')
