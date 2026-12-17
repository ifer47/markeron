# MarkerOn Promotion Asset Guide

Last audited: 2026-12-17 (v2.59.0)

## Recommended Assets

| Use | Asset | Size | Notes |
| :--- | :--- | :--- | :--- |
| Hero / brand | `assets/MarkerOn.png` / `docs/assets/hero.png` | 2880×1620 | Regenerated from `scene0-hero*.html`; embeds real v2.59.0 `panel-{zh,en}.png` |
| Real desktop scenario | `assets/桌面标注场景.png` / `assets/desktop-annotation.png` | 2880×1620 | Regenerated from `scene1-desktop*.html` |
| 11 annotation tools | `assets/十种标注工具.png` / `docs/assets/tools.png` | 2880×1620 | Regenerated from `scene2-tools*.html` (Select/Lasso `V` banner + 10 drawing tools) |
| Floating tool panel | `assets/设置面板.png` / `docs/assets/settings.png` | 2880×1620 | Regenerated from `scene3-panel*.html`; embeds real `panel-{zh,en}.png` with callouts |
| Shortcut reference | `assets/快捷键一览.png` / `docs/assets/shortcuts.png` | 2880×1620 | Regenerated from `scene4-shortcuts*.html` (global, 11 tools, actions, fill/mosaic, zoom & pin) |
| Settings window | `assets/设置窗口.png` / `docs/assets/settings-window.png` | 2880×1620 | Regenerated from `scene5-settings*.html`; embeds real 660×500 @2x `settings-window-{zh,en}.png` (v2.59.0 frameless UI) |
| Strokes, fills & mosaic | `assets/线型与线宽.png` / `docs/assets/stroke-styles.png` | 2880×1620 | Regenerated from `scene6-stroke*.html`; solid/dashed/dotted + brush taper, 5-step fill + mosaic, 9-step width ladder, stamps & laser |
| Whiteboard mode | `assets/白板模式.png` / `docs/assets/whiteboard.png` | 2880×1620 | Regenerated from `scene7-whiteboard*.html`; white vs black canvas side by side |
| Precision editing | `assets/编辑与精修.png` / `docs/assets/precision-editing.png` | 2880×1620 | Regenerated from `scene8-precision*.html`; marquee & lasso select, hold-to-straighten (gentle arcs), auto-contrast text outline, click-through |
| Screenshot & live pin | `assets/截图与贴图.png` / `docs/assets/capture-pin.png` | 2880×1620 | Regenerated from `scene9-capture-pin*.html`; `Alt+S` inline capture annotation & mosaic + `Alt+D` glowing floating pin window |
| Screen zoom (up to 8×) | `assets/屏幕放大.png` / `docs/assets/screen-zoom.png` | 2880×1620 | Regenerated from `scene10-zoom*.html`; `Alt+Shift+Z` ZoomIt-style magnification + live drawing on zoomed view |
| Square cover | `assets/酷图_1080x1080.png` | 1080×1080 | Regenerated from `cover-square.html` with `#3B64FC` brand brush mark |
| High-resolution square | `assets/酷图_2160x2160.png` | 2160×2160 | Same cover at 2× |
| Vertical cover | `assets/招贴画_720x1080.png` | 720×1080 | Regenerated from `cover-vertical.html` (小红书 / 商店 / 社媒) |
| Vertical high-resolution | `assets/招贴画_1440x2160.png` | 1440×2160 | Same vertical cover at 2× |
| Square social cover | `assets/social/click-through-social-square.png` | 1254×1254 | Concept visual for click-through; no text, logo, or version claim |
| Real click-through demo | `docs/assets/click-through-mode.gif` | 720×405 | Real screen recording; re-record via `scripts/recording-to-gif.sh` before major launch pushes |

## Regenerating marketing PNGs

All marketing scenes share one design system (`assets/store-screenshots/studio.css`) and are generated from `scripts/lib/scenes-core.mjs` and `scripts/lib/scenes-features.mjs`. Export uses local Chrome/Edge via CDP (`scripts/lib/chrome-cdp.mjs`, zero extra npm dependencies).

```bash
# 1. Refresh real 2× UI component captures (ToolToolbar + SettingsView, zh-CN & en)
node scripts/shot-panel.mjs

# 2. Regenerate HTML scenes from the shared studio templates (if you edited scripts/lib/scenes-*.mjs)
node scripts/generate-marketing-scenes.mjs

# 3. Export all 2880×1620 scenes + square/vertical brand covers
node scripts/export-store-screenshots.mjs
```

Every screenshot has a single copy: English shots live in `docs/assets/` (shared by README and the website), Chinese shots in `assets/`.
