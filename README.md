<div align="center">
  <img src=".github/assets/icon.png" width="80" height="80" alt="MarkerOn icon" />
  <h1>MarkerOn</h1>
  <p>
    <a href="./README_zh.md">中文</a>
  </p>
  <p>
    <a href="https://github.com/ifer47/markeron/actions/workflows/ci.yml"><img src="https://github.com/ifer47/markeron/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/github/v/tag/ifer47/markeron?label=latest&color=blue" alt="Release" /></a>
    <a href="https://github.com/ifer47/markeron/releases"><img src="https://img.shields.io/endpoint?url=https://markeron.cn/downloads.json" alt="Downloads" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License" /></a>
    <a href="https://github.com/ifer47/markeron/stargazers"><img src="https://img.shields.io/github/stars/ifer47/markeron?style=social" alt="Stars" /></a>
    <a href="https://markeron.cn/"><img src="https://img.shields.io/badge/website-docs-0ea5e9" alt="Website" /></a>
    <a href="https://www.bilibili.com/video/BV17ygy67ETV"><img src="https://img.shields.io/badge/Bilibili-tutorial(CN)-fb7299" alt="Bilibili tutorial (Chinese)" /></a>
  </p>
  <p><strong>Lightweight screen annotation tool</strong> (~1.5 MB) — press a hotkey (<strong>keyboard-first</strong>) to instantly draw, highlight, and annotate anywhere on your desktop. Built for demos, teaching, meetings, and screen recording. <strong>Free &amp; open source.</strong></p>
</div>


<p align="center">
  <img src="docs/assets/hero.png" width="720" alt="MarkerOn" />
</p>

**Contents:** [Download](#download) · [Quick Start](#quick-start) · [Features](#features) · [Shortcuts](#keyboard-shortcuts) · [Feedback](#feedback--issues) · [Development](#development)

## Download

<p>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/Windows-x64-0078D4?logo=windows&logoColor=white" alt="Windows" /></a>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/macOS-ARM64-000000?logo=apple&logoColor=white" alt="macOS ARM64" /></a>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/macOS-x64-666666?logo=apple&logoColor=white" alt="macOS x64" /></a>
  <a href="https://get.microsoft.com/installer/download/9n6623x973jv?referrer=appbadge"><img src="https://img.shields.io/badge/Microsoft_Store-MarkerOn-0078D4?logo=microsoftstore&logoColor=white" alt="Microsoft Store" /></a>
</p>

**[Download Latest Release](https://github.com/ifer47/markeron/releases/latest)** — pick the installer for your platform from the assets list. Windows also ships a **portable zip** (`*_x64_portable.zip`): extract and run — config stays under `data\` next to the exe (no AppData).

Updates keep your existing shortcuts, appearance, brush widths, and toolbar position. Switching between the installer, Microsoft Store, and portable builds also migrates the previous config automatically.

Windows users can also install the Microsoft Store version with WinGet:

```powershell
winget install --id 9N6623X973JV --source msstore
```

> Official downloads are GitHub Releases and Microsoft Store. Third-party mirrors may be outdated or repackaged.

## Quick Start

1. **Install and launch** — MarkerOn runs in the **system tray**; no window appears.
2. **Enter annotation mode** — press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> (<kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> on macOS).
3. **Draw, then click through** — use number keys and <kbd>V</kbd> (Select) for tools; press <kbd>X</kbd> to interact with apps below while keeping annotations visible; press <kbd>Esc</kbd> to exit.

> **New here?** Press <kbd>Space</kbd> for the toolbar. See [Keyboard Shortcuts](#keyboard-shortcuts) for the full list.

## Features

- **Lightweight & fast** — ~1.5 MB installer (Rust + Canvas), minimal memory; runs quietly in the system tray (no extra daemons or telemetry)
- **Annotate anywhere** — draw over any app, including the taskbar
- **Screenshot & pin** — press <kbd>Alt</kbd> + <kbd>S</kbd> to freeze the screen and select a region, then copy it or pin it above other apps (double-click the selection to pin); press <kbd>Alt</kbd> + <kbd>D</kbd> to pin an image from the clipboard
- **Screen zoom** — press <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> (or the toolbar's magnifier button / the tray menu) to freeze the screen and magnify it (up to 8×, like ZoomIt): move to pan, scroll to zoom, click to draw on the zoomed view, <kbd>Esc</kbd> to pan again (what you drew moves with the image), <kbd>Esc</kbd> once more to go back with your earlier annotations intact
- **Live pins** — scroll over a pin to zoom around the pointer, <kbd>Ctrl</kbd>/<kbd>Command</kbd> + scroll to change opacity, <kbd>L</kbd> to lock its position, and <kbd>Ctrl</kbd>/<kbd>Command</kbd> + <kbd>0</kbd> to reset the view
- **11 tools** — select, pen, highlighter, laser, arrow, rectangle, ellipse, line, eraser, text, stamp
- **Stroke styles** — press <kbd>D</kbd> to cycle solid → dashed → dotted (<kbd>Shift</kbd>+<kbd>D</kbd> reverses) for pen, line, arrow, rectangle, and ellipse
- **Shape fill** — press <kbd>F</kbd> to step rectangles and ellipses through outline → 25% → 50% → 75% → solid (<kbd>Shift</kbd>+<kbd>F</kbd> reverses): translucent fills highlight an area without hiding it, solid fills cover content on screen; filled shapes start without a border, and <kbd>B</kbd> shows or hides it for a clean highlight block; on a mosaic mask, <kbd>F</kbd> returns it to a color fill; with a selection, edits the selected shapes
- **Hold to straighten** — while drawing with pen/highlighter, hold still ~0.5s to lock into a straight line and keep dragging to preview (only strokes close to a straight line snap — gentle arcs flatten, while waves, loops and elbows keep their hand-drawn shape); hold <kbd>Alt</kbd> to draw a perfect line immediately
- **Brush strokes** — pen width follows how fast you write (thin when you race, thick when you dwell), with a short, sharp landing and a long trailing tail, so handwriting looks brushed; toggle it in **Settings → General**
- **Marquee batch edit** — press <kbd>V</kbd> for Select: box/click select, press <kbd>V</kbd> again for free-form lasso (the last choice is remembered), double-press <kbd>V</kbd> to select all (again to clear) or press <kbd>Ctrl</kbd>/<kbd>Command</kbd>+<kbd>A</kbd> to select all, group drag, corner reshape, top-handle rotate, <kbd>Delete</kbd> to remove
- **Flexible toolbar** — press <kbd>Space</kbd> to toggle, or enable **always-on** in Settings; compact panel with **Expand** for full options, undo, copy, and whiteboard actions in-panel; **independent floating window** with drawing / click-through toggles
- **Click-through mode** — interact with apps below while staying in the session; toggle via toolbar buttons, <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd> (global), or <kbd>X</kbd> / <kbd>`</kbd> while drawing; disabled in whiteboard mode
- **Full keyboard control** — every action has a shortcut, no menus needed
- **Preserve drawings** — enable **Keep ink after exit** under Whiteboard & content so the toggle-annotation shortcut leaves ink on screen (click-through); one Esc also leaves the ink, a second Esc tucks the layer away with the ink kept for next time
- **Whiteboard mode** — set default entry to whiteboard, or press <kbd>W</kbd> to toggle; choose **white or black** board color and an optional **dot grid** under **Whiteboard & content**
- **Whiteboard copy** — copy the whiteboard as an image with <kbd>Ctrl</kbd>/<kbd>Command</kbd> + <kbd>C</kbd>

<table>
<tr>
<td width="50%">
<img src="docs/assets/tools.png" alt="MarkerOn annotation tools" />
</td>
<td width="50%">
<img src="docs/assets/settings.png" alt="Settings panel" />
</td>
</tr>
</table>

<table>
<tr>
<td width="33%">
<img src="docs/assets/stroke-styles.png" alt="Solid, dashed and dotted strokes with nine width steps" />
</td>
<td width="33%">
<img src="docs/assets/precision-editing.png" alt="Select and marquee, hold to straighten, text outline, click-through" />
</td>
<td width="33%">
<img src="docs/assets/whiteboard.png" alt="Whiteboard mode on a white or black canvas" />
</td>
</tr>
</table>

## Keyboard Shortcuts

On **macOS**, use <kbd>Command</kbd> (⌘) in place of <kbd>Ctrl</kbd>, and <kbd>Option</kbd> (⌥) in place of <kbd>Alt</kbd>.

### Global Shortcuts

| Action | Windows | macOS |
| :--- | :--- | :--- |
| Toggle annotation mode | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> | <kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> |
| Clear all annotations | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> | <kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> |
| Toggle click-through mode | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd> | <kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd> |
| Screenshot region | <kbd>Alt</kbd> + <kbd>S</kbd> | <kbd>Option</kbd> + <kbd>S</kbd> |
| Pin clipboard image | <kbd>Alt</kbd> + <kbd>D</kbd> | <kbd>Option</kbd> + <kbd>D</kbd> |
| Screen zoom (press again to exit) | <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> | <kbd>Option</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> |

### Screen Zoom

| Action | Windows | macOS |
| :--- | :--- | :--- |
| Zoom in / out (1×–8×) | Scroll, <kbd>↑</kbd> / <kbd>↓</kbd> | Scroll, <kbd>↑</kbd> / <kbd>↓</kbd> |
| Pan | Move the pointer | Move the pointer |
| Freeze the view and draw on it | Left-click, or a tool key (<kbd>1</kbd>–<kbd>8</kbd>, <kbd>V</kbd>, <kbd>T</kbd>, <kbd>N</kbd>) to also switch tools | Same |
| Back to panning (drawings move with the image) | <kbd>Esc</kbd> or scroll | <kbd>Esc</kbd> or scroll |
| Copy the zoomed view | <kbd>Ctrl</kbd> + <kbd>C</kbd> | <kbd>Command</kbd> + <kbd>C</kbd> |
| Screenshot the zoomed view (zoom stays on) | <kbd>Alt</kbd> + <kbd>S</kbd> | <kbd>Option</kbd> + <kbd>S</kbd> |
| Exit while panning (drawings on the zoomed view are discarded) | <kbd>Esc</kbd> | <kbd>Esc</kbd> |

### Pin Window

| Action | Windows | macOS |
| :--- | :--- | :--- |
| Zoom around the pointer | Scroll | Scroll |
| Opacity (10%–100%) | <kbd>Ctrl</kbd> + scroll | <kbd>Command</kbd> + scroll |
| Lock / unlock position | <kbd>L</kbd> | <kbd>L</kbd> |
| Reset zoom and opacity | <kbd>Ctrl</kbd> + <kbd>0</kbd> | <kbd>Command</kbd> + <kbd>0</kbd> |
| Copy / save image | <kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>S</kbd> | <kbd>Command</kbd> + <kbd>C</kbd> / <kbd>S</kbd> |
| Close | <kbd>Esc</kbd> or double-click | <kbd>Esc</kbd> or double-click |

### Tool Switching

| Key | Tool | Key | Tool |
| :---: | :--- | :---: | :--- |
| <kbd>V</kbd> | Select | <kbd>5</kbd> | Ellipse |
| <kbd>1</kbd> | Pen | <kbd>6</kbd> | Line |
| <kbd>2</kbd> | Highlighter | <kbd>7</kbd> | Eraser |
| <kbd>3</kbd> | Arrow | <kbd>8</kbd> | Laser |
| <kbd>4</kbd> | Rectangle | <kbd>T</kbd> | Text |
|  |  | <kbd>N</kbd> | Stamp |

### Common Actions

| Action | Windows | macOS |
| :--- | :--- | :--- |
| Toolbar (toggle) | <kbd>Space</kbd> | <kbd>Space</kbd> |
| Delete selection | <kbd>Delete</kbd> / <kbd>Backspace</kbd> | <kbd>Delete</kbd> / <kbd>Backspace</kbd> |
| Click-through (while drawing) | <kbd>X</kbd> / <kbd>`</kbd> | <kbd>X</kbd> / <kbd>`</kbd> |
| Cycle eraser mode (stroke / object) | <kbd>7</kbd> again while eraser selected | <kbd>7</kbd> again while eraser selected |
| Toolbar always-on / layout | Settings → General | Settings → General |
| Copy screen / whiteboard | <kbd>Ctrl</kbd> + <kbd>C</kbd> | <kbd>Command</kbd> + <kbd>C</kbd> |
| Copy / paste selection | <kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>V</kbd> | <kbd>Command</kbd> + <kbd>C</kbd> / <kbd>V</kbd> (with a selection, <kbd>C</kbd> copies it instead of the screen) |
| Whiteboard toggle | <kbd>W</kbd> | <kbd>W</kbd> |
| Undo / Redo | <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Y</kbd> | <kbd>Command</kbd> + <kbd>Z</kbd> / <kbd>Y</kbd> |
| Stroke width | <kbd>Ctrl</kbd> + Scroll | <kbd>Command</kbd> + Scroll (pen, laser & shapes share; highlighter/eraser/text separate) |
| Stroke style (solid / dashed / dotted) | <kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd> | <kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd> (pen, line, arrow, rect, ellipse) |
| Fill (outline / 25% / 50% / 75% / solid) | <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd> | <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd> (rect, ellipse; on a mask, F returns to a color fill) |
| Mosaic fill | <kbd>M</kbd> | <kbd>M</kbd> (rect, ellipse: opaque tiles of the desktop under the shape; press F for a color fill) |
| Border on / off (filled shapes, off by default) | <kbd>B</kbd> | <kbd>B</kbd> (filled rect, ellipse) |
| Exit | <kbd>Esc</kbd> | <kbd>Esc</kbd> |

<details>
<summary><strong>All shortcuts</strong></summary>

#### Drawing with Modifier Keys

| Draws | Windows | macOS |
| :--- | :--- | :--- |
| Current tool (default: pen) | Drag | Drag |
| Line | <kbd>Alt</kbd> + Drag | <kbd>Option</kbd> + Drag |
| Rectangle | <kbd>Ctrl</kbd> + Drag | <kbd>Command</kbd> + Drag |
| Square | <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + Drag | <kbd>Command</kbd> + <kbd>Option</kbd> + Drag |
| Ellipse | <kbd>Shift</kbd> + Drag | <kbd>Shift</kbd> + Drag |
| Circle | <kbd>Shift</kbd> + <kbd>Alt</kbd> + Drag | <kbd>Shift</kbd> + <kbd>Option</kbd> + Drag |
| Arrow | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + Drag | <kbd>Command</kbd> + <kbd>Shift</kbd> + Drag |

#### Edit & Move

| Action | Effect |
| :--- | :--- |
| Select tool (<kbd>V</kbd>) | Marquee or click to select; press <kbd>V</kbd> again for free-form lasso selection (remembered for next time); double-press <kbd>V</kbd> to select all (again to clear) or press <kbd>Ctrl</kbd>/<kbd>Command</kbd>+<kbd>A</kbd> to select all; drag selection as a group; drag corners to resize, top handle to rotate (<kbd>Shift</kbd> snaps; <kbd>Alt</kbd> resizes from the center); <kbd>Delete</kbd> / <kbd>Backspace</kbd> to remove; <kbd>Esc</kbd> clears selection |
| Element dragging | In General settings: **Off** / **Hover drag** / **Hold Ctrl to drag** |
| Double-click existing text | Re-enter **edit mode** for that text |
| Double-click empty area in <kbd>T</kbd> mode | Create a new text input at cursor position |

#### Color & Stroke Style

| Action | Effect |
| :--- | :--- |
| <kbd>Q</kbd> / <kbd>E</kbd> | Previous / Next color |
| <kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd> | Cycle solid → dashed → dotted (Shift reverses); pen, line, arrow, rectangle, ellipse |
| <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd> | Cycle outline → 25% → 50% → 75% → solid fill (Shift reverses); rectangle, ellipse. On a mosaic mask, F returns to a color fill |
| <kbd>B</kbd> | Show / hide the border of a filled rectangle or ellipse (filled shapes start borderless) |
| Right-click | Hold to erase; release restores the previous tool |

#### Other

| Action | Windows | macOS |
| :--- | :--- | :--- |
| Redo (alt) | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> | <kbd>Command</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> |

</details>

<details>
<summary><strong>Advanced settings</strong></summary>

In **Settings → General** (toolbar display, click-through, and stroke width — see [Features](#features)):

- **Whiteboard & content** — default entry (screen / whiteboard), board color (white / black), board pattern (plain / dots), keep ink after exit, keep on <kbd>W</kbd> toggle
- **Element dragging** — off, hover to drag, or hold <kbd>Ctrl</kbd>/<kbd>Command</kbd> to drag (disabled while eraser is selected)
- **Eraser mode** — stroke (local erase) or object (delete whole elements); with eraser selected, press <kbd>7</kbd> again (or click the toolbar eraser again) to switch
- **Angle snap step** — snap interval for straight lines drawn with <kbd>Alt</kbd>
- **Reverse arrow direction** — the arrowhead lands where you press and dragging pulls out the tail (off by default: the press point is the tail)
- **Auto start** — launch the app automatically at system startup

</details>

## Sponsorship tiers

Thanks to everyone who supports MarkerOn. Tiers only change the label color and avatar ring in the in-app credits list; they do not unlock features.

| Tier | Meaning | Guideline |
| :--- | :--- | :--- |
| **Supporter** | Any kind of support | Any amount, or a one-time donation |
| **Patron** | Sustained or notable support | ¥50 cumulative, or 3 consecutive months |
| **Guardian** | Long-term or major support | ¥200 cumulative, or 12 consecutive months |
| **Co-creator** | Code, docs, translation, design, or outreach | Merged PRs or other meaningful contributions |

- Amounts and durations are guidelines and may be adjusted case by case; keeping amounts private is fine too.
- The list lives in [`src/data/sponsors.json`](./src/data/sponsors.json); co-creators are synced from GitHub Contributors automatically.
- In the app: Settings → **Credits** at the bottom of the sidebar.

## Feedback & Issues

- **Bug reports:** Settings → **Diagnostics** → export a report, then open a [GitHub Issue](https://github.com/ifer47/markeron/issues)
- **Privacy:** [PRIVACY.md](./PRIVACY.md)

## Development

See [CONTRIBUTING.md](./CONTRIBUTING.md) for prerequisites, setup, and the full workflow. **Stack:** Tauri v2 · Vue 3 · Vite · TypeScript · Canvas API
