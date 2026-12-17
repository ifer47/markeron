/**
 * Generate all standalone marketing HTML scenes in `assets/store-screenshots/`
 * from the shared MarkerOn Studio design system.
 *
 * Usage: node scripts/generate-marketing-scenes.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildScene0, buildScene1, buildScene2, buildScene3, buildScene4, buildScene5 } from './lib/scenes-core.mjs'
import { buildCover, buildScene6, buildScene7, buildScene8, buildScene9, buildScene10 } from './lib/scenes-features.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'assets', 'store-screenshots')

const pairs = [
  ['scene0-hero', buildScene0],
  ['scene1-desktop', buildScene1],
  ['scene2-tools', buildScene2],
  ['scene3-panel', buildScene3],
  ['scene4-shortcuts', buildScene4],
  ['scene5-settings', buildScene5],
  ['scene6-stroke', buildScene6],
  ['scene7-whiteboard', buildScene7],
  ['scene8-precision', buildScene8],
  ['scene9-capture-pin', buildScene9],
  ['scene10-zoom', buildScene10],
]

for (const [base, builder] of pairs) {
  fs.writeFileSync(path.join(outDir, `${base}.html`), builder('zh-CN'), 'utf8')
  fs.writeFileSync(path.join(outDir, `${base}-en.html`), builder('en'), 'utf8')
  console.log('generated', `${base}.html`, `${base}-en.html`)
}

fs.writeFileSync(
  path.join(outDir, 'cover-square.html'),
  buildCover({ width: 1080, height: 1080, orientation: 'square' }),
  'utf8',
)
fs.writeFileSync(
  path.join(outDir, 'cover-vertical.html'),
  buildCover({ width: 720, height: 1080, orientation: 'vertical' }),
  'utf8',
)
console.log('generated cover-square.html cover-vertical.html')
