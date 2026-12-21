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
    <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License" /></a>
    <a href="https://github.com/ifer47/markeron/stargazers"><img src="https://img.shields.io/github/stars/ifer47/markeron?style=social" alt="Stars" /></a>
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

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">Action</th>
<th width="27%" align="left">Shortcut</th>
<th width="45%" align="left">Notes</th>
</tr>
</thead>
<tbody>
<tr>
<td>Toggle annotation mode</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd></td>
<td>Customizable in Settings → Shortcuts</td>
</tr>
<tr>
<td>Clear all annotations</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd></td>
<td>Undo restores them</td>
</tr>
<tr>
<td>Toggle click-through mode</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>X</kbd></td>
<td>Interact with apps below while ink stays visible</td>
</tr>
<tr>
<td>Screenshot region</td>
<td><kbd>Alt</kbd> + <kbd>S</kbd></td>
<td>Double-click selection to pin</td>
</tr>
<tr>
<td>Pin clipboard image</td>
<td><kbd>Alt</kbd> + <kbd>D</kbd></td>
<td>Pins the current clipboard image above other apps</td>
</tr>
<tr>
<td>Screen zoom</td>
<td><kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd></td>
<td>Press again to exit</td>
</tr>
</tbody>
</table>

### Screen Zoom

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">Action</th>
<th width="27%" align="left">Shortcut</th>
<th width="45%" align="left">Notes</th>
</tr>
</thead>
<tbody>
<tr>
<td>Zoom in / out (1×–8×)</td>
<td>Scroll, <kbd>↑</kbd> / <kbd>↓</kbd>, <kbd>+</kbd> / <kbd>-</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Pan</td>
<td>Move the pointer</td>
<td>—</td>
</tr>
<tr>
<td>Freeze &amp; draw</td>
<td>Left-click or tool key</td>
<td>Tool keys (<kbd>1</kbd>–<kbd>8</kbd>, <kbd>V</kbd>, <kbd>T</kbd>, <kbd>N</kbd>) also switch tools</td>
</tr>
<tr>
<td>Back to panning</td>
<td><kbd>Esc</kbd> or scroll</td>
<td>Drawings move with the image</td>
</tr>
<tr>
<td>Copy zoomed view</td>
<td><kbd>Ctrl</kbd> + <kbd>C</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Screenshot zoomed view</td>
<td><kbd>Alt</kbd> + <kbd>S</kbd></td>
<td>Zoom stays active</td>
</tr>
<tr>
<td>Exit while panning</td>
<td><kbd>Esc</kbd></td>
<td>Drawings on the zoomed view are discarded</td>
</tr>
</tbody>
</table>

### Pin Window

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">Action</th>
<th width="27%" align="left">Shortcut</th>
<th width="45%" align="left">Notes</th>
</tr>
</thead>
<tbody>
<tr>
<td>Zoom around pointer</td>
<td>Scroll</td>
<td>Up to 4×</td>
</tr>
<tr>
<td>Adjust opacity</td>
<td><kbd>Ctrl</kbd> + Scroll</td>
<td>10%–100%</td>
</tr>
<tr>
<td>Lock / unlock position</td>
<td><kbd>L</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Reset zoom &amp; opacity</td>
<td><kbd>Ctrl</kbd> + <kbd>0</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Copy / save image</td>
<td><kbd>Ctrl</kbd> + <kbd>C</kbd> / <kbd>S</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Close</td>
<td><kbd>Esc</kbd> or double-click</td>
<td>—</td>
</tr>
</tbody>
</table>

### Tool Switching

<table width="100%">
<thead>
<tr>
<th width="14%" align="center">Key</th>
<th width="36%" align="left">Tool</th>
<th width="14%" align="center">Key</th>
<th width="36%" align="left">Tool</th>
</tr>
</thead>
<tbody>
<tr>
<td align="center"><kbd>V</kbd></td>
<td>Select</td>
<td align="center"><kbd>5</kbd></td>
<td>Ellipse</td>
</tr>
<tr>
<td align="center"><kbd>1</kbd></td>
<td>Pen</td>
<td align="center"><kbd>6</kbd></td>
<td>Line</td>
</tr>
<tr>
<td align="center"><kbd>2</kbd></td>
<td>Highlighter</td>
<td align="center"><kbd>7</kbd></td>
<td>Eraser</td>
</tr>
<tr>
<td align="center"><kbd>3</kbd></td>
<td>Arrow</td>
<td align="center"><kbd>8</kbd></td>
<td>Laser</td>
</tr>
<tr>
<td align="center"><kbd>4</kbd></td>
<td>Rectangle</td>
<td align="center"><kbd>T</kbd></td>
<td>Text</td>
</tr>
<tr>
<td></td>
<td></td>
<td align="center"><kbd>N</kbd></td>
<td>Stamp</td>
</tr>
</tbody>
</table>

### Common Actions

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">Action</th>
<th width="27%" align="left">Shortcut</th>
<th width="45%" align="left">Notes</th>
</tr>
</thead>
<tbody>
<tr>
<td>Toggle toolbar</td>
<td><kbd>Space</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Click-through (while drawing)</td>
<td><kbd>X</kbd> / <kbd>`</kbd></td>
<td>Disabled in whiteboard mode</td>
</tr>
<tr>
<td>Cycle eraser mode</td>
<td><kbd>7</kbd></td>
<td>While eraser is selected: stroke ↔ object</td>
</tr>
<tr>
<td>Copy screen / whiteboard / selection</td>
<td><kbd>Ctrl</kbd> + <kbd>C</kbd></td>
<td>Copies selection if active, otherwise full screen/board</td>
</tr>
<tr>
<td>Paste selection</td>
<td><kbd>Ctrl</kbd> + <kbd>V</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Delete selection</td>
<td><kbd>Delete</kbd> / <kbd>Backspace</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Undo / Redo</td>
<td><kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Y</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Stroke width</td>
<td><kbd>Ctrl</kbd> + Scroll</td>
<td>Pen, laser &amp; shapes share; highlighter, eraser &amp; text/stamp are separate</td>
</tr>
<tr>
<td>Color target (outline ↔ fill)</td>
<td><kbd>G</kbd></td>
<td>Rect, ellipse; then use <kbd>Q</kbd> / <kbd>E</kbd> to cycle color</td>
</tr>
<tr>
<td>Stroke style</td>
<td><kbd>D</kbd> / <kbd>Shift</kbd> + <kbd>D</kbd></td>
<td>Solid → dashed → dotted (<kbd>Shift</kbd> reverses); pen, line, arrow, rect, ellipse</td>
</tr>
<tr>
<td>Shape fill</td>
<td><kbd>F</kbd> / <kbd>Shift</kbd> + <kbd>F</kbd></td>
<td>Outline → 25% → 50% → 75% → solid (<kbd>Shift</kbd> reverses); rect, ellipse; exits mosaic mode</td>
</tr>
<tr>
<td>Mosaic fill</td>
<td><kbd>M</kbd></td>
<td>Rect, ellipse: opaque mosaic tiles of desktop; press <kbd>F</kbd> for color fill</td>
</tr>
<tr>
<td>Border on / off</td>
<td><kbd>B</kbd></td>
<td>Filled rect, ellipse (borderless by default)</td>
</tr>
<tr>
<td>Toggle whiteboard</td>
<td><kbd>W</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Exit annotation</td>
<td><kbd>Esc</kbd></td>
<td>—</td>
</tr>
</tbody>
</table>

<details>
<summary><strong>All Shortcuts</strong></summary>

#### Drawing with Modifier Keys

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">Draws</th>
<th width="27%" align="left">Shortcut</th>
<th width="45%" align="left">Notes</th>
</tr>
</thead>
<tbody>
<tr>
<td>Current tool (default: pen)</td>
<td>Drag</td>
<td>—</td>
</tr>
<tr>
<td>Line</td>
<td><kbd>Alt</kbd> + Drag</td>
<td>Also snaps to angle step</td>
</tr>
<tr>
<td>Rectangle</td>
<td><kbd>Ctrl</kbd> + Drag</td>
<td>—</td>
</tr>
<tr>
<td>Square</td>
<td><kbd>Ctrl</kbd> + <kbd>Alt</kbd> + Drag</td>
<td>—</td>
</tr>
<tr>
<td>Ellipse</td>
<td><kbd>Shift</kbd> + Drag</td>
<td>—</td>
</tr>
<tr>
<td>Circle</td>
<td><kbd>Shift</kbd> + <kbd>Alt</kbd> + Drag</td>
<td>—</td>
</tr>
<tr>
<td>Arrow</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + Drag</td>
<td>—</td>
</tr>
</tbody>
</table>

#### Editing, Color &amp; Other

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">Action</th>
<th width="27%" align="left">Shortcut</th>
<th width="45%" align="left">Notes</th>
</tr>
</thead>
<tbody>
<tr>
<td>Select / lasso / select all</td>
<td><kbd>V</kbd> / <kbd>Ctrl</kbd> + <kbd>A</kbd></td>
<td>Press <kbd>V</kbd> again for lasso (remembered); double-press <kbd>V</kbd> to select all (again to clear)</td>
</tr>
<tr>
<td>Resize / rotate selection</td>
<td>Drag handles</td>
<td><kbd>Shift</kbd> snaps; <kbd>Alt</kbd> resizes from center; <kbd>Esc</kbd> clears selection</td>
</tr>
<tr>
<td>Nudge selection</td>
<td>Arrow keys</td>
<td>1px per press; hold <kbd>Shift</kbd> for 10px</td>
</tr>
<tr>
<td>Edit / confirm text</td>
<td>Double-click / <kbd>Ctrl</kbd> + <kbd>Enter</kbd></td>
<td>Re-enter edit mode on existing text; double right-click also confirms</td>
</tr>
<tr>
<td>New text at cursor</td>
<td>Double-click empty area</td>
<td>While <kbd>T</kbd> (Text) mode is active</td>
</tr>
<tr>
<td>Stamp mode / reset</td>
<td><kbd>N</kbd> / <kbd>Shift</kbd> + <kbd>N</kbd></td>
<td>Press <kbd>N</kbd> again for number ↔ letter; <kbd>Shift</kbd> + <kbd>N</kbd> resets counter</td>
</tr>
<tr>
<td>Previous / next color</td>
<td><kbd>Q</kbd> / <kbd>E</kbd></td>
<td>—</td>
</tr>
<tr>
<td>Quick erase</td>
<td>Right-click (hold)</td>
<td>Release restores previous tool</td>
</tr>
<tr>
<td>Redo (alternate)</td>
<td><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>Z</kbd></td>
<td>—</td>
</tr>
</tbody>
</table>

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

<table width="100%">
<thead>
<tr>
<th width="28%" align="left">Tier</th>
<th width="27%" align="left">Meaning</th>
<th width="45%" align="left">Guideline</th>
</tr>
</thead>
<tbody>
<tr>
<td><strong>Supporter</strong></td>
<td>Any kind of support</td>
<td>Any amount, or a one-time donation</td>
</tr>
<tr>
<td><strong>Patron</strong></td>
<td>Sustained or notable support</td>
<td>¥50 cumulative, or 3 consecutive months</td>
</tr>
<tr>
<td><strong>Guardian</strong></td>
<td>Long-term or major support</td>
<td>¥200 cumulative, or 12 consecutive months</td>
</tr>
<tr>
<td><strong>Co-creator</strong></td>
<td>Code, docs, translation, design, or outreach</td>
<td>Merged PRs or other meaningful contributions</td>
</tr>
</tbody>
</table>

- Amounts and durations are guidelines and may be adjusted case by case; keeping amounts private is fine too.
- The list lives in [`src/data/sponsors.json`](./src/data/sponsors.json); co-creators are synced from GitHub Contributors automatically.

</details>

## Feedback & Issues

- **Bug reports:** Settings → **Diagnostics** → export a report, then open a [GitHub Issue](https://github.com/ifer47/markeron/issues)
- **Privacy:** [PRIVACY.md](./PRIVACY.md)

## Development

See [CONTRIBUTING.md](./CONTRIBUTING.md) for prerequisites, setup, and the full workflow. **Stack:** Tauri v2 · Vue 3 · Vite · TypeScript · Canvas API
