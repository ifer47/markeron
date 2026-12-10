;(function () {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)')

  function t(key, fallback) {
    const value = window.MarkerOnI18n?.t(key)
    return value || fallback || ''
  }

  function isTypingTarget(node) {
    return Boolean(node?.closest?.('input, textarea, select, [contenteditable="true"]'))
  }

  // —— Hand-drawn marks on headings ——
  // i18n replaces the heading HTML on every locale change, so the SVGs are re-attached afterwards.
  const CIRCLE_PATH = 'M114 7 C62 2 9 13 6 39 C3 65 58 77 108 76 C160 75 196 61 194 37 C192 15 150 3 92 9'
  const UNDER_PATH = 'M3 9 C52 4 124 2 197 7'

  function attachInk(selector, className, viewBox, d) {
    document.querySelectorAll(selector).forEach((node) => {
      if (node.querySelector(`.${className}`)) return
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('class', className)
      svg.setAttribute('viewBox', viewBox)
      svg.setAttribute('preserveAspectRatio', 'none')
      svg.setAttribute('aria-hidden', 'true')
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
      path.setAttribute('d', d)
      path.setAttribute('pathLength', '1')
      svg.appendChild(path)
      node.appendChild(svg)
    })
  }

  function decorateInk() {
    attachInk('.ink-circle', 'ink-circle__svg', '0 0 200 80', CIRCLE_PATH)
    attachInk('.ink-under', 'ink-under__svg', '0 0 200 12', UNDER_PATH)
  }

  // —— Header shadow once the page scrolls ——
  function initHeader() {
    const header = document.querySelector('.site-header')
    if (!header) return
    const update = () => header.classList.toggle('is-scrolled', window.scrollY > 8)
    update()
    window.addEventListener('scroll', update, { passive: true })
  }

  // —— Hero: a real drawing surface with a subset of MarkerOn's tools ——
  const HERO_TOOL_KEYS = { 1: 'pen', 2: 'highlighter', 3: 'arrow', 4: 'rect', 5: 'ellipse', 8: 'laser' }
  const LASER_LIFE_MS = 1000

  function initHeroCanvas() {
    const hero = document.querySelector('[data-hero]')
    const canvas = document.querySelector('[data-hero-canvas]')
    const toolbar = document.querySelector('[data-hero-toolbar]')
    if (!hero || !canvas || !toolbar || !canvas.getContext) return

    const ctx = canvas.getContext('2d')
    const swatches = Array.from(toolbar.querySelectorAll('[data-color]'))
    const strokes = []
    let lasers = []
    let current = null
    let tool = 'pen'
    let color = swatches[0]?.dataset.color || '#FF3B30'
    let dpr = 1
    let width = 0
    let height = 0
    let heroVisible = true
    let laserFrame = 0

    function setDrawable() {
      hero.classList.toggle('is-drawable', finePointer.matches)
    }
    setDrawable()
    finePointer.addEventListener?.('change', setDrawable)

    function resize() {
      const rect = hero.getBoundingClientRect()
      dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = rect.width
      height = rect.height
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      render()
    }

    function localPoint(event) {
      const rect = hero.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top, t: performance.now() }
    }

    function smoothPath(points) {
      ctx.beginPath()
      ctx.moveTo(points[0].x, points[0].y)
      if (points.length < 3) {
        const last = points[points.length - 1]
        ctx.lineTo(last.x + 0.01, last.y + 0.01)
        return
      }
      for (let i = 1; i < points.length - 1; i += 1) {
        const midX = (points[i].x + points[i + 1].x) / 2
        const midY = (points[i].y + points[i + 1].y) / 2
        ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY)
      }
      const last = points[points.length - 1]
      ctx.lineTo(last.x, last.y)
    }

    function drawShape(stroke) {
      const { a, b } = stroke
      ctx.lineWidth = 3.5
      ctx.strokeStyle = stroke.color
      ctx.beginPath()
      if (stroke.tool === 'rect') {
        ctx.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y))
      } else if (stroke.tool === 'ellipse') {
        const rx = Math.abs(b.x - a.x) / 2
        const ry = Math.abs(b.y - a.y) / 2
        ctx.ellipse((a.x + b.x) / 2, (a.y + b.y) / 2, Math.max(rx, 0.5), Math.max(ry, 0.5), 0, 0, Math.PI * 2)
      } else if (stroke.tool === 'arrow') {
        const angle = Math.atan2(b.y - a.y, b.x - a.x)
        const head = Math.min(18, Math.hypot(b.x - a.x, b.y - a.y) * 0.45)
        ctx.moveTo(a.x, a.y)
        ctx.lineTo(b.x, b.y)
        ctx.moveTo(b.x - head * Math.cos(angle - 0.5), b.y - head * Math.sin(angle - 0.5))
        ctx.lineTo(b.x, b.y)
        ctx.lineTo(b.x - head * Math.cos(angle + 0.5), b.y - head * Math.sin(angle + 0.5))
      }
      ctx.stroke()
    }

    function drawStroke(stroke) {
      ctx.save()
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      if (stroke.tool === 'pen') {
        ctx.lineWidth = 4
        ctx.strokeStyle = stroke.color
        smoothPath(stroke.points)
        ctx.stroke()
      } else if (stroke.tool === 'highlighter') {
        ctx.globalAlpha = 0.36
        ctx.lineWidth = 22
        ctx.lineCap = 'butt'
        ctx.strokeStyle = stroke.color
        smoothPath(stroke.points)
        ctx.stroke()
      } else {
        drawShape(stroke)
      }
      ctx.restore()
    }

    function drawLasers(now) {
      for (const laser of lasers) {
        laser.points = laser.points.filter((p) => now - p.t < LASER_LIFE_MS)
      }
      lasers = lasers.filter((laser) => laser.points.length > 0 || laser === current)
      ctx.save()
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      for (const laser of lasers) {
        const pts = laser.points
        for (let i = 1; i < pts.length; i += 1) {
          const life = 1 - (now - pts[i].t) / LASER_LIFE_MS
          ctx.globalAlpha = Math.max(0, life)
          ctx.strokeStyle = laser.color
          ctx.shadowColor = laser.color
          ctx.shadowBlur = 12
          ctx.lineWidth = 5
          ctx.beginPath()
          ctx.moveTo(pts[i - 1].x, pts[i - 1].y)
          ctx.lineTo(pts[i].x, pts[i].y)
          ctx.stroke()
        }
      }
      ctx.restore()
    }

    function render() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      for (const stroke of strokes) drawStroke(stroke)
      if (current && current.tool !== 'laser') drawStroke(current)
      if (lasers.length) drawLasers(performance.now())
    }

    function tickLasers() {
      render()
      laserFrame = lasers.length ? requestAnimationFrame(tickLasers) : 0
    }

    function startLaserLoop() {
      if (!laserFrame) laserFrame = requestAnimationFrame(tickLasers)
    }

    function markUsed() {
      hero.classList.add('has-drawn')
    }

    hero.addEventListener('pointerdown', (event) => {
      if (!finePointer.matches || event.pointerType === 'touch' || event.button !== 0) return
      if (event.target.closest('a, button, input, label, summary, [data-hero-toolbar]')) return
      event.preventDefault()
      hero.setPointerCapture(event.pointerId)
      const point = localPoint(event)
      if (tool === 'pen' || tool === 'highlighter') {
        current = { tool, color, points: [point] }
      } else if (tool === 'laser') {
        current = { tool, color, points: [point] }
        lasers.push(current)
        startLaserLoop()
      } else {
        current = { tool, color, a: point, b: point }
      }
      markUsed()
      render()
    })

    hero.addEventListener('pointermove', (event) => {
      if (!current) return
      const point = localPoint(event)
      if (current.points) current.points.push(point)
      else current.b = point
      if (current.tool === 'laser') startLaserLoop()
      else render()
    })

    function finish() {
      if (!current) return
      if (current.tool !== 'laser') {
        const tiny = current.a && Math.hypot(current.b.x - current.a.x, current.b.y - current.a.y) < 3
        if (!tiny) strokes.push(current)
      }
      current = null
      render()
    }
    hero.addEventListener('pointerup', finish)
    hero.addEventListener('pointercancel', finish)

    function setTool(next) {
      tool = next
      toolbar.querySelectorAll('[data-tool]').forEach((btn) => {
        btn.setAttribute('aria-pressed', btn.dataset.tool === next ? 'true' : 'false')
      })
      hero.dataset.tool = next
    }

    function setColor(next) {
      color = next
      swatches.forEach((btn) => btn.setAttribute('aria-pressed', btn.dataset.color === next ? 'true' : 'false'))
    }

    function cycleColor(step) {
      const index = swatches.findIndex((btn) => btn.dataset.color === color)
      const next = swatches[(index + step + swatches.length) % swatches.length]
      if (next) setColor(next.dataset.color)
    }

    function undo() {
      strokes.pop()
      render()
    }

    function clear() {
      strokes.length = 0
      lasers = []
      render()
    }

    toolbar.addEventListener('click', (event) => {
      const btn = event.target.closest('button')
      if (!btn) return
      if (btn.dataset.tool) setTool(btn.dataset.tool)
      else if (btn.dataset.color) setColor(btn.dataset.color)
      else if (btn.dataset.action === 'undo') undo()
      else if (btn.dataset.action === 'clear') clear()
    })

    // Same keys as the app, only while the hero is on screen so the rest of the page is unaffected.
    document.addEventListener('keydown', (event) => {
      if (!heroVisible || !finePointer.matches || isTypingTarget(event.target)) return
      const mod = event.ctrlKey || event.metaKey
      if (mod && !event.shiftKey && event.key.toLowerCase() === 'z') {
        if (!strokes.length) return
        event.preventDefault()
        undo()
        return
      }
      if (mod || event.altKey) return
      const key = event.key.toLowerCase()
      if (HERO_TOOL_KEYS[key]) setTool(HERO_TOOL_KEYS[key])
      else if (key === 'q') cycleColor(-1)
      else if (key === 'e') cycleColor(1)
    })

    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        heroVisible = entries[0]?.isIntersecting ?? true
      }).observe(hero)
    }

    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(hero)
    else window.addEventListener('resize', resize)
    setTool('pen')
    resize()
  }

  // —— Annotate card: one mark per tool, cycling until the visitor picks one ——
  function initToolDemo() {
    const tabs = document.querySelector('[data-tool-tabs]')
    const demo = document.querySelector('[data-tool-demo]')
    if (!tabs || !demo) return
    const buttons = Array.from(tabs.querySelectorAll('[data-demo-tool]'))
    const order = buttons.map((btn) => btn.dataset.demoTool)
    let index = 0
    let timer = 0
    let interacted = false

    function show(name) {
      index = Math.max(0, order.indexOf(name))
      buttons.forEach((btn) => btn.setAttribute('aria-pressed', btn.dataset.demoTool === name ? 'true' : 'false'))
      demo.querySelectorAll('[data-ink]').forEach((group) => {
        const active = group.dataset.ink === name
        group.classList.remove('is-active')
        if (active) {
          void group.getBoundingClientRect()
          group.classList.add('is-active')
        }
      })
    }

    function stop() {
      window.clearInterval(timer)
      timer = 0
    }

    function start() {
      if (interacted || reduceMotion.matches || timer) return
      timer = window.setInterval(() => show(order[(index + 1) % order.length]), 2600)
    }

    tabs.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-demo-tool]')
      if (!btn) return
      interacted = true
      stop()
      show(btn.dataset.demoTool)
    })

    show(order[0])
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting) start()
          else stop()
        },
        { threshold: 0.35 },
      ).observe(demo)
    }
  }

  // —— Screenshot card: the pin can be dragged, zoomed with the wheel, and faded ——
  function initPinDemo() {
    const root = document.querySelector('[data-pin-demo]')
    const pin = root?.querySelector('[data-pin]')
    const range = root?.querySelector('[data-pin-opacity]')
    const badge = root?.querySelector('[data-pin-badge]')
    if (!root || !pin || !range || !badge) return

    let x = 0
    let y = 0
    let scale = 1
    let drag = null
    let badgeTimer = 0

    function apply() {
      pin.style.setProperty('--pin-x', `${x}px`)
      pin.style.setProperty('--pin-y', `${y}px`)
      pin.style.setProperty('--pin-scale', String(scale))
      pin.style.opacity = String(Number(range.value) / 100)
    }

    function flash(text) {
      badge.textContent = text
      pin.classList.add('show-badge')
      window.clearTimeout(badgeTimer)
      badgeTimer = window.setTimeout(() => pin.classList.remove('show-badge'), 900)
    }

    function clampToRoot() {
      const bounds = root.getBoundingClientRect()
      const box = pin.getBoundingClientRect()
      const baseLeft = box.left - x
      const baseTop = box.top - y
      x = Math.min(Math.max(x, bounds.left - baseLeft), bounds.right - baseLeft - box.width)
      y = Math.min(Math.max(y, bounds.top - baseTop), bounds.bottom - baseTop - box.height)
    }

    pin.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return
      pin.setPointerCapture(event.pointerId)
      drag = { sx: event.clientX, sy: event.clientY, ox: x, oy: y }
      pin.classList.add('is-dragging')
    })
    pin.addEventListener('pointermove', (event) => {
      if (!drag) return
      x = drag.ox + event.clientX - drag.sx
      y = drag.oy + event.clientY - drag.sy
      apply()
      clampToRoot()
      apply()
    })
    const endDrag = () => {
      drag = null
      pin.classList.remove('is-dragging')
    }
    pin.addEventListener('pointerup', endDrag)
    pin.addEventListener('pointercancel', endDrag)

    // Mirrors the pin window: wheel zooms, Ctrl/⌘ + wheel changes opacity.
    pin.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault()
        const dir = event.deltaY < 0 ? 1 : -1
        if (event.ctrlKey || event.metaKey) {
          range.value = String(Math.min(100, Math.max(10, Number(range.value) + dir * 10)))
          apply()
          flash(`${range.value}%`)
        } else {
          scale = Math.min(2, Math.max(0.6, +(scale + dir * 0.1).toFixed(2)))
          apply()
          flash(`${Math.round(scale * 100)}%`)
        }
      },
      { passive: false },
    )

    pin.addEventListener('dblclick', () => {
      x = 0
      y = 0
      scale = 1
      range.value = '100'
      apply()
      flash('100%')
    })

    pin.addEventListener('keydown', (event) => {
      const moves = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }
      const move = moves[event.key]
      if (!move) return
      event.preventDefault()
      x += move[0]
      y += move[1]
      apply()
      clampToRoot()
      apply()
    })

    range.addEventListener('input', () => {
      apply()
      flash(`${range.value}%`)
    })
    apply()
  }

  // —— Zoom card: magnify around the pointer, 1×–8× ——
  function initZoomDemo() {
    const root = document.querySelector('[data-zoom-demo]')
    const content = root?.querySelector('[data-zoom-content]')
    const output = root?.querySelector('[data-zoom-level]')
    if (!root || !content || !output) return
    let level = 2
    let originX = 0
    let originY = 0

    function apply() {
      content.style.transformOrigin = `${originX}% ${originY}%`
      content.style.transform = `scale(${level})`
      output.textContent = `${level}×`
      root.querySelectorAll('[data-zoom-step]').forEach((btn) => {
        const step = Number(btn.dataset.zoomStep)
        btn.disabled = (step < 0 && level <= 1) || (step > 0 && level >= 8)
      })
    }

    function setLevel(next) {
      level = Math.min(8, Math.max(1, next))
      apply()
    }

    const viewport = root.querySelector('.zoom-viewport')
    viewport?.addEventListener('pointermove', (event) => {
      const rect = viewport.getBoundingClientRect()
      originX = Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100))
      originY = Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100))
      apply()
    })

    root.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-zoom-step]')
      if (btn) setLevel(level + Number(btn.dataset.zoomStep))
    })

    root.addEventListener('keydown', (event) => {
      if (event.target !== root) return
      if (event.key === 'ArrowUp' || event.key === '+' || event.key === '=') {
        event.preventDefault()
        setLevel(level + 1)
      } else if (event.key === 'ArrowDown' || event.key === '-') {
        event.preventDefault()
        setLevel(level - 1)
      }
    })
    apply()
  }

  // —— Click-through card ——
  function initThroughDemo() {
    const root = document.querySelector('[data-through-demo]')
    const toggle = root?.querySelector('[data-through-toggle]')
    if (!root || !toggle) return
    toggle.addEventListener('click', () => {
      const on = toggle.getAttribute('aria-checked') !== 'true'
      toggle.setAttribute('aria-checked', on ? 'true' : 'false')
      root.classList.toggle('is-through', on)
    })
  }

  // —— Whiteboard card ——
  function initBoardDemo() {
    const root = document.querySelector('[data-board-demo]')
    const toggle = root?.querySelector('[data-board-toggle]')
    if (!root || !toggle) return
    toggle.addEventListener('click', () => {
      root.dataset.board = root.dataset.board === 'white' ? 'black' : 'white'
    })
  }

  // —— Scenario tabs (WAI-ARIA tabs pattern) ——
  function initScenes() {
    const root = document.querySelector('[data-scenes]')
    if (!root) return
    const tabs = Array.from(root.querySelectorAll('[role="tab"]'))

    function select(tab, focus) {
      tabs.forEach((item) => {
        const active = item === tab
        item.setAttribute('aria-selected', active ? 'true' : 'false')
        item.tabIndex = active ? 0 : -1
        const panel = document.getElementById(item.getAttribute('aria-controls'))
        if (panel) panel.hidden = !active
      })
      if (focus) tab.focus()
    }

    root.addEventListener('click', (event) => {
      const tab = event.target.closest('[role="tab"]')
      if (tab) select(tab, false)
    })
    root.addEventListener('keydown', (event) => {
      const index = tabs.indexOf(document.activeElement)
      if (index < 0) return
      let next = -1
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length
      else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length
      else if (event.key === 'Home') next = 0
      else if (event.key === 'End') next = tabs.length - 1
      if (next < 0) return
      event.preventDefault()
      select(tabs[next], true)
    })
  }

  // —— Copy the WinGet command ——
  function initCopy() {
    document.querySelectorAll('[data-copy-button]').forEach((button) => {
      const source = button.parentElement?.querySelector('[data-copy-source]')
      const label = button.querySelector('[data-copy-label]')
      if (!source || !label) return
      let timer = 0
      button.addEventListener('click', async () => {
        const text = source.textContent.trim()
        let ok = false
        try {
          await navigator.clipboard.writeText(text)
          ok = true
        } catch {
          const range = document.createRange()
          range.selectNodeContents(source)
          const selection = window.getSelection()
          selection?.removeAllRanges()
          selection?.addRange(range)
        }
        label.textContent = ok ? t('download.copied', 'Copied') : t('download.copySelect', 'Press Ctrl+C')
        button.classList.toggle('is-done', ok)
        window.clearTimeout(timer)
        timer = window.setTimeout(() => {
          label.textContent = t('download.copy', 'Copy')
          button.classList.remove('is-done')
        }, 1800)
      })
    })
  }

  function init() {
    decorateInk()
    document.addEventListener('markeron:locale', decorateInk)
    initHeader()
    initHeroCanvas()
    initToolDemo()
    initPinDemo()
    initZoomDemo()
    initThroughDemo()
    initBoardDemo()
    initScenes()
    initCopy()
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
