<div align="center">
  <img src=".github/assets/icon.png" width="80" height="80" alt="MarkerOn icon" />
  <h1>MarkerOn</h1>
  <p>
    <strong>English</strong> · <a href="./README_zh.md">中文</a>
  </p>
  <p>
    <a href="https://github.com/ifer47/markeron/actions/workflows/ci.yml"><img src="https://github.com/ifer47/markeron/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/github/v/tag/ifer47/markeron?label=latest&color=blue" alt="Release" /></a>
    <a href="https://github.com/ifer47/markeron/releases"><img src="https://img.shields.io/endpoint?url=https://markeron.cn/downloads.json" alt="Downloads" /></a>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0--only-blue" alt="License" /></a>
    <a href="https://github.com/ifer47/markeron/stargazers"><img src="https://img.shields.io/endpoint?url=https://markeron.cn/stars.json&style=social&logo=github" alt="Stars" /></a>
  </p>
  <p><strong>Lightweight screen annotation tool</strong> (~3 MB) — press a hotkey (<strong>keyboard-first</strong>) to instantly draw, highlight, and annotate anywhere on your desktop. Built for demos, teaching, meetings, and screen recording. <strong>Free &amp; open source.</strong></p>
  <p>
    <a href="https://markeron.cn/">Website &amp; Docs</a> · <a href="https://www.bilibili.com/video/BV17ygy67ETV">Video Tutorial (CN)</a>
  </p>
</div>

<p align="center">
  <img src="docs/assets/hero.png" width="720" alt="MarkerOn" />
</p>

**Contents:** [Download](#download) · [Quick Start](#quick-start) · [Features](#features) · [Shortcuts](#keyboard-shortcuts) · [Sponsorship](#sponsorship-tiers) · [Feedback](#feedback--issues) · [Development](#development)

## Download

<p>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/Windows-x64-0078D4?logo=windows&logoColor=white" alt="Windows" /></a>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/Windows-ARM64-0078D4?logo=windows&logoColor=white" alt="Windows ARM64" /></a>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/macOS-ARM64-000000?logo=apple&logoColor=white" alt="macOS ARM64" /></a>
  <a href="https://github.com/ifer47/markeron/releases/latest"><img src="https://img.shields.io/badge/macOS-x64-666666?logo=apple&logoColor=white" alt="macOS x64" /></a>
  <a href="https://get.microsoft.com/installer/download/9n6623x973jv?referrer=appbadge"><img src="https://img.shields.io/badge/Microsoft_Store-MarkerOn-0078D4?logo=microsoftstore&logoColor=white" alt="Microsoft Store" /></a>
</p>

**[Download Latest Release](https://github.com/ifer47/markeron/releases/latest)** — pick the installer for your platform from the assets list. Windows also ships a **portable zip** (`*_portable.zip`): extract and run — config stays under `data\` next to the exe (no AppData).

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

> **New here?** Press <kbd>Space</kbd> for the toolbar. Full reference in [Keyboard Shortcuts](#keyboard-shortcuts).

## Features

**Core Annotation**
- **Lightweight & anywhere** — ~3 MB installer (Rust + Canvas), low memory, no telemetry; draw over any app including the taskbar.
- **11 tools & rich styles** — select, pen, highlighter, laser, arrow, rectangle, ellipse, line, eraser, text, and stamp; solid/dashed/dotted strokes, translucent or solid shape fills, optional borders, and desktop mosaic masks.
- **Smart lines & brush strokes** — pause ~0.5s with pen/highlighter to straighten gentle arcs, drag line/arrow midpoints to bend, and snap endpoints; optional velocity-based brush tapering in **Settings → General**.

**Capture, Pin & Zoom**
- **Screenshot & live pins** — freeze and select a region to copy, save, annotate (with mosaic & eyedropper), or pin above other apps; zoom (up to 4×), adjust opacity, lock position, and reset view right on each pin.
- **Screen zoom (up to 8×)** — freeze and magnify the screen like ZoomIt; pan, zoom, and draw on the magnified view with your strokes moving along with the image.

**Editing & Workflow**
- **Select & batch edit** — marquee, click, or free-form lasso selection with group drag, corner resize, top-handle rotate, and batch delete.
- **Flexible toolbar & click-through** — compact floating window (toggle or always-on) with an expandable panel; click through to underlying apps while annotations remain visible.
- **Keyboard-first** — every core action has a shortcut; no menus required.

**Whiteboard & Persistence**
- **Whiteboard mode** — switch between screen and a white or black board with optional dot grid; copy the board as an image with one shortcut.
- **Keep ink after exit** — optionally leave annotations on screen in click-through mode when exiting; press <kbd>Esc</kbd> once to leave ink, twice to tuck it away for next time.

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

| Action | Shortcut | Notes |
| :--- | :--- | :--- |
| Toggle annotation mode | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> | Customizable in Settings → Shortcuts |
| Clear all annotations | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> | Undo restores them |
| Toggle click-through mode | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd> | Interact with apps below while ink stays visible |
| Screenshot region | <kbd>Alt</kbd> + <kbd>S</kbd> | Double-click selection to pin |
| Pin clipboard image | <kbd>Alt</kbd> + <kbd>D</kbd> | Pins the current clipboard image above other apps |
| Screen zoom | <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> | Press again to exit |

In Settings → Shortcuts, you can use F1–F24, PrintScreen, or Pause alone on Windows and F1–F20 or PrintScreen alone on macOS. Other keys need a modifier. The recorder distinguishes keypad digits from the number row. Press Esc to cancel or Delete / Backspace to clear a shortcut. The system or another app may already have reserved a key.

### Screen Zoom

| Action | Shortcut | Notes |
| :--- | :--- | :--- |
| Zoom in / out (1×–8×) | Scroll, <kbd>↑</kbd> / <kbd>↓</kbd>, <kbd>+</kbd> / <kbd>-</kbd> | — |
| Pan | Move the pointer | — |
| Freeze & draw | Left-click or tool key | Tool keys (<kbd>1</kbd>–<kbd>8</kbd>, <kbd>V</kbd>, <kbd>T</kbd>, <kbd>N</kbd>) also switch tools |
| Back to panning | <kbd>Esc</kbd> or scroll | Drawings move with the image |
| Copy zoomed view | <kbd>Ctrl</kbd> + <kbd>C</kbd> | — |
| Screenshot zoomed view | <kbd>Alt</kbd> + <kbd>S</kbd> | Zoom stays active |
| Exit while panning | <kbd>Esc</kbd> | Drawings on the zoomed view are discarded |

### Pin Window

| Action | Shortcut | Notes |
| :--- | :--- | :--- |
| Zoom around pointer | Scroll | Up to 4× |
| Adjust opacity | <kbd>Ctrl</kbd> + Scroll | 10%–100% |
| Lock / unlock position | <kbd>L</kbd> | — |
| Reset zoom & opacity | <kbd>Ctrl</kbd> + <kbd>0</kbd> | — |
| Copy / save image | <kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>S</kbd> | — |
| Close | <kbd>Esc</kbd> or double-click | — |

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

| Action | Shortcut | Notes |
| :--- | :--- | :--- |
| Toggle toolbar | <kbd>Space</kbd> | — |
| Click-through (while drawing) | <kbd>X</kbd> / <kbd>`</kbd> | Disabled in whiteboard mode |
| Cycle eraser mode | <kbd>7</kbd> | While eraser is selected: stroke ↔ object |
| Copy screen / whiteboard / selection | <kbd>Ctrl</kbd> + <kbd>C</kbd> | Copies selection if active, otherwise full screen/board |
| Paste selection | <kbd>Ctrl</kbd> + <kbd>V</kbd> | — |
| Delete selection | <kbd>Delete</kbd> / <kbd>Backspace</kbd> | — |
| Undo / Redo | <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Y</kbd> | — |
| Stroke width | <kbd>Ctrl</kbd> + Scroll | Pen, laser & shapes share; highlighter, eraser & text/stamp are separate |
| Color target (outline ↔ fill) | <kbd>G</kbd> | Rect, ellipse; then use <kbd>Q</kbd> / <kbd>E</kbd> to cycle color |
| Stroke style | <kbd>D</kbd> / <kbd>Shift</kbd> + <kbd>D</kbd> | Solid → dashed → dotted (<kbd>Shift</kbd> reverses); pen, line, arrow, rect, ellipse |
| Shape fill | <kbd>F</kbd> / <kbd>Shift</kbd> + <kbd>F</kbd> | Outline → 25% → 50% → 75% → solid (<kbd>Shift</kbd> reverses); rect, ellipse; exits mosaic mode |
| Mosaic fill | <kbd>M</kbd> | Rect, ellipse: opaque mosaic tiles of desktop; press <kbd>F</kbd> for color fill |
| Border on / off | <kbd>B</kbd> | Filled rect, ellipse (borderless by default) |
| Toggle whiteboard | <kbd>W</kbd> | — |
| Exit annotation | <kbd>Esc</kbd> | — |

<details>
<summary><strong>All Shortcuts</strong></summary>

#### Drawing with Modifier Keys

| Draws | Shortcut | Notes |
| :--- | :--- | :--- |
| Current tool (default: pen) | Drag | — |
| Line | <kbd>Alt</kbd> + Drag | Also snaps to angle step |
| Rectangle | <kbd>Ctrl</kbd> + Drag | — |
| Square | <kbd>Ctrl</kbd> + <kbd>Alt</kbd> + Drag | — |
| Ellipse | <kbd>Shift</kbd> + Drag | — |
| Circle | <kbd>Shift</kbd> + <kbd>Alt</kbd> + Drag | — |
| Arrow | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + Drag | — |

#### Editing, Color & Other

| Action | Shortcut | Notes |
| :--- | :--- | :--- |
| Select / lasso / select all | <kbd>V</kbd> / <kbd>Ctrl</kbd> + <kbd>A</kbd> | Press <kbd>V</kbd> again for lasso (remembered); double-press <kbd>V</kbd> to select all (again to clear) |
| Resize / rotate selection | Drag handles | <kbd>Shift</kbd> snaps; <kbd>Alt</kbd> resizes from center; <kbd>Esc</kbd> clears selection |
| Nudge selection | Arrow keys | 1px per press; hold <kbd>Shift</kbd> for 10px |
| Edit / confirm text | Double-click / <kbd>Ctrl</kbd> + <kbd>Enter</kbd> | Re-enter edit mode on existing text; double right-click also confirms |
| New text at cursor | Double-click empty area | While <kbd>T</kbd> (Text) mode is active |
| Stamp mode / reset | <kbd>N</kbd> / <kbd>Shift</kbd> + <kbd>N</kbd> | Press <kbd>N</kbd> again for number ↔ letter; <kbd>Shift</kbd> + <kbd>N</kbd> resets counter |
| Previous / next color | <kbd>Q</kbd> / <kbd>E</kbd> | — |
| Quick erase | Right-click (hold) | Release restores previous tool |
| Redo (alternate) | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd> | — |

</details>

<details>
<summary><strong>Advanced Settings</strong></summary>

Configurable in **Settings → General**:

- **Toolbar display** — toggle with <kbd>Space</kbd>, or keep always-on; compact or expanded layout
- **Appearance & language** — dark / light / system theme and display language
- **Whiteboard & content** — default entry (screen / whiteboard), board style (white / black, plain / dots), keep ink after exit, keep on <kbd>W</kbd> toggle
- **Cursor size & pen angle** — cursor scale (100%–200%) and pen icon rotation (0–359°); press <kbd>1</kbd> or a shape/laser key again to toggle dot cursor
- **Laser pointer mode** — comet **Trail** or **Writing** (strokes fade out ~1s after you pause)
- **Element dragging** — off, hover to drag, or hold <kbd>Ctrl</kbd> to drag (disabled while eraser is selected)
- **Eraser mode** — stroke (local erase) or object (delete whole elements)
- **Guide lines** — full-screen dashed alignment crosshair through the pointer (never drawn or saved)
- **Return to pen after shape** — auto-switch back to pen after drawing a line, arrow, rectangle, or ellipse
- **Angle snap step** — snap interval for straight lines drawn with <kbd>Alt</kbd>
- **Reverse arrow direction** — arrowhead lands where you press, dragging pulls out the tail (off by default)
- **Launch at startup** — launch MarkerOn automatically at system startup

</details>

## Sponsorship Tiers

Thanks to everyone who supports MarkerOn! Tiers only change the label color and avatar ring in the in-app **Credits** list (Settings → sidebar bottom); they do not unlock features.

<details>
<summary><strong>View tier guidelines</strong></summary>

| Tier | Meaning | Guideline |
| :--- | :--- | :--- |
| **Supporter** | Any kind of support | Any amount, or a one-time donation |
| **Patron** | Sustained or notable support | ¥50 cumulative, or 3 consecutive months |
| **Guardian** | Long-term or major support | ¥200 cumulative, or 12 consecutive months |
| **Co-creator** | Code, docs, translation, design, or outreach | Merged PRs or other meaningful contributions |

- Amounts and durations are guidelines and may be adjusted case by case; keeping amounts private is fine too.
- The list lives in [`src/data/sponsors.json`](./src/data/sponsors.json); co-creators are synced from GitHub Contributors automatically.

</details>

## Feedback & Issues

- **Bug reports:** Settings → **Diagnostics** → export a report, then open a [GitHub Issue](https://github.com/ifer47/markeron/issues)
- **Privacy:** [PRIVACY.md](./PRIVACY.md)

## Development

See [CONTRIBUTING.md](./CONTRIBUTING.md) for prerequisites, setup, and the full workflow. **Stack:** Tauri v2 · Vue 3 · Vite · TypeScript · Canvas API

## License and branding

Copyright © 2026 MarkerOn contributors. MarkerOn as a whole is distributed under the [GNU General Public License, version 3 only](./LICENSE) (`GPL-3.0-only`), without warranty. Commercial use and sale are allowed. If you distribute binaries, provide access to their corresponding source as required by GPLv3 section 6.

[Version 2.62.0](https://github.com/ifer47/markeron/tree/v2.62.0) was the last MIT release. Previously MIT-licensed code remains available under the [original MIT terms](./LICENSE-MIT). Retain that notice when redistributing it. Third-party components retain their own licenses.

See the [brand guidelines](./TRADEMARK.md) for naming forks and identifying unofficial builds.
