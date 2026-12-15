;(function () {
  const STORAGE_KEY = 'markeron-lang'
  const SUPPORTED = ['en', 'zh-CN']

  function kbdCombo(keys) {
    const keysHtml = keys
      .map((key, index) => {
        const plus = index > 0 ? '<span class="kbd-plus" aria-hidden="true">+</span>' : ''
        return `${plus}<kbd>${key}</kbd>`
      })
      .join('')
    return `<span class="kbd-combo">${keysHtml}</span>`
  }

  const enterCombo = kbdCombo(['Ctrl', 'Shift', 'D'])
  const enterComboMac = kbdCombo(['⌘', '⇧', 'D'])
  const clearCombo = kbdCombo(['Ctrl', 'Shift', 'C'])
  const clearComboMac = kbdCombo(['⌘', '⇧', 'C'])
  const clickThroughCombo = kbdCombo(['Ctrl', 'Shift', 'X'])
  const clickThroughComboMac = kbdCombo(['⌘', '⇧', 'X'])
  const undoCombo = kbdCombo(['Ctrl', 'Z'])
  const undoComboMac = kbdCombo(['⌘', 'Z'])
  const redoCombo = kbdCombo(['Ctrl', 'Shift', 'Z'])
  const redoComboMac = kbdCombo(['⌘', '⇧', 'Z'])
  const copyCombo = kbdCombo(['Ctrl', 'C'])
  const copyComboMac = kbdCombo(['⌘', 'C'])
  const confirmCombo = kbdCombo(['Ctrl', 'Enter'])
  const confirmComboMac = kbdCombo(['⌘', 'Return'])
  const screenshotCombo = kbdCombo(['Alt', 'S'])
  const screenshotComboMac = kbdCombo(['⌥', 'S'])
  const pinCombo = kbdCombo(['Alt', 'D'])
  const pinComboMac = kbdCombo(['⌥', 'D'])
  const zoomCombo = kbdCombo(['Alt', 'Shift', 'Z'])
  const zoomComboMac = kbdCombo(['⌥', '⇧', 'Z'])

  const messages = {
    en: {
      'meta.title': 'MarkerOn - Lightweight Screen Annotation Tool',
      'meta.description':
        'MarkerOn is a free, open-source screen annotation tool for Windows and macOS: draw over any app, click through, capture and pin screenshots, zoom the screen, and switch to a whiteboard.',
      'meta.keywords':
        'screen annotation tool, draw on screen, click-through annotation, screenshot and pin, screen zoom, desktop whiteboard, ZoomIt alternative',
      'meta.ogTitle': 'MarkerOn - Lightweight Screen Annotation Tool',
      'meta.ogDescription':
        'Draw over any app, click through to the app below, capture and pin screenshots, and zoom the screen up to 8x.',
      'helpPage.meta.title': 'MarkerOn Help & Shortcuts',
      'helpPage.meta.description':
        'MarkerOn keyboard shortcuts and help: global hotkeys, drawing tools, click-through mode, whiteboard, and modifier tips for Windows and macOS.',
      'helpPage.meta.keywords':
        'MarkerOn help, screen annotation shortcuts, click-through mode, whiteboard shortcuts, Ctrl+Shift+D, keyboard drawing',
      'helpPage.meta.ogTitle': 'MarkerOn Help & Shortcuts',
      'helpPage.meta.ogDescription':
        'Learn MarkerOn shortcuts: enter annotation, switch tools, toggle click-through, whiteboard, colors, and drag tips.',
      skip: 'Skip to content',
      'nav.aria': 'Primary navigation',
      'nav.brandAria': 'MarkerOn home',
      'nav.linksAria': 'Product links',
      'nav.features': 'Features',
      'nav.help': 'Help',
      'nav.download': 'Download',
      'nav.faq': 'FAQ',
      'nav.sponsor': 'Sponsor',
      'sponsorBanner.aria': 'Sponsorship',
      'sponsorBanner.badge': 'Sponsors wanted',
      'sponsorBanner.text':
        'Exclusive sponsor wanted: your logo on the website, GitHub README, and in-app credits. Individual tips welcome too.',
      'sponsorBanner.cta': 'Learn more →',
      'sponsorBanner.close': 'Dismiss',
      'nav.github': 'GitHub',
      'nav.langAria': 'Language',
      'nav.langEn': 'English',
      'nav.langZh': 'Chinese',
      'helpPage.eyebrow': 'Shortcuts reference',
      'helpPage.title': 'Help & shortcuts',
      'helpPage.lead':
        'Keyboard-first annotation for demos and teaching. Quick reference for global hotkeys, tools, modifiers, and click-through.',
      'helpPage.video': 'Prefer a walkthrough? Watch the Bilibili tutorial →',
      'helpPage.tocAria': 'On this page',
      'helpPage.toc.quick': 'Quick start',
      'helpPage.toc.global': 'Global',
      'helpPage.toc.tools': 'Tools',
      'helpPage.toc.draw': 'Draw & board',
      'helpPage.toc.tips': 'Tips',
      'helpPage.aside.aria': 'Essential shortcuts',
      'helpPage.aside.title': 'Cheat sheet',
      'helpPage.aside.sub': 'Top 4 essentials',
      'helpPage.aside.enter': 'Enter annotation',
      'helpPage.aside.enterKeys': enterCombo,
      'helpPage.aside.through': 'Click-through',
      'helpPage.aside.throughKeys': clickThroughCombo,
      'helpPage.aside.toolbar': 'Toolbar',
      'helpPage.aside.exit': 'Exit annotation',
      'helpPage.th.action': 'Action',
      'helpPage.th.windows': 'Windows',
      'helpPage.th.macos': 'macOS',
      'helpPage.quick.eyebrow': '01',
      'helpPage.quick.title': 'Quick start',
      'helpPage.quick.lead': 'From tray to first stroke in a few keys.',
      'helpPage.quick.step1Title': 'Launch',
      'helpPage.quick.step1Body':
        'MarkerOn runs in the system tray. Launching again while it is already running toggles annotation — same as clicking the tray icon.',
      'helpPage.quick.step2Title': 'Enter annotation',
      'helpPage.quick.step2Body': `Press ${enterCombo} to draw over any app. On macOS, press ${enterComboMac}.`,
      'helpPage.quick.step3Title': 'Stay visible, keep working',
      'helpPage.quick.step3Body': `Press ${clickThroughCombo} for click-through so marks stay while you click below. <kbd>Esc</kbd> returns to drawing. <kbd>Space</kbd> opens the toolbar.`,
      'helpPage.global.eyebrow': '02',
      'helpPage.global.title': 'Global shortcuts',
      'helpPage.global.lead': 'Work from anywhere — even when the overlay is not active.',
      'helpPage.global.tableAria': 'Global shortcut table',
      'helpPage.global.toggle': 'Toggle annotation',
      'helpPage.global.toggleWin': enterCombo,
      'helpPage.global.toggleMac': enterComboMac,
      'helpPage.global.clear': 'Clear all annotations (undoable)',
      'helpPage.global.clearWin': clearCombo,
      'helpPage.global.clearMac': clearComboMac,
      'helpPage.global.through': 'Toggle click-through',
      'helpPage.global.throughWin': clickThroughCombo,
      'helpPage.global.throughMac': clickThroughComboMac,
      'helpPage.global.screenshot': 'Screenshot region',
      'helpPage.global.screenshotWin': screenshotCombo,
      'helpPage.global.screenshotMac': screenshotComboMac,
      'helpPage.global.pin': 'Pin clipboard image',
      'helpPage.global.pinWin': pinCombo,
      'helpPage.global.pinMac': pinComboMac,
      'helpPage.global.note':
        'While drawing, press <kbd>X</kbd> or <kbd>`</kbd> to toggle click-through, or <kbd>Esc</kbd> to exit annotation.',
      'helpPage.toc.capture': 'Screenshot & zoom',
      'helpPage.global.zoom': 'Screen zoom (press again to exit)',
      'helpPage.global.zoomWin': zoomCombo,
      'helpPage.global.zoomMac': zoomComboMac,
      'helpPage.capture.eyebrow': '03',
      'helpPage.capture.title': 'Screenshot, pin & zoom',
      'helpPage.capture.lead':
        'These work from anywhere, even when annotation is off. On macOS use <kbd>⌘</kbd> for <kbd>Ctrl</kbd> and <kbd>⌥</kbd> for <kbd>Alt</kbd>.',
      'helpPage.capture.shotTitle': 'Screenshot',
      'helpPage.capture.shotStart': 'Freeze the screen and select a region',
      'helpPage.capture.shotStartKeys': screenshotCombo,
      'helpPage.capture.shotActions': 'Copy or pin the region',
      'helpPage.capture.shotActionsKeys': 'Toolbar under the selection',
      'helpPage.capture.shotCancel': 'Cancel',
      'helpPage.capture.shotCancelKeys': '<kbd>Esc</kbd> or the shortcut again',
      'helpPage.capture.pinClipboard': 'Pin the image on the clipboard',
      'helpPage.capture.pinClipboardKeys': pinCombo,
      'helpPage.capture.pinTitle': 'Pinned image',
      'helpPage.capture.pinZoom': 'Zoom around the pointer',
      'helpPage.capture.pinZoomKeys': 'Scroll',
      'helpPage.capture.pinOpacity': 'Opacity (10%–100%)',
      'helpPage.capture.pinOpacityKeys': '<kbd>Ctrl</kbd> + scroll',
      'helpPage.capture.pinLock': 'Lock / unlock position',
      'helpPage.capture.pinReset': 'Reset zoom and opacity',
      'helpPage.capture.pinResetKeys': kbdCombo(['Ctrl', '0']),
      'helpPage.capture.pinCopy': 'Copy / save image',
      'helpPage.capture.pinCopyKeys': `${copyCombo}<span class="help-key-sep" aria-hidden="true">/</span>${kbdCombo(['Ctrl', 'S'])}`,
      'helpPage.capture.pinClose': 'Close',
      'helpPage.capture.pinCloseKeys': '<kbd>Esc</kbd> / double-click',
      'helpPage.capture.zoomTitle': 'Screen zoom',
      'helpPage.capture.zoomToggle': 'Enter / exit zoom',
      'helpPage.capture.zoomToggleKeys': zoomCombo,
      'helpPage.capture.zoomLevel': 'Zoom in / out (1×–8×)',
      'helpPage.capture.zoomLevelKeys': 'Scroll, <kbd>↑</kbd> / <kbd>↓</kbd>',
      'helpPage.capture.zoomPan': 'Pan',
      'helpPage.capture.zoomPanKeys': 'Move the pointer',
      'helpPage.capture.zoomDraw': 'Freeze the view and draw on it',
      'helpPage.capture.zoomDrawKeys':
        'Left-click, or <kbd>1</kbd>–<kbd>8</kbd> <kbd>V</kbd> <kbd>T</kbd> <kbd>N</kbd>',
      'helpPage.capture.zoomResume': 'Back to panning',
      'helpPage.capture.zoomResumeKeys': '<kbd>Esc</kbd> or scroll',
      'helpPage.capture.zoomCopy': 'Copy the zoomed view',
      'helpPage.capture.zoomCopyKeys': copyCombo,
      'helpPage.capture.zoomShot': 'Screenshot the zoomed view',
      'helpPage.capture.zoomShotKeys': screenshotCombo,
      'helpPage.capture.inkTitle': 'Drawing while zoomed',
      'helpPage.capture.inkNew': 'New drawings',
      'helpPage.capture.inkNewValue': 'Merge into the frozen view and move with it',
      'helpPage.capture.inkEdit': 'Edit them later',
      'helpPage.capture.inkEditValue': 'Not possible',
      'helpPage.capture.inkExit': 'After leaving zoom',
      'helpPage.capture.inkExitValue': 'Earlier marks return; zoomed ones are dropped',
      'helpPage.tools.eyebrow': '04',
      'helpPage.tools.title': 'In-session tools',
      'helpPage.tools.lead':
        'Number keys and letter shortcuts switch tools. Press <kbd>V</kbd> for Select to marquee-select and batch move or delete.',
      'helpPage.tools.select': 'Select',
      'helpPage.tools.selectDesc':
        'Marquee or click to select; press <kbd>V</kbd> again for free-form lasso; drag to move as a group; double-press <kbd>V</kbd> to select all (again to clear) or <kbd>Ctrl</kbd>/<kbd>Command</kbd>+<kbd>A</kbd> to select all; <kbd>Delete</kbd> / <kbd>Backspace</kbd> removes; <kbd>Esc</kbd> clears selection',
      'helpPage.tools.pen': 'Pen',
      'helpPage.tools.penDesc': 'Freehand drawing with smooth curves; <kbd>D</kbd> cycles solid / dashed / dotted',
      'helpPage.tools.highlighter': 'Highlighter',
      'helpPage.tools.highlighterDesc': 'Semi-transparent highlight',
      'helpPage.tools.arrow': 'Arrow',
      'helpPage.tools.arrowDesc':
        'Arrow pointer line; select it and drag the midpoint to bend; <kbd>D</kbd> cycles dash style. Turn on Reverse arrow direction in Settings → General to put the head where you press',
      'helpPage.tools.rect': 'Rectangle',
      'helpPage.tools.rectDesc': 'Rectangle; <kbd>D</kbd> cycles dash style; <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd> steps fill opacity (on a mask, <kbd>F</kbd> returns to a color fill); <kbd>M</kbd> switches to a mosaic mask',
      'helpPage.tools.ellipse': 'Ellipse',
      'helpPage.tools.ellipseDesc': 'Ellipse; <kbd>D</kbd> cycles dash style; <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd> steps fill opacity (on a mask, <kbd>F</kbd> returns to a color fill); <kbd>M</kbd> switches to a mosaic mask',
      'helpPage.tools.line': 'Line',
      'helpPage.tools.lineDesc':
        'Straight line segment; select it and drag the midpoint to bend; <kbd>D</kbd> cycles dash style',
      'helpPage.tools.eraser': 'Eraser',
      'helpPage.tools.eraserDesc':
        'Separate width; press <kbd>7</kbd> again while selected to switch stroke / object erase (also in Settings → General)',
      'helpPage.tools.laser': 'Laser',
      'helpPage.tools.laserDesc': 'Temporary ink that fades from the oldest tip first',
      'helpPage.tools.text': 'Text',
      'helpPage.tools.textDesc': 'Double-click to place; scroll to resize',
      'helpPage.tools.stamp': 'Stamp',
      'helpPage.tools.stampDesc':
        'Click to place numbered or lettered markers; press <kbd>N</kbd> again to toggle; <kbd>Shift</kbd>+<kbd>N</kbd> resets the counter',
      'helpPage.session.tableAria': 'In-session edit shortcuts',
      'helpPage.session.toolbar': 'Toolbar',
      'helpPage.session.delete': 'Delete selection',
      'helpPage.session.deleteKeys': '<kbd>Delete</kbd> / <kbd>Backspace</kbd>',
      'helpPage.session.nudge': 'Nudge selection',
      'helpPage.session.nudgeKeys': '<kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> / <kbd>Shift</kbd>',
      'helpPage.session.undo': 'Undo',
      'helpPage.session.undoKeys': `${undoCombo} <span class="help-key-sep" aria-hidden="true">/</span> ${undoComboMac}`,
      'helpPage.session.redo': 'Redo',
      'helpPage.session.redoKeys': `${redoCombo} <span class="help-key-sep" aria-hidden="true">/</span> ${redoComboMac}`,
      'helpPage.session.width': 'Stroke width',
      'helpPage.session.widthKeys': '<kbd>Ctrl</kbd> + scroll',
      'helpPage.session.dash': 'Stroke style',
      'helpPage.session.dashKeys': '<kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd>',
      'helpPage.session.fill': 'Fill',
      'helpPage.session.fillKeys': '<kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd>',
      'helpPage.session.mosaic': 'Mosaic',
      'helpPage.session.mosaicKeys': '<kbd>M</kbd>',
      'helpPage.session.border': 'Border',
      'helpPage.session.copy': 'Copy screen',
      'helpPage.session.copyKeys': `${copyCombo} <span class="help-key-sep" aria-hidden="true">/</span> ${copyComboMac}`,
      'helpPage.session.widthHint':
        'Pen, laser, arrow, rectangle, ellipse, and line share one width; highlighter and eraser each have their own; text and stamp share one size group. With a selection, edits the selected shapes.',
      'helpPage.session.dashHint':
        'Cycle solid → dashed → dotted for pen, line, arrow, rectangle, and ellipse; with a selection, edits the selected shapes. Shift+D reverses.',
      'helpPage.session.fillHint':
        'Step rectangles and ellipses through outline → 25% → 50% → 75% → solid fill: translucent to highlight an area without hiding it, solid to cover content on screen; with a selection, edits the selected shapes. Shift+F reverses; B shows or hides the border on filled shapes; M switches the shape to an opaque mosaic mask sampled from the desktop under it; F returns it to a normal color fill.',
      'helpPage.draw.eyebrow': '05',
      'helpPage.draw.title': 'Drawing modifiers, colors & whiteboard',
      'helpPage.draw.lead':
        'Hold modifiers while dragging to snap shapes. Cycle colors and stroke styles without leaving the canvas.',
      'helpPage.draw.modifiersTitle': 'Modifier + drag',
      'helpPage.draw.line': 'Line',
      'helpPage.draw.lineKeys': '<kbd>Alt</kbd> / <kbd>⌥</kbd> + drag',
      'helpPage.draw.rect': 'Rectangle',
      'helpPage.draw.rectKeys': '<kbd>Ctrl</kbd> / <kbd>⌘</kbd> + drag',
      'helpPage.draw.square': 'Square',
      'helpPage.draw.squareKeys': '<kbd>Ctrl</kbd>+<kbd>Alt</kbd> / <kbd>⌘</kbd>+<kbd>⌥</kbd> + drag',
      'helpPage.draw.ellipse': 'Ellipse',
      'helpPage.draw.ellipseKeys': '<kbd>Shift</kbd> / <kbd>⇧</kbd> + drag',
      'helpPage.draw.circle': 'Circle',
      'helpPage.draw.circleKeys': '<kbd>Shift</kbd>+<kbd>Alt</kbd> / <kbd>⇧</kbd>+<kbd>⌥</kbd> + drag',
      'helpPage.draw.arrow': 'Arrow',
      'helpPage.draw.arrowKeys': '<kbd>Ctrl</kbd>+<kbd>Shift</kbd> / <kbd>⌘</kbd>+<kbd>⇧</kbd> + drag',
      'helpPage.draw.colorsTitle': 'Colors & stroke style',
      'helpPage.draw.colorsPrevNext': 'Prev / next color (edits the selection)',
      'helpPage.draw.colorsKeys': '<kbd>Q</kbd> / <kbd>E</kbd>',
      'helpPage.draw.dashStyle': 'Stroke style',
      'helpPage.draw.dashKeys': '<kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd>',
      'helpPage.draw.fill': 'Fill',
      'helpPage.draw.fillKeys': '<kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd>',
      'helpPage.draw.mosaic': 'Mosaic mask',
      'helpPage.draw.mosaicKeys': '<kbd>M</kbd>',
      'helpPage.draw.border': 'Border',
      'helpPage.draw.rightClick': 'Hold to erase (release restores tool)',
      'helpPage.draw.rightClickKeys': 'Hold right-click',
      'helpPage.draw.boardTitle': 'Whiteboard',
      'helpPage.draw.boardToggle': 'Enter / exit',
      'helpPage.draw.boardCopy': 'Copy whiteboard',
      'helpPage.draw.boardCopyKeys': `${copyCombo} <span class="help-key-sep" aria-hidden="true">/</span> ${copyComboMac}`,
      'helpPage.draw.boardExit': 'Exit whiteboard',
      'helpPage.settings.eraserTitle': 'Eraser modes',
      'helpPage.settings.eraserBody':
        'Stroke: erase pixels along the drag path (undoable). Object: delete entire shapes or text when you pass over them (undoable). Element dragging is disabled while the eraser is selected, even with hover drag on. Switch in Settings → General, or press <kbd>7</kbd> again while the eraser is selected.',
      'helpPage.settings.boardTitle': 'Whiteboard & content',
      'helpPage.settings.boardBody':
        'Default entry chooses screen overlay or whiteboard. Keep ink after exit means the toggle-annotation shortcut leaves your drawings on screen as a click-through layer over the desktop, and one Esc does the same while a second Esc tucks the layer away. Keep on W toggle preserves drawings when switching modes without exiting; turn off to start with a blank whiteboard each time you press W. Configure these in Settings → General.',
      'helpPage.tips.eyebrow': '06',
      'helpPage.tips.title': 'Click-through & drag tips',
      'helpPage.tips.lead': 'Keep marks on screen while you present — then move or edit when needed.',
      'helpPage.tips.throughTitle': 'Click-through mode',
      'helpPage.tips.throughBody': `Toggle from the toolbar, with ${clickThroughCombo} (global), or <kbd>X</kbd> while drawing. Marks stay visible; clicks reach the app below. Press ${enterCombo} (toggle annotation) or <kbd>Esc</kbd> to resume drawing.`,
      'helpPage.tips.selectTitle': 'Select & batch edit',
      'helpPage.tips.selectBody':
        'Press <kbd>V</kbd> for Select. Marquee or click to select (hold <kbd>Shift</kbd> to add); press <kbd>V</kbd> again for free-form lasso (remembered for next time). Double-press <kbd>V</kbd> to select all marks (again to clear), or press <kbd>Ctrl</kbd>/<kbd>Command</kbd>+<kbd>A</kbd> to select all. Drag the selection to move; arrow keys nudge it (1px, <kbd>Shift</kbd> 10px); <kbd>Delete</kbd> / <kbd>Backspace</kbd> to remove; <kbd>Esc</kbd> clears selection.',
      'helpPage.tips.dragTitle': 'Drag elements',
      'helpPage.tips.dragBody':
        'In General settings: off, hover to drag, or hold Ctrl/Command to drag. Disabled while eraser is selected. Prefer Select (<kbd>V</kbd>) for moving several marks at once.',
      'helpPage.tips.textTitle': 'Edit text',
      'helpPage.tips.textBody': `Double-click text to re-edit; in <kbd>T</kbd> mode, double-click empty area to create. Confirm with ${confirmCombo} (macOS: ${confirmComboMac}) or double right-click.`,
      'helpPage.tips.toolbarTitle': 'Toolbar',
      'helpPage.tips.toolbarBody':
        'Press Space for the floating toolbar. Panel actions keep it open; canvas actions collapse it. Pin to stay visible. Pen / pointer switch drawing and click-through.',
      'nav.capture': 'Screenshot & zoom',
      'tool.pen': 'Pen',
      'tool.highlighter': 'Highlighter',
      'tool.arrow': 'Arrow',
      'tool.rect': 'Rectangle',
      'tool.ellipse': 'Ellipse',
      'tool.laser': 'Laser',
      'tool.text': 'Text',
      'tool.stamp': 'Stamp',
      'color.red': 'Red',
      'color.orange': 'Orange',
      'color.yellow': 'Yellow',
      'color.green': 'Green',
      'color.blue': 'Blue',
      'hero.pill': 'Free & open source · ~1.5\u00a0MB · Windows & macOS',
      'hero.title': '<span class="ink-hl">Draw</span> right on your <span class="ink-circle">screen</span>.',
      'hero.lead': 'Press a shortcut to annotate over any app, capture and pin, or zoom in on the details.',
      'hero.download': 'Free download',
      'hero.store': 'Microsoft Store',
      'hero.keys': `Press ${enterCombo} to start drawing (<kbd>⌘</kbd> on macOS)`,
      'hero.try': 'Go ahead, draw on this page',
      'hero.toolbar.aria': 'Try the drawing tools on this page',
      'hero.toolbar.undo': 'Undo (Ctrl+Z)',
      'hero.toolbar.clear': 'Clear drawings',
      'hero.stage.file': 'Q3 review.pptx',
      'hero.stage.aria': 'A slide with three metrics. The conversion rate is circled in red and marked with an arrow.',
      'hero.stage.title': 'Q3 growth review',
      'hero.stage.sub': 'July – September · Product team',
      'hero.stage.users': 'Total users',
      'hero.stage.active': 'Daily active',
      'hero.stage.conversion': 'Conversion',
      'hero.stage.note': 'key metric',
      'features.title': 'More than a <span class="ink-under">pen</span>',
      'features.lead': 'Annotate, click through, capture, pin, zoom, and whiteboard, all one shortcut away.',
      'annotate.title': '11 annotation tools',
      'annotate.body':
        'Pen, highlighter, arrow, rectangle, ellipse, line, eraser, laser, text, and numbered stamps, plus a select tool to move or delete marks in bulk. Every tool has a single-key shortcut.',
      'annotate.tabsAria': 'Preview a tool',
      'annotate.demoAria': 'A sign-up funnel chart with the selected tool drawn over it',
      'annotate.demo.title': 'Sign-up funnel',
      'annotate.demo.sub': 'Last 30 days',
      'annotate.demo.visit': 'Visit',
      'annotate.demo.signup': 'Sign up',
      'annotate.demo.verify': 'Verify',
      'annotate.demo.pay': 'Pay',
      'annotate.demo.textNote': '-62% here?',
      'capture.title': 'Screenshot & pin',
      'capture.body':
        'Freeze the screen, drag a region, then copy it or pin it above every window. Images on the clipboard pin just as easily, so a reference stays in view while you work.',
      'capture.tipZoom': '<b>Scroll</b> zoom around the pointer',
      'capture.tipOpacity': '<b><kbd>Ctrl</kbd> + scroll</b> opacity 10–100%',
      'capture.tipLock': '<b><kbd>L</kbd></b> lock position',
      'capture.tipClose': '<b><kbd>Esc</kbd> / double-click</b> close',
      'capture.copy': 'Copy',
      'capture.pin': 'Pin',
      'capture.cancel': 'Cancel',
      'capture.pinAria':
        'A pinned screenshot of a chart. Drag to move, scroll to zoom, Ctrl + scroll to change opacity.',
      'capture.opacity': 'Pin opacity',
      'capture.hint': 'Drag the pin, scroll over it to zoom',
      'zoom.title': 'Screen zoom up to 8×',
      'zoom.body':
        'Freeze the screen and magnify it, like ZoomIt. Move to pan, scroll to zoom, and click to draw on the zoomed view. Small print and dense code become readable for everyone watching.',
      'zoom.demoAria': 'Zoom preview. Use the arrow keys to change the zoom level.',
      'zoom.in': 'Zoom in',
      'zoom.out': 'Zoom out',
      'zoom.hint': 'Move over the code to pan',
      'through.title': 'Click-through mode',
      'through.body':
        'Your marks stay on screen while the mouse and keyboard go back to the app below. Click links, scroll, and select text without wiping anything.',
      'through.demo.line1': 'Release checklist',
      'through.demo.line2': 'Ship the build on Friday',
      'through.demo.line3': 'Update the docs',
      'through.toggle': 'Click-through',
      'through.on': 'On: clicks reach the app below',
      'through.off': 'Off: clicks keep drawing',
      'board.title': 'Whiteboard',
      'board.body':
        'Switch to a clean white or black board, sketch the idea, then copy it as an image for chat or docs.',
      'board.toggle': 'Switch board color',
      'stroke.title': 'Strokes that look right',
      'stroke.body':
        'Cycle solid, dashed, and dotted. Hold still for half a second and a wobbly line snaps straight. Brush strokes thin out when you write fast.',
      'keys.title': 'Every action has a key',
      'keys.eyebrow': 'Cheat sheet',
      'keys.draw': 'Annotate',
      'keys.through': 'Click-through',
      'keys.shot': 'Screenshot',
      'keys.pin': 'Pin clipboard',
      'keys.zoom': 'Zoom',
      'keys.toolbar': 'Toolbar',
      'keys.more': 'All shortcuts →',
      'scenes.title': 'Wherever you explain things',
      'scenes.lead': 'The same few shortcuts cover a lecture, a product demo, a call, and a tutorial.',
      'scenes.teach.tab': 'Teaching',
      'scenes.teach.title': 'Mark up the slide, then work it out on the board',
      'scenes.teach.body':
        'Circle the key line on your slides, press <kbd>W</kbd> to derive a formula on a clean board, and copy the board to send to the class.',
      'scenes.demo.tab': 'Product demos',
      'scenes.demo.title': 'Point at it, then keep clicking',
      'scenes.demo.body':
        'Draw an arrow to the button you are about to press, switch on click-through, and keep driving the product while the arrow stays.',
      'scenes.meet.tab': 'Meetings',
      'scenes.meet.title': 'Show where, without leaving a mess',
      'scenes.meet.body':
        'While sharing your screen, the laser pointer shows where to look and fades on its own. Capture the part you are discussing and pin it beside the call.',
      'scenes.record.tab': 'Recordings',
      'scenes.record.title': 'Zoom in, number the steps, hide the secrets',
      'scenes.record.body':
        'Zoom into small settings, number each step with stamps, and press <kbd>F</kbd> for a solid rectangle that covers a token or an email address.',
      'scenes.record.fill': 'Fill',
      'values.freeTitle': 'Free and open source',
      'values.lightTitle': 'Light enough to forget',
      'values.localFigure': 'Local',
      'values.localTitle': 'No account, no upload',
      'values.platformTitle': 'Windows and macOS',
      'download.title': 'Download MarkerOn',
      'download.lead': 'Updates keep your shortcuts, colors, widths, and toolbar position.',
      'download.recommended': 'Recommended',
      'download.githubTitle': 'GitHub Releases',
      'download.githubDesc': 'Windows installer, Windows portable zip, and macOS builds for Apple silicon and Intel.',
      'download.githubCta': 'Download latest',
      'download.storeTitle': 'Microsoft Store',
      'download.storeDesc': 'Install on Windows and get updates through the Store.',
      'download.storeCta': 'Open in Store →',
      'download.portableTitle': 'Windows portable',
      'download.portableDesc': 'Extract and run. Settings stay in a data folder next to the exe.',
      'download.portableCta': 'Get the zip →',
      'download.copy': 'Copy',
      'download.copied': 'Copied',
      'download.copySelect': 'Press Ctrl+C',
      'download.note':
        'Official downloads are GitHub Releases and the Microsoft Store only. Third-party mirrors may be outdated or repackaged.',
      'faq.title': 'Questions',
      'faq.lead':
        'Can’t find it here? Read the <a href="help.html">help page</a> or <a href="https://github.com/ifer47/markeron/issues">open an issue</a>.',
      'faq.q1': 'What is MarkerOn for?',
      'faq.a1':
        'Live screen annotation for teaching, demos, meetings, and recordings. Draw over any app, then capture, pin, or zoom what you are explaining.',
      'faq.q2': 'How does click-through mode work?',
      'faq.a2': `Press ${clickThroughCombo}, or <kbd>X</kbd> while drawing. Your marks stay visible while clicks, scrolling, and typing reach the app underneath. Press it again to go back to drawing.`,
      'faq.q3': 'How do screenshots and pins work?',
      'faq.a3': `${screenshotCombo} freezes the screen. Drag a region, then copy it or pin it. ${pinCombo} pins the image on the clipboard. On a pin, scroll to zoom, <kbd>Ctrl</kbd>+scroll to change opacity, <kbd>L</kbd> to lock it, and <kbd>Esc</kbd> or double-click to close.`,
      'faq.q4': 'How do I zoom the screen?',
      'faq.a4': `${zoomCombo} freezes and magnifies the screen up to 8×. Move to pan and scroll to zoom. Click to draw on the zoomed view; <kbd>Esc</kbd> goes back to panning, and <kbd>Esc</kbd> again leaves zoom with your earlier annotations intact.`,
      'faq.q5': 'What are the shortcuts on macOS?',
      'faq.a5':
        'Use <kbd>⌘</kbd> wherever this page says <kbd>Ctrl</kbd>, and <kbd>⌥</kbd> for <kbd>Alt</kbd>. Every shortcut can be changed in Settings.',
      'faq.q6': 'Does it need an account or an internet connection?',
      'faq.a6':
        'No. There is no sign-up and no telemetry, and your drawings and screenshots never leave your computer.',
      'footer.license':
        '<a href="https://github.com/ifer47/markeron" translate="no">MarkerOn</a> is open source under the MIT License.',
      'footer.sponsor': 'Support development',
      'footer.feedback': 'Feedback and issues',
      'footer.tagline': 'A lightweight screen annotation tool for Windows and macOS. Free and open source.',
      'footer.product': 'Product',
      'footer.resources': 'Resources',
      'footer.community': 'Community',
      'footer.releases': 'Release notes',
      'footer.video': 'Video tutorial',
      'scenes.listAria': 'Use cases',
      'values.aria': 'Why MarkerOn',
      'footer.current': 'Current website',
      'footer.classic': 'Classic website',
    },
    'zh-CN': {
      'meta.title': 'MarkerOn - 轻量级屏幕标注工具',
      'meta.description':
        'MarkerOn 是一款免费开源的屏幕标注工具，支持 Windows 和 macOS：在任意应用上绘画，穿透操作，截图贴图，屏幕放大，还有白板模式。',
      'meta.keywords': '屏幕标注工具, 屏幕画笔, 穿透模式, 截图贴图, 屏幕放大, 桌面白板, ZoomIt 替代',
      'meta.ogTitle': 'MarkerOn - 轻量级屏幕标注工具',
      'meta.ogDescription': '在任意应用上绘画标注，穿透操作下层应用，截图贴图，并把屏幕放大到 8 倍。',
      'helpPage.meta.title': 'MarkerOn 帮助与快捷键',
      'helpPage.meta.description':
        'MarkerOn 快捷键与使用帮助：全局热键、绘画工具、穿透模式、白板与修饰键提示，适用于 Windows 和 macOS。',
      'helpPage.meta.keywords': 'MarkerOn 帮助, 屏幕标注快捷键, 穿透模式, 白板快捷键, Ctrl+Shift+D, 键盘绘画',
      'helpPage.meta.ogTitle': 'MarkerOn 帮助与快捷键',
      'helpPage.meta.ogDescription': '查阅 MarkerOn 快捷键：进入标注、切换工具、穿透模式、白板、颜色与拖拽技巧。',
      skip: '跳到主要内容',
      'nav.aria': '主导航',
      'nav.brandAria': 'MarkerOn 首页',
      'nav.linksAria': '产品链接',
      'nav.features': '功能',
      'nav.help': '帮助',
      'nav.download': '下载',
      'nav.faq': '常见问题',
      'nav.sponsor': '赞助',
      'sponsorBanner.aria': '赞助',
      'sponsorBanner.badge': '独家赞助招募',
      'sponsorBanner.text':
        '正在招募 MarkerOn 独家赞助商，品牌 Logo 将同步展示在官网、GitHub README 与软件内致谢页，也欢迎个人打赏',
      'sponsorBanner.cta': '了解详情 →',
      'sponsorBanner.close': '关闭',
      'nav.github': 'GitHub',
      'nav.langAria': '语言',
      'nav.langEn': '英语',
      'nav.langZh': '中文',
      'helpPage.eyebrow': '快捷键速查',
      'helpPage.title': '帮助与快捷键',
      'helpPage.lead': '面向演示与教学的快捷键优先标注。本页速查全局热键、工具、修饰键与穿透模式。',
      'helpPage.video': '更想看演示？观看 B 站使用教程 →',
      'helpPage.tocAria': '本页目录',
      'helpPage.toc.quick': '快速开始',
      'helpPage.toc.global': '全局',
      'helpPage.toc.tools': '工具',
      'helpPage.toc.draw': '绘制与白板',
      'helpPage.toc.tips': '技巧',
      'helpPage.aside.aria': '常用快捷键',
      'helpPage.aside.title': '速查卡',
      'helpPage.aside.sub': '最常用 4 个',
      'helpPage.aside.enter': '进入标注',
      'helpPage.aside.enterKeys': enterCombo,
      'helpPage.aside.through': '穿透模式',
      'helpPage.aside.throughKeys': clickThroughCombo,
      'helpPage.aside.toolbar': '工具栏',
      'helpPage.aside.exit': '退出标注',
      'helpPage.th.action': '功能',
      'helpPage.th.windows': 'Windows',
      'helpPage.th.macos': 'macOS',
      'helpPage.quick.eyebrow': '01',
      'helpPage.quick.title': '快速开始',
      'helpPage.quick.lead': '从托盘到第一笔，只需几个按键。',
      'helpPage.quick.step1Title': '启动',
      'helpPage.quick.step1Body': 'MarkerOn 在系统托盘运行。应用已在后台时再次启动会切换标注 — 与点击托盘图标相同。',
      'helpPage.quick.step2Title': '进入标注',
      'helpPage.quick.step2Body': `按 ${enterCombo}，即可在任意应用上方绘画。macOS 上按 ${enterComboMac}。`,
      'helpPage.quick.step3Title': '标注可见，继续操作',
      'helpPage.quick.step3Body': `按 ${clickThroughCombo} 进入穿透模式，标注保持可见并可点击下层。<kbd>Esc</kbd> 回到绘制。<kbd>Space</kbd> 呼出工具栏。`,
      'helpPage.global.eyebrow': '02',
      'helpPage.global.title': '全局快捷键',
      'helpPage.global.lead': '随时可用 — 即使叠加层未激活。',
      'helpPage.global.tableAria': '全局快捷键表',
      'helpPage.global.toggle': '开启 / 退出标注',
      'helpPage.global.toggleWin': enterCombo,
      'helpPage.global.toggleMac': enterComboMac,
      'helpPage.global.clear': '清除所有标注（可撤销）',
      'helpPage.global.clearWin': clearCombo,
      'helpPage.global.clearMac': clearComboMac,
      'helpPage.global.through': '切换穿透模式',
      'helpPage.global.throughWin': clickThroughCombo,
      'helpPage.global.throughMac': clickThroughComboMac,
      'helpPage.global.screenshot': '截图（框选区域）',
      'helpPage.global.screenshotWin': screenshotCombo,
      'helpPage.global.screenshotMac': screenshotComboMac,
      'helpPage.global.pin': '贴图（剪贴板图片）',
      'helpPage.global.pinWin': pinCombo,
      'helpPage.global.pinMac': pinComboMac,
      'helpPage.global.note': '绘制中可按 <kbd>X</kbd> 或 <kbd>`</kbd> 切换穿透，或按 <kbd>Esc</kbd> 退出标注。',
      'helpPage.toc.capture': '截图与放大',
      'helpPage.global.zoom': '屏幕放大（再按一次退出）',
      'helpPage.global.zoomWin': zoomCombo,
      'helpPage.global.zoomMac': zoomComboMac,
      'helpPage.capture.eyebrow': '03',
      'helpPage.capture.title': '截图、贴图与屏幕放大',
      'helpPage.capture.lead':
        '这些快捷键在任何时候都能用，不需要先进入标注。macOS 上把 <kbd>Ctrl</kbd> 换成 <kbd>⌘</kbd>，<kbd>Alt</kbd> 换成 <kbd>⌥</kbd>。',
      'helpPage.capture.shotTitle': '截图',
      'helpPage.capture.shotStart': '冻结屏幕并框选区域',
      'helpPage.capture.shotStartKeys': screenshotCombo,
      'helpPage.capture.shotActions': '复制或贴图',
      'helpPage.capture.shotActionsKeys': '选区下方的工具条',
      'helpPage.capture.shotCancel': '取消',
      'helpPage.capture.shotCancelKeys': '<kbd>Esc</kbd> 或再按一次快捷键',
      'helpPage.capture.pinClipboard': '贴出剪贴板里的图片',
      'helpPage.capture.pinClipboardKeys': pinCombo,
      'helpPage.capture.pinTitle': '贴图窗口',
      'helpPage.capture.pinZoom': '以鼠标为中心缩放',
      'helpPage.capture.pinZoomKeys': '滚轮',
      'helpPage.capture.pinOpacity': '透明度（10%–100%）',
      'helpPage.capture.pinOpacityKeys': '<kbd>Ctrl</kbd> + 滚轮',
      'helpPage.capture.pinLock': '锁定 / 解锁位置',
      'helpPage.capture.pinReset': '重置缩放与透明度',
      'helpPage.capture.pinResetKeys': kbdCombo(['Ctrl', '0']),
      'helpPage.capture.pinCopy': '复制 / 保存图片',
      'helpPage.capture.pinCopyKeys': `${copyCombo}<span class="help-key-sep" aria-hidden="true">/</span>${kbdCombo(['Ctrl', 'S'])}`,
      'helpPage.capture.pinClose': '关闭',
      'helpPage.capture.pinCloseKeys': '<kbd>Esc</kbd> / 双击',
      'helpPage.capture.zoomTitle': '屏幕放大',
      'helpPage.capture.zoomToggle': '进入 / 退出放大',
      'helpPage.capture.zoomToggleKeys': zoomCombo,
      'helpPage.capture.zoomLevel': '放大 / 缩小（1×–8×）',
      'helpPage.capture.zoomLevelKeys': '滚轮、<kbd>↑</kbd> / <kbd>↓</kbd>',
      'helpPage.capture.zoomPan': '平移',
      'helpPage.capture.zoomPanKeys': '移动鼠标',
      'helpPage.capture.zoomDraw': '冻结画面并在上面标注',
      'helpPage.capture.zoomDrawKeys':
        '左键单击，或按 <kbd>1</kbd>–<kbd>8</kbd> <kbd>V</kbd> <kbd>T</kbd> <kbd>N</kbd>',
      'helpPage.capture.zoomResume': '回到平移',
      'helpPage.capture.zoomResumeKeys': '<kbd>Esc</kbd> 或滚动滚轮',
      'helpPage.capture.zoomCopy': '复制放大后的画面',
      'helpPage.capture.zoomCopyKeys': copyCombo,
      'helpPage.capture.zoomShot': '截取放大后的画面',
      'helpPage.capture.zoomShotKeys': screenshotCombo,
      'helpPage.capture.inkTitle': '放大时的标注',
      'helpPage.capture.inkNew': '新画的内容',
      'helpPage.capture.inkNewValue': '合进冻结画面，随画面平移缩放',
      'helpPage.capture.inkEdit': '之后能否编辑',
      'helpPage.capture.inkEditValue': '不能',
      'helpPage.capture.inkExit': '退出放大后',
      'helpPage.capture.inkExitValue': '恢复之前的标注，放大时画的丢弃',
      'helpPage.tools.eyebrow': '04',
      'helpPage.tools.title': '标注模式内工具',
      'helpPage.tools.lead': '数字键与字母快捷键切换工具。按 <kbd>V</kbd> 进入选择，可框选后批量移动或删除。',
      'helpPage.tools.select': '选择',
      'helpPage.tools.selectDesc':
        '框选或点选；再按 <kbd>V</kbd> 切换自由选择（套索）；拖动整组移动；双击 <kbd>V</kbd> 全选（再次双击取消全选），或按 <kbd>Ctrl</kbd>/<kbd>Command</kbd>+<kbd>A</kbd> 全选；<kbd>Delete</kbd> / <kbd>Backspace</kbd> 删除；<kbd>Esc</kbd> 清空选中',
      'helpPage.tools.pen': '画笔',
      'helpPage.tools.penDesc': '自由绘画，贝塞尔曲线平滑；按 <kbd>D</kbd> 循环实线 / 虚线 / 点线',
      'helpPage.tools.highlighter': '荧光笔',
      'helpPage.tools.highlighterDesc': '半透明高亮标记',
      'helpPage.tools.arrow': '箭头',
      'helpPage.tools.arrowDesc':
        '带箭头指示线；选中后拖中点可弯曲；按 <kbd>D</kbd> 循环线型；在「设置 → 常规」打开「反转箭头方向」后，按下处即为箭头尖',
      'helpPage.tools.rect': '矩形',
      'helpPage.tools.rectDesc': '矩形；按 <kbd>D</kbd> 循环线型；按 <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd> 切换填充透明度（马赛克下按 <kbd>F</kbd> 切回颜色填充）；按 <kbd>M</kbd> 改为马赛克打码',
      'helpPage.tools.ellipse': '椭圆',
      'helpPage.tools.ellipseDesc': '椭圆；按 <kbd>D</kbd> 循环线型；按 <kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd> 切换填充透明度（马赛克下按 <kbd>F</kbd> 切回颜色填充）；按 <kbd>M</kbd> 改为马赛克打码',
      'helpPage.tools.line': '直线',
      'helpPage.tools.lineDesc': '直线段；选中后拖中点可弯曲；按 <kbd>D</kbd> 循环线型',
      'helpPage.tools.eraser': '橡皮擦',
      'helpPage.tools.eraserDesc':
        '独立线宽；选中后再按 <kbd>7</kbd> 切换轨迹 / 对象擦除（也可在「设置 → 常规」中切换）',
      'helpPage.tools.laser': '激光笔',
      'helpPage.tools.laserDesc': '临时笔迹，先画的部分先淡出',
      'helpPage.tools.text': '文字',
      'helpPage.tools.textDesc': '双击放置，滚轮调字号',
      'helpPage.tools.stamp': '序号',
      'helpPage.tools.stampDesc':
        '单击放置数字或字母标记；再按 <kbd>N</kbd> 切换数字/字母；<kbd>Shift</kbd>+<kbd>N</kbd> 重置计数',
      'helpPage.session.tableAria': '标注模式内编辑快捷键',
      'helpPage.session.toolbar': '工具栏',
      'helpPage.session.delete': '删除选中',
      'helpPage.session.deleteKeys': '<kbd>Delete</kbd> / <kbd>Backspace</kbd>',
      'helpPage.session.nudge': '微移选中图形',
      'helpPage.session.nudgeKeys': '<kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd> / <kbd>Shift</kbd>',
      'helpPage.session.undo': '撤销',
      'helpPage.session.undoKeys': `${undoCombo} <span class="help-key-sep" aria-hidden="true">/</span> ${undoComboMac}`,
      'helpPage.session.redo': '重做',
      'helpPage.session.redoKeys': `${redoCombo} <span class="help-key-sep" aria-hidden="true">/</span> ${redoComboMac}`,
      'helpPage.session.width': '调整线宽',
      'helpPage.session.widthKeys': '<kbd>Ctrl</kbd> + 滚轮',
      'helpPage.session.dash': '线型',
      'helpPage.session.dashKeys': '<kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd>',
      'helpPage.session.fill': '填充',
      'helpPage.session.fillKeys': '<kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd>',
      'helpPage.session.mosaic': '马赛克打码',
      'helpPage.session.mosaicKeys': '<kbd>M</kbd>',
      'helpPage.session.border': '边框',
      'helpPage.session.copy': '复制屏幕',
      'helpPage.session.copyKeys': `${copyCombo} <span class="help-key-sep" aria-hidden="true">/</span> ${copyComboMac}`,
      'helpPage.session.widthHint':
        '画笔、激光笔与箭头 / 矩形 / 椭圆 / 直线共用粗细；荧光笔、橡皮擦各自独立；文字与序号共用字号组；选中图形时直接修改选中项。',
      'helpPage.session.dashHint':
        '画笔 / 直线 / 箭头 / 矩形 / 椭圆：实线 → 虚线 → 点线；选中图形时直接修改选中项；Shift+D 反向循环。',
      'helpPage.session.fillHint': '矩形、椭圆：仅边框 → 25% → 50% → 75% → 实色；半透明用来高亮区域且不遮挡内容，实色可用来遮挡屏幕内容；选中图形时直接修改选中项；Shift+F 反向循环；有填充的图形可用 B 显示或隐藏边框；M 改为不透光的马赛克打码，直接取框内桌面画面做遮挡；按 F 可切回普通颜色填充。',
      'helpPage.draw.eyebrow': '05',
      'helpPage.draw.title': '绘制修饰键、颜色与白板',
      'helpPage.draw.lead': '拖动时按住修饰键吸附形状；无需离开画布即可切换颜色与线型。',
      'helpPage.draw.modifiersTitle': '修饰键 + 拖动',
      'helpPage.draw.line': '直线',
      'helpPage.draw.lineKeys': '<kbd>Alt</kbd> / <kbd>⌥</kbd> + 拖动',
      'helpPage.draw.rect': '矩形',
      'helpPage.draw.rectKeys': '<kbd>Ctrl</kbd> / <kbd>⌘</kbd> + 拖动',
      'helpPage.draw.square': '正方形',
      'helpPage.draw.squareKeys': '<kbd>Ctrl</kbd>+<kbd>Alt</kbd> / <kbd>⌘</kbd>+<kbd>⌥</kbd> + 拖动',
      'helpPage.draw.ellipse': '椭圆',
      'helpPage.draw.ellipseKeys': '<kbd>Shift</kbd> / <kbd>⇧</kbd> + 拖动',
      'helpPage.draw.circle': '正圆',
      'helpPage.draw.circleKeys': '<kbd>Shift</kbd>+<kbd>Alt</kbd> / <kbd>⇧</kbd>+<kbd>⌥</kbd> + 拖动',
      'helpPage.draw.arrow': '箭头',
      'helpPage.draw.arrowKeys': '<kbd>Ctrl</kbd>+<kbd>Shift</kbd> / <kbd>⌘</kbd>+<kbd>⇧</kbd> + 拖动',
      'helpPage.draw.colorsTitle': '颜色与线型',
      'helpPage.draw.colorsPrevNext': '上一个 / 下一个颜色（选中时修改选中图形）',
      'helpPage.draw.colorsKeys': '<kbd>Q</kbd> / <kbd>E</kbd>',
      'helpPage.draw.dashStyle': '线型',
      'helpPage.draw.dashKeys': '<kbd>D</kbd> / <kbd>Shift</kbd>+<kbd>D</kbd>',
      'helpPage.draw.fill': '填充',
      'helpPage.draw.fillKeys': '<kbd>F</kbd> / <kbd>Shift</kbd>+<kbd>F</kbd>',
      'helpPage.draw.mosaic': '马赛克打码',
      'helpPage.draw.mosaicKeys': '<kbd>M</kbd>',
      'helpPage.draw.border': '边框',
      'helpPage.draw.rightClick': '按住擦除（松开恢复原工具）',
      'helpPage.draw.rightClickKeys': '按住右键',
      'helpPage.draw.boardTitle': '白板',
      'helpPage.draw.boardToggle': '进入 / 退出',
      'helpPage.draw.boardCopy': '复制白板',
      'helpPage.draw.boardCopyKeys': `${copyCombo} <span class="help-key-sep" aria-hidden="true">/</span> ${copyComboMac}`,
      'helpPage.draw.boardExit': '退出白板',
      'helpPage.settings.eraserTitle': '橡皮擦模式',
      'helpPage.settings.eraserBody':
        '轨迹擦除：按路径局部擦除像素（可撤销）。对象擦除：划过图形或文字时删除整个元素（可撤销）。使用橡皮擦时不会触发元素拖拽，即使已开启悬停拖动。可在「设置 → 常规」中切换，或在已选中橡皮擦时再按 <kbd>7</kbd>。',
      'helpPage.settings.boardTitle': '白板与内容',
      'helpPage.settings.boardBody':
        '默认进入选择屏幕叠加或白底画布。退出后保留绘制内容：快捷键关闭标注时笔迹留在桌面（可穿透操作下层窗口），Esc 按一次同样留笔迹、再按一次才完全收起。按 W 切换时保留：在标注模式内切换屏幕/白板时不重置画布；关闭后每次按 W 进入白板均为空白画布。可在「设置 → 常规」中配置。',
      'helpPage.tips.eyebrow': '06',
      'helpPage.tips.title': '穿透与拖拽技巧',
      'helpPage.tips.lead': '演示时让标注留在屏幕上 — 需要时再移动或编辑。',
      'helpPage.tips.throughTitle': '穿透模式',
      'helpPage.tips.throughBody': `在工具栏切换，或按 ${clickThroughCombo}（全局）、绘制中按 <kbd>X</kbd>。标注保持可见，点击可到达下层应用。再按 ${enterCombo}（开始标注）或 <kbd>Esc</kbd> 即回到绘制。`,
      'helpPage.tips.selectTitle': '选择与批量编辑',
      'helpPage.tips.selectBody':
        '按 <kbd>V</kbd> 进入选择。框选或点选（按住 <kbd>Shift</kbd> 追加）；再按 <kbd>V</kbd> 切换自由选择（套索，会记住上次选择）。双击 <kbd>V</kbd> 全选所有标注（再次双击取消全选），或按 <kbd>Ctrl</kbd>/<kbd>Command</kbd>+<kbd>A</kbd> 全选。拖动选中区域整组移动；方向键微移 1px（<kbd>Shift</kbd> 10px）；<kbd>Delete</kbd> / <kbd>Backspace</kbd> 删除；<kbd>Esc</kbd> 清空选中。',
      'helpPage.tips.dragTitle': '拖拽元素',
      'helpPage.tips.dragBody':
        '「常规」中可选：关闭、悬停拖动，或按住 Ctrl/Command 拖动。选中橡皮擦时不触发。批量移动请用选择工具（<kbd>V</kbd>）。',
      'helpPage.tips.textTitle': '编辑文字',
      'helpPage.tips.textBody': `双击文字可重新编辑；<kbd>T</kbd> 模式下双击空白处新建。确认用 ${confirmCombo}（macOS：${confirmComboMac}），或双击右键。`,
      'helpPage.tips.toolbarTitle': '工具栏',
      'helpPage.tips.toolbarBody':
        '按 Space 呼出浮动工具栏。面板内操作保持打开，画布操作后收起；可图钉固定。画笔 / 指针切换绘制与穿透。',
      'nav.capture': '截图与放大',
      'tool.pen': '画笔',
      'tool.highlighter': '荧光笔',
      'tool.arrow': '箭头',
      'tool.rect': '矩形',
      'tool.ellipse': '椭圆',
      'tool.laser': '激光笔',
      'tool.text': '文字',
      'tool.stamp': '序号',
      'color.red': '红色',
      'color.orange': '橙色',
      'color.yellow': '黄色',
      'color.green': '绿色',
      'color.blue': '蓝色',
      'hero.pill': '免费开源 · 约 1.5\u00a0MB · Windows 与 macOS',
      'hero.title':
        '在<span class="ink-circle">屏幕</span>上<span class="punct">，</span><span class="ink-hl">随手就画</span><span class="punct punct--end">。</span>',
      'hero.lead': '按下快捷键，在任何应用上标注、截图贴图、放大屏幕。',
      'hero.download': '免费下载',
      'hero.store': '微软商店',
      'hero.keys': `按 ${enterCombo} 开始标注（macOS 用 <kbd>⌘</kbd>）`,
      'hero.try': '试试看，直接在这页上画',
      'hero.toolbar.aria': '在本页试用标注工具',
      'hero.toolbar.undo': '撤销（Ctrl+Z）',
      'hero.toolbar.clear': '清空笔迹',
      'hero.stage.file': '第三季度复盘.pptx',
      'hero.stage.aria': '一页包含三个指标的幻灯片，转化率被红圈圈出并用箭头标注。',
      'hero.stage.title': '第三季度增长复盘',
      'hero.stage.sub': '7 月 – 9 月 · 产品组',
      'hero.stage.users': '总用户',
      'hero.stage.active': '日活跃',
      'hero.stage.conversion': '转化率',
      'hero.stage.note': '关键指标',
      'features.title': '不止是一支<span class="ink-under">画笔</span>',
      'features.lead': '标注、穿透、截图、贴图、放大、白板，一个快捷键全都叫得出来。',
      'annotate.title': '11 种标注工具',
      'annotate.body':
        '画笔、荧光笔、箭头、矩形、椭圆、直线、橡皮擦、激光笔、文字和序号，外加框选工具，可以整体移动或删除。每个工具都有单键快捷键，不用翻菜单。',
      'annotate.tabsAria': '预览工具效果',
      'annotate.demoAria': '一张注册漏斗图，上面画着所选工具的标注效果',
      'annotate.demo.title': '注册转化漏斗',
      'annotate.demo.sub': '近 30 天',
      'annotate.demo.visit': '访问',
      'annotate.demo.signup': '注册',
      'annotate.demo.verify': '验证',
      'annotate.demo.pay': '付费',
      'annotate.demo.textNote': '掉了 62%？',
      'capture.title': '截图与贴图',
      'capture.body':
        '冻结屏幕框选区域，一键复制，或贴在所有窗口最上层；剪贴板里的图片也能直接贴出来。写代码、填表、讲解时，参考资料一直在眼前。',
      'capture.tipZoom': '<b>滚轮</b> 以鼠标为中心缩放',
      'capture.tipOpacity': '<b><kbd>Ctrl</kbd> + 滚轮</b> 透明度 10–100%',
      'capture.tipLock': '<b><kbd>L</kbd></b> 锁定位置',
      'capture.tipClose': '<b><kbd>Esc</kbd> / 双击</b> 关闭',
      'capture.copy': '复制',
      'capture.pin': '贴图',
      'capture.cancel': '取消',
      'capture.pinAria': '一张贴在桌面上的图表截图。拖动可移动，滚轮缩放，Ctrl + 滚轮调整透明度。',
      'capture.opacity': '贴图透明度',
      'capture.hint': '拖动贴图，在上面滚动滚轮可缩放',
      'zoom.title': '屏幕放大，最高 8 倍',
      'zoom.body':
        '冻结屏幕并放大，用法类似 ZoomIt。移动鼠标平移，滚轮缩放，单击就能在放大的画面上标注。再小的字、再密的代码，观众也看得清。',
      'zoom.demoAria': '放大预览。按方向键上下调整放大倍数。',
      'zoom.in': '放大',
      'zoom.out': '缩小',
      'zoom.hint': '在代码上移动鼠标即可平移',
      'through.title': '穿透模式',
      'through.body': '标注留在屏幕上，鼠标和键盘交还给下面的应用。点链接、滚页面、选文字，画好的内容都不会丢。',
      'through.demo.line1': '发版检查清单',
      'through.demo.line2': '周五发布新版本',
      'through.demo.line3': '更新文档',
      'through.toggle': '穿透模式',
      'through.on': '开启：点击会传到下面的应用',
      'through.off': '关闭：点击继续在画布上画',
      'board.title': '白板模式',
      'board.body': '一键切到干净的白板或黑板画思路，讲完复制成图片，发到群里或贴进文档。',
      'board.toggle': '切换白板颜色',
      'stroke.title': '笔迹好看',
      'stroke.body': '实线、虚线、点线随时切换。画线时停顿半秒，歪扭的线会自动拉直；开启笔锋后，写得越快笔画越细。',
      'keys.title': '每个操作都有快捷键',
      'keys.eyebrow': '快捷键速查',
      'keys.draw': '开始标注',
      'keys.through': '穿透模式',
      'keys.shot': '截图',
      'keys.pin': '贴剪贴板图片',
      'keys.zoom': '屏幕放大',
      'keys.toolbar': '工具栏',
      'keys.more': '查看全部快捷键 →',
      'scenes.title': '需要讲清楚的时候，都用得上',
      'scenes.lead': '同样几组快捷键，讲课、演示、开会、录教程都够用。',
      'scenes.teach.tab': '讲课',
      'scenes.teach.title': '课件上圈重点，白板上推公式',
      'scenes.teach.body': '在课件上圈出重点句子，按 <kbd>W</kbd> 切到白板推导公式，讲完把白板复制下来发给学生。',
      'scenes.demo.tab': '产品演示',
      'scenes.demo.title': '先指给大家看，再接着点',
      'scenes.demo.body': '画个箭头指向马上要点的按钮，打开穿透模式继续操作产品，箭头一直留在原处。',
      'scenes.meet.tab': '线上会议',
      'scenes.meet.title': '指清楚位置，不留一屏涂鸦',
      'scenes.meet.body': '共享屏幕时用激光笔指示位置，痕迹会自己消失。把正在讨论的部分截下来，贴在会议窗口旁边。',
      'scenes.record.tab': '录屏教程',
      'scenes.record.title': '放大细节，标好步骤，遮住隐私',
      'scenes.record.body': '放大看清小小的设置项，用序号标出每一步，按 <kbd>F</kbd> 画实心矩形，盖住密钥或邮箱地址。',
      'scenes.record.fill': '填充',
      'values.freeTitle': '免费开源',
      'values.lightTitle': '轻到感觉不到',
      'values.localFigure': '本地',
      'values.localTitle': '不要账号，不传云端',
      'values.platformTitle': 'Windows 与 macOS',
      'download.title': '下载 MarkerOn',
      'download.lead': '升级会保留你的快捷键、颜色、线宽和工具栏位置。',
      'download.recommended': '推荐',
      'download.githubTitle': 'GitHub Releases',
      'download.githubDesc': 'Windows 安装包、Windows 绿色版 zip，以及 Apple 芯片和 Intel 的 macOS 安装包。',
      'download.githubCta': '下载最新版',
      'download.storeTitle': '微软商店',
      'download.storeDesc': '在 Windows 上安装，通过商店自动更新。',
      'download.storeCta': '前往商店 →',
      'download.portableTitle': 'Windows 绿色版',
      'download.portableDesc': '解压即用，配置就存在程序目录里。',
      'download.portableCta': '下载 zip →',
      'download.copy': '复制',
      'download.copied': '已复制',
      'download.copySelect': '请按 Ctrl+C',
      'download.note': '官方下载渠道只有 GitHub Releases 和微软商店，第三方镜像可能版本过旧或被改包。',
      'faq.title': '常见问题',
      'faq.lead':
        '没找到答案？看看<a href="help.html">帮助页</a>，或在 GitHub <a href="https://github.com/ifer47/markeron/issues">提交 Issue</a>。',
      'faq.q1': 'MarkerOn 适合做什么？',
      'faq.a1': '讲课、演示、开会和录屏时在屏幕上实时标注。可以在任意应用上画，也能截图、贴图或放大正在讲的内容。',
      'faq.q2': '穿透模式怎么用？',
      'faq.a2': `按 ${clickThroughCombo}，或在标注时按 <kbd>X</kbd>。标注保持可见，点击、滚动和输入都会传给下面的应用。再按一次回到绘制。`,
      'faq.q3': '截图和贴图怎么用？',
      'faq.a3': `${screenshotCombo} 冻结屏幕，拖动框选区域后可以复制或贴图。${pinCombo} 把剪贴板里的图片贴出来。在贴图上滚动滚轮缩放，<kbd>Ctrl</kbd>+滚轮调透明度，<kbd>L</kbd> 锁定位置，<kbd>Esc</kbd> 或双击关闭。`,
      'faq.q4': '屏幕放大怎么用？',
      'faq.a4': `${zoomCombo} 冻结并放大屏幕，最高 8 倍。移动鼠标平移，滚轮缩放。单击后可以在放大的画面上标注；按 <kbd>Esc</kbd> 回到平移，再按一次 <kbd>Esc</kbd> 退出放大，之前的标注原样保留。`,
      'faq.q5': 'macOS 上快捷键是什么？',
      'faq.a5':
        '本页写 <kbd>Ctrl</kbd> 的地方换成 <kbd>⌘</kbd>，<kbd>Alt</kbd> 换成 <kbd>⌥</kbd>。所有快捷键都可以在设置里修改。',
      'faq.q6': '需要账号或联网吗？',
      'faq.a6': '不需要。无需注册，没有遥测，笔迹和截图都不会离开你的电脑。',
      'footer.license': '<a href="https://github.com/ifer47/markeron" translate="no">MarkerOn</a> 基于 MIT 协议开源。',
      'footer.sponsor': '赞助开发',
      'footer.feedback': '反馈与 Issue',
      'footer.tagline': '适用于 Windows 和 macOS 的轻量屏幕标注工具，免费开源。',
      'footer.product': '产品',
      'footer.resources': '资源',
      'footer.community': '社区',
      'footer.releases': '更新日志',
      'footer.video': '视频教程',
      'scenes.listAria': '使用场景',
      'values.aria': '为什么选择 MarkerOn',
      'footer.current': '返回新版网站',
      'footer.classic': '经典版网站',
    },
  }

  function normalizeLocale(locale) {
    if (!locale) return 'en'
    if (locale === 'zh' || locale.startsWith('zh-')) return 'zh-CN'
    return SUPPORTED.includes(locale) ? locale : 'en'
  }

  function detectLocale() {
    const params = new URLSearchParams(window.location.search)
    const fromQuery = params.get('lang')
    if (fromQuery) return normalizeLocale(fromQuery)

    const stored = localStorage.getItem(STORAGE_KEY)
    if (stored) return normalizeLocale(stored)

    return normalizeLocale(navigator.language || 'en')
  }

  function t(locale, key) {
    return messages[locale]?.[key] ?? messages.en[key] ?? ''
  }

  function setMeta(name, content, attr) {
    const selector = attr === 'property' ? `meta[property="${name}"]` : `meta[name="${name}"]`
    const node = document.querySelector(selector)
    if (node) node.setAttribute('content', content)
  }

  function applyTextNodes(locale) {
    document.querySelectorAll('[data-i18n]').forEach((node) => {
      const key = node.getAttribute('data-i18n')
      node.textContent = t(locale, key)
    })
  }

  function applyHtmlNodes(locale) {
    document.querySelectorAll('[data-i18n-html]').forEach((node) => {
      const key = node.getAttribute('data-i18n-html')
      node.innerHTML = t(locale, key)
    })
  }

  function applyAriaNodes(locale) {
    document.querySelectorAll('[data-i18n-aria]').forEach((node) => {
      const key = node.getAttribute('data-i18n-aria')
      node.setAttribute('aria-label', t(locale, key))
    })
  }

  function applyAltNodes(locale) {
    document.querySelectorAll('[data-i18n-alt]').forEach((node) => {
      const key = node.getAttribute('data-i18n-alt')
      node.setAttribute('alt', t(locale, key))
    })
  }

  function updateLangSwitcher(locale) {
    document.querySelectorAll('[data-lang]').forEach((button) => {
      const active = button.getAttribute('data-lang') === locale
      button.setAttribute('aria-pressed', active ? 'true' : 'false')
    })
  }

  function applyLocale(locale) {
    const normalized = normalizeLocale(locale)
    document.documentElement.lang = normalized === 'zh-CN' ? 'zh-CN' : 'en'
    document.documentElement.dataset.locale = normalized

    const metaPrefix = document.body?.dataset?.page === 'help' ? 'helpPage.meta' : 'meta'
    document.title = t(normalized, `${metaPrefix}.title`)
    setMeta('description', t(normalized, `${metaPrefix}.description`))
    setMeta('keywords', t(normalized, `${metaPrefix}.keywords`))
    setMeta('og:title', t(normalized, `${metaPrefix}.ogTitle`), 'property')
    setMeta('og:description', t(normalized, `${metaPrefix}.ogDescription`), 'property')

    applyTextNodes(normalized)
    applyHtmlNodes(normalized)
    applyAriaNodes(normalized)
    applyAltNodes(normalized)
    updateLangSwitcher(normalized)

    try {
      localStorage.setItem(STORAGE_KEY, normalized)
    } catch {
      // Storage can be blocked (private mode); the page still switches language.
    }
    currentLocale = normalized
    document.dispatchEvent(new CustomEvent('markeron:locale', { detail: { locale: normalized } }))
  }

  let currentLocale = 'en'

  // Read-only bridge for scripts that render text at runtime (landing.js).
  window.MarkerOnI18n = {
    t: (key) => t(currentLocale, key),
    locale: () => currentLocale,
  }

  function init() {
    const locale = detectLocale()
    applyLocale(locale)

    document.querySelectorAll('[data-lang]').forEach((button) => {
      button.addEventListener('click', () => {
        applyLocale(button.getAttribute('data-lang'))
      })
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
