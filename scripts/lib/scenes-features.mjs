/**
 * Feature & Showcase scenes (6–10) + Square & Vertical Brand Covers.
 */
import { brandSvg, wrapScene } from './scenes-shared.mjs'

/* -------------------------------------------------------------------------- */
/* Scene 6: Stroke Styles, Shape Fill & Mosaic, Width Ladder, Stamps & Laser  */
/* -------------------------------------------------------------------------- */
export function buildScene6(locale) {
  const zh = locale === 'zh-CN'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 线型、填充与马赛克',
        eyebrow: 'STROKES, FILLS & MASKS',
        title: '线型、填充与笔锋，一应俱全',
        subtitle: '按 D 切线型 · 按 F 切 5 档填充 · 按 M 切马赛克打码 · 按 B 切换填充边框',
        c1Title: '三种线型 + 毛笔笔锋',
        c1Desc: '实线、虚线与点线一键循环；画笔支持随书写速度变化的毛笔笔锋',
        c1Solid: '实线',
        c1Dash: '虚线',
        c1Dot: '点线',
        c1Brush: '毛笔笔锋',
        c1Foot: '虚线 13/9.75px · 点线 0.1/7px · 随线宽等比缩放',
        c2Title: '图形填充与马赛克',
        c2Desc: '矩形 / 椭圆支持 5 档透明填充、独立边框与填充色，以及桌面马赛克遮挡',
        c2Outline: '仅边框',
        c2Mosaic: '马赛克 M',
        c2Foot: '填充默认无边框，按 B 显示/隐藏边框；按 F 从马赛克切回颜色填充',
        c3Title: '九档几何线宽',
        c3Desc: '1.15px → 9.2px 均匀等比步进，画笔 / 荧光笔 / 橡皮擦 / 文字独立记忆',
        c3Labels: ['极细', '很细', '细', '较细', '中', '较粗', '粗', '很粗', '极粗'],
        c3Foot: 'Ctrl + 滚轮随时调节，步进感知均匀一致',
        c4Title: '序号图章与激光笔',
        c4Desc: '序号支持数字 / 字母自动递增；激光笔支持拖尾与书写停笔淡出',
        c4Foot: '白边高对比图章，深浅背景均清晰可读',
      }
    : {
        docTitle: 'MarkerOn — Stroke Styles, Fills & Mosaic',
        eyebrow: 'STROKES, FILLS & MASKS',
        title: 'Strokes, fills, mosaic, and brush taper',
        subtitle: 'Press D for dash style · F for 5-step fill · M for mosaic mask · B to toggle fill border',
        c1Title: '3 Stroke Styles & Brush',
        c1Desc: 'Cycle solid, dashed, and dotted strokes; velocity-sensitive calligraphy pen taper',
        c1Solid: 'Solid',
        c1Dash: 'Dashed',
        c1Dot: 'Dotted',
        c1Brush: 'Brush taper',
        c1Foot: 'Dash 13/9.75px · Dot 0.1/7px · scales with width',
        c2Title: 'Shape Fill & Mosaic',
        c2Desc: '5 opacity steps, independent stroke/fill color, and one-key desktop mosaic mask',
        c2Outline: 'Outline',
        c2Mosaic: 'Mosaic M',
        c2Foot: 'Filled shapes start borderless (B toggles border); F returns from mosaic',
        c3Title: '9-Step Width Ladder',
        c3Desc: '1.15px → 9.2px geometric steps, remembered separately per tool group',
        c3Labels: ['XXS', 'XS', 'S', 'SM', 'M', 'ML', 'L', 'XL', 'XXL'],
        c3Foot: 'Adjust anytime with Ctrl + Scroll (⌘ + Scroll on macOS)',
        c4Title: 'Stamps & Laser Pointer',
        c4Desc: 'Auto-incrementing number/letter badges and glowing trail or writing laser',
        c4Foot: 'Crisp white outline keeps stamps legible on any background',
      }

  const widths = [2, 3.1, 4.2, 5.3, 6.4, 7.5, 8.6, 9.7, 10.8]
  const extraCss = `
    .s6-stage { padding: 42px 76px 72px; }
    .four-grid {
      flex: 1; display: grid; grid-template-columns: repeat(4, 1fr); gap: 20px;
      width: 100%; max-width: 1768px; margin: 0 auto;
    }
    .f-card { padding: 26px 24px 22px; display: flex; flex-direction: column; justify-content: space-between; }
    .viz-box { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 18px; padding: 14px 0; }
    .ladder { width: 100%; display: flex; flex-direction: column; gap: 13px; padding: 0 6px; }
    .ladder-row { display: flex; align-items: center; gap: 14px; }
    .ladder-bar { flex: 1; border-radius: 999px; background: rgba(203, 213, 225, 0.72); }
    .ladder-bar.active { background: #ffffff; box-shadow: 0 0 18px rgba(59, 100, 252, 0.85), 0 0 0 2px rgba(59, 100, 252, 0.55); }
    .ladder-lbl { width: 38px; text-align: right; font-size: 12px; color: var(--faint); font-family: var(--font-mono); }
    .ladder-lbl.active { color: #93b0ff; font-weight: 700; }
    .fill-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; width: 100%; padding: 0 6px; }
    .fill-cell { display: flex; flex-direction: column; align-items: center; gap: 8px; }
    .fill-cell span { font-size: 12px; color: var(--muted); }
    .fill-box { width: 92px; height: 64px; border-radius: 10px; }
  `

  const body = `
  <div class="stage s6-stage">
    <div class="header" style="margin-bottom:38px;gap:22px">
      <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
      <h1 class="title" style="font-size:48px">${t.title}</h1>
      <p class="subtitle">${t.subtitle}</p>
    </div>

    <div class="four-grid">
      <div class="card f-card">
        <div class="card-head">
          <div><div class="card-title">${t.c1Title}</div><div class="card-desc">${t.c1Desc}</div></div>
          <kbd>D</kbd>
        </div>
        <div class="viz-box">
          <svg viewBox="0 0 340 270" width="100%" height="270">
            <rect x="18" y="18" width="210" height="40" rx="8" fill="none" stroke="#FF3B30" stroke-width="4"/>
            <text x="248" y="44" fill="#94a3b8" font-size="14">${t.c1Solid}</text>
            <ellipse cx="123" cy="108" rx="105" ry="24" fill="none" stroke="#34C759" stroke-width="4" stroke-dasharray="13 9.75" stroke-linecap="round"/>
            <text x="248" y="114" fill="#94a3b8" font-size="14">${t.c1Dash}</text>
            <line x1="22" y1="176" x2="212" y2="160" stroke="#007AFF" stroke-width="4.5" stroke-dasharray="0.1 10" stroke-linecap="round"/>
            <polygon points="228,158 210,151 212,168" fill="#007AFF"/>
            <text x="248" y="174" fill="#94a3b8" font-size="14">${t.c1Dot}</text>
            <!-- Velocity-sensitive calligraphy brush taper -->
            <path d="M 22 238 C 68 214, 108 212, 148 232 C 178 246, 206 236, 228 218 C 204 246, 174 258, 140 242 C 106 226, 68 226, 22 238 Z" fill="#FFCC02"/>
            <text x="248" y="238" fill="#94a3b8" font-size="14">${t.c1Brush}</text>
          </svg>
        </div>
        <div class="card-foot">${t.c1Foot}</div>
      </div>

      <div class="card f-card">
        <div class="card-head">
          <div><div class="card-title">${t.c2Title}</div><div class="card-desc">${t.c2Desc}</div></div>
          <div style="display:flex;gap:5px"><kbd>F</kbd><kbd>M</kbd></div>
        </div>
        <div class="viz-box">
          <div class="fill-grid">
            <div class="fill-cell"><div class="fill-box" style="border:3px solid #FF3B30"></div><span>${t.c2Outline}</span></div>
            <div class="fill-cell"><div class="fill-box" style="background:rgba(255,204,2,0.25)"></div><span>25%</span></div>
            <div class="fill-cell"><div class="fill-box" style="background:rgba(0,122,255,0.5)"></div><span>50%</span></div>
            <div class="fill-cell"><div class="fill-box" style="background:rgba(52,199,89,0.75);border:2.5px solid #FFCC02"></div><span>75% + B</span></div>
            <div class="fill-cell"><div class="fill-box" style="background:#5856D6"></div><span>100%</span></div>
            <div class="fill-cell">
              <div class="fill-box" style="overflow:hidden;border:1.5px solid rgba(255,255,255,0.2)">
                <svg viewBox="0 0 92 64" width="92" height="64">
                  <rect x="0" y="0" width="19" height="16" fill="#64748b"/><rect x="19" y="0" width="18" height="16" fill="#94a3b8"/><rect x="37" y="0" width="18" height="16" fill="#475569"/><rect x="55" y="0" width="19" height="16" fill="#cbd5e1"/><rect x="74" y="0" width="18" height="16" fill="#64748b"/>
                  <rect x="0" y="16" width="19" height="16" fill="#94a3b8"/><rect x="19" y="16" width="18" height="16" fill="#334155"/><rect x="37" y="16" width="18" height="16" fill="#cbd5e1"/><rect x="55" y="16" width="19" height="16" fill="#64748b"/><rect x="74" y="16" width="18" height="16" fill="#94a3b8"/>
                  <rect x="0" y="32" width="19" height="16" fill="#475569"/><rect x="19" y="32" width="18" height="16" fill="#cbd5e1"/><rect x="37" y="32" width="18" height="16" fill="#64748b"/><rect x="55" y="32" width="19" height="16" fill="#94a3b8"/><rect x="74" y="32" width="18" height="16" fill="#334155"/>
                  <rect x="0" y="48" width="19" height="16" fill="#cbd5e1"/><rect x="19" y="48" width="18" height="16" fill="#64748b"/><rect x="37" y="48" width="18" height="16" fill="#94a3b8"/><rect x="55" y="48" width="19" height="16" fill="#475569"/><rect x="74" y="48" width="18" height="16" fill="#cbd5e1"/>
                </svg>
              </div>
              <span>${t.c2Mosaic}</span>
            </div>
          </div>
        </div>
        <div class="card-foot">${t.c2Foot}</div>
      </div>

      <div class="card f-card">
        <div class="card-head">
          <div><div class="card-title">${t.c3Title}</div><div class="card-desc">${t.c3Desc}</div></div>
          <kbd class="sm">${zh ? 'Ctrl+滚轮' : 'Ctrl+Scroll'}</kbd>
        </div>
        <div class="viz-box">
          <div class="ladder">
            ${widths
              .map(
                (h, i) => `
              <div class="ladder-row">
                <div class="ladder-bar ${i === 4 ? 'active' : ''}" style="height:${h}px"></div>
                <span class="ladder-lbl ${i === 4 ? 'active' : ''}">${t.c3Labels[i]}</span>
              </div>`,
              )
              .join('')}
          </div>
        </div>
        <div class="card-foot">${t.c3Foot}</div>
      </div>

      <div class="card f-card">
        <div class="card-head">
          <div><div class="card-title">${t.c4Title}</div><div class="card-desc">${t.c4Desc}</div></div>
          <div style="display:flex;gap:5px"><kbd>N</kbd><kbd>8</kbd></div>
        </div>
        <div class="viz-box">
          <svg viewBox="0 0 340 270" width="100%" height="270">
            <g transform="translate(70, 74)"><circle r="24" fill="#FF3B30" stroke="#FFF" stroke-width="3"/><text y="8" text-anchor="middle" fill="#FFF" font-size="22" font-weight="800">1</text></g>
            <g transform="translate(142, 74)"><circle r="24" fill="#007AFF" stroke="#FFF" stroke-width="3"/><text y="8" text-anchor="middle" fill="#FFF" font-size="22" font-weight="800">2</text></g>
            <g transform="translate(214, 74)"><circle r="24" fill="#34C759" stroke="#FFF" stroke-width="3"/><text y="8" text-anchor="middle" fill="#FFF" font-size="22" font-weight="800">3</text></g>
            <g transform="translate(106, 136)"><circle r="24" fill="#FFCC02" stroke="#FFF" stroke-width="3"/><text y="8" text-anchor="middle" fill="#0f172a" font-size="22" font-weight="800">A</text></g>
            <g transform="translate(178, 136)"><circle r="24" fill="#5856D6" stroke="#FFF" stroke-width="3"/><text y="8" text-anchor="middle" fill="#FFF" font-size="22" font-weight="800">B</text></g>
            <defs>
              <linearGradient id="s6lz" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stop-color="#FF3B30" stop-opacity="0"/>
                <stop offset="70%" stop-color="#FF3B30" stop-opacity="0.8"/>
                <stop offset="100%" stop-color="#FF6B5B" stop-opacity="1"/>
              </linearGradient>
            </defs>
            <path d="M 38 228 C 94 186, 152 246, 212 206 C 242 188, 266 198, 282 204" fill="none" stroke="url(#s6lz)" stroke-width="5" stroke-linecap="round"/>
            <circle cx="284" cy="204" r="16" fill="#FF3B30" opacity="0.22"/>
            <circle cx="284" cy="204" r="6.5" fill="#FF3B30" stroke="#FFF" stroke-width="2.2"/>
          </svg>
        </div>
        <div class="card-foot">${t.c4Foot}</div>
      </div>
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}

/* -------------------------------------------------------------------------- */
/* Scene 7: Whiteboard Mode (White vs Black Canvas)                           */
/* -------------------------------------------------------------------------- */
export function buildScene7(locale) {
  const zh = locale === 'zh-CN'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 白板与黑板模式',
        eyebrow: 'INSTANT WHITEBOARD',
        title: '白板模式，随时开一块干净画板',
        subtitle: '按 W 一键切换白底 / 黑底画板，内容跨会话保留，Ctrl+C 直接复制为高清图片',
        head: 'Q4 增长拆解',
        i1: '1 · 新客获取成本下降 18%',
        i2: '2 · 续费率回升至 94%',
        i3: '3 · 客单价提升 12%',
        focus: '下季度主攻方向',
        whiteCap: '白板 · 浅色画布',
        blackCap: '黑板 · 深色画布',
      }
    : {
        docTitle: 'MarkerOn — Whiteboard Mode',
        eyebrow: 'INSTANT WHITEBOARD',
        title: 'A clean board, one key away',
        subtitle: 'Press W to toggle white or black canvas — drawings persist across sessions, Ctrl+C copies as image',
        head: 'Q4 Growth Breakdown',
        i1: '1 · Acquisition cost down 18%',
        i2: '2 · Retention back up to 94%',
        i3: '3 · Average order value +12%',
        focus: 'Next quarter priority',
        whiteCap: 'Whiteboard · Light canvas',
        blackCap: 'Blackboard · Dark canvas',
      }

  const board = (dark) => `
    <div class="board-col">
      <div class="board ${dark ? 'dark' : 'light'}">
        <div class="b-head">${t.head}</div>
        <div class="b-rule"></div>
        <div class="b-items">
          <div>${t.i1}</div>
          <div><span class="wb-circled">${t.i2}</span></div>
          <div><span class="wb-hl ${dark ? 'dark' : ''}">${t.i3}</span></div>
        </div>
        <svg class="b-ink" viewBox="0 0 760 470" width="100%" height="100%">
          <g transform="translate(652, 134)">
            <circle r="24" fill="#34C759" stroke="${dark ? '#11141c' : '#ffffff'}" stroke-width="3"/>
            <text y="8" text-anchor="middle" fill="#ffffff" font-size="22" font-weight="800">1</text>
          </g>
          <path d="M 484 282 C 534 248, 584 300, 640 254" fill="none" stroke="#007AFF" stroke-width="4.2" stroke-linecap="round"/>
          <polygon points="654,243 632,247 644,264" fill="#007AFF"/>
          <text x="568" y="324" text-anchor="middle" fill="#007AFF" font-size="20" font-weight="700">${t.focus}</text>
          <line x1="52" y1="406" x2="708" y2="406" stroke="${dark ? 'rgba(255,255,255,0.42)' : 'rgba(15,23,42,0.32)'}" stroke-width="3.5" stroke-dasharray="0.1 12" stroke-linecap="round"/>
        </svg>
      </div>
      <div class="board-cap"><i style="background:${dark ? '#334155' : '#f8fafc'}"></i>${dark ? t.blackCap : t.whiteCap}</div>
    </div>`

  const extraCss = `
    .s7-stage { padding: 40px 96px 72px; justify-content: center; gap: 56px; }
    .boards {
      display: grid; grid-template-columns: 1fr 1fr; gap: 36px; align-items: center;
      width: 100%; max-width: 1728px; margin: 0 auto;
    }
    .board-col { display: flex; flex-direction: column; align-items: center; gap: 18px; }
    .board {
      position: relative; width: 100%; aspect-ratio: 760 / 470; border-radius: 22px; overflow: hidden;
      padding: 52px 54px;
      box-shadow: 0 32px 76px -22px rgba(0, 0, 0, 0.72);
    }
    .board.light { background: #fdfdfd; color: #0f172a; border: 1px solid rgba(255, 255, 255, 0.65); }
    .board.dark { background: #12151e; color: #f8fafc; border: 1px solid rgba(255, 255, 255, 0.12); }
    .b-head { font-size: 36px; font-weight: 800; letter-spacing: -0.02em; }
    .b-rule { width: 220px; height: 4px; border-radius: 99px; background: #ff3b30; margin: 14px 0 36px; }
    .b-items { display: flex; flex-direction: column; gap: 28px; font-size: 21px; font-weight: 520; opacity: 0.94; position: relative; z-index: 2; }
    .wb-circled {
      position: relative; display: inline-block; padding: 6px 18px; margin: -6px -18px;
      border: 3.2px dashed #ff3b30; border-radius: 999px;
    }
    .wb-hl {
      display: inline-block; padding: 3px 10px; margin: -3px -10px; border-radius: 6px;
      background: rgba(255, 204, 2, 0.42);
    }
    .wb-hl.dark { background: rgba(255, 204, 2, 0.28); }
    .b-ink { position: absolute; inset: 0; pointer-events: none; z-index: 1; }
    .board-cap { display: inline-flex; align-items: center; gap: 9px; font-size: 15px; color: var(--muted); font-weight: 560; }
    .board-cap i { width: 10px; height: 10px; border-radius: 50%; border: 1px solid rgba(255,255,255,0.28); display: block; }
  `

  const body = `
  <div class="stage s7-stage">
    <div class="header" style="margin-bottom:0">
      <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
      <h1 class="title" style="font-size:48px">${t.title}</h1>
      <p class="subtitle">${t.subtitle}</p>
    </div>
    <div class="boards">
      ${board(false)}
      ${board(true)}
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}

/* -------------------------------------------------------------------------- */
/* Scene 8: Precision Editing (Marquee/Lasso, Hold Straighten, Outline, X)    */
/* -------------------------------------------------------------------------- */
export function buildScene8(locale) {
  const zh = locale === 'zh-CN'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 编辑与精修',
        eyebrow: 'PRECISION EDITING',
        title: '画完，还能精细调整',
        subtitle: '框选与自由套索 · 轻微弧线长按拉直 · 自动反色文字描边 · 一键穿透操作下层应用',
        c1Title: '框选与自由套索',
        c1Desc: '按 V 框选，再按 V 切套索；双击 V 或 Ctrl+A 全选，角点缩放、顶柄旋转',
        c1Foot: 'Shift 等比 / 角度吸附 · Alt 中心缩放 · Delete 批量删除',
        c2Title: '长按拉直与弯曲',
        c2Desc: '画笔 / 荧光笔停顿 0.5 秒自动将轻微弧线拉直，选中后拖中点可弯成平滑弧线',
        c2A: '轻微弧线',
        c2B: '停顿 0.5s 拉直',
        c2Foot: '波浪与折角保留手绘形态；按住 Alt 立即画精确直线',
        c3Title: '自动反色文字描边',
        c3Desc: '根据文字亮度自动取反色描边，深色代码与浅色文档上同样清晰锐利',
        c3Sample: '标注文字',
        c3Foot: '1 / 2 / 3 / 5 / 8 px 五档描边宽度，颜色可自定义',
        c4Title: '点击穿透模式',
        c4Desc: '按 X 或 ` 切换穿透，保留桌面笔迹的同时直接点击、滚动下层窗口',
        c4L: '标注中 · 拦截点击',
        c4R: '穿透中 · 点击直达',
        c4Foot: '全局热键 Ctrl+Shift+X 随时切换，白板模式自动锁定绘制',
      }
    : {
        docTitle: 'MarkerOn — Precision Editing',
        eyebrow: 'PRECISION EDITING',
        title: 'Draw first, refine effortlessly',
        subtitle: 'Marquee & lasso select · Hold to straighten · Auto-contrast text outline · Click-through mode',
        c1Title: 'Marquee & Lasso Select',
        c1Desc: 'Press V for box select, V again for free-form lasso; V×2 or Ctrl+A selects all',
        c1Foot: 'Shift lock aspect/angle · Alt center resize · Delete to remove',
        c2Title: 'Hold to Straighten',
        c2Desc: 'Pause 0.5s while drawing to snap gentle arcs straight; drag midpoint to curve',
        c2A: 'Gentle arc',
        c2B: 'Hold 0.5s → straight',
        c2Foot: 'Waves & corners stay hand-drawn; hold Alt for instant straight lines',
        c3Title: 'Auto-Contrast Outline',
        c3Desc: 'Text automatically gets a contrasting outline so labels stay readable anywhere',
        c3Sample: 'Annotation',
        c3Foot: '5 outline widths (1 / 2 / 3 / 5 / 8 px) with custom color option',
        c4Title: 'Click-Through Mode',
        c4Desc: 'Press X or ` to interact with apps underneath while keeping annotations visible',
        c4L: 'Drawing · captures input',
        c4R: 'Click-through · reaches app',
        c4Foot: 'Global Ctrl+Shift+X toggles anytime; Esc twice tucks ink away',
      }

  const extraCss = `
    .s8-stage { padding: 42px 76px 72px; }
    .four-grid {
      flex: 1; display: grid; grid-template-columns: repeat(4, 1fr); gap: 20px;
      width: 100%; max-width: 1768px; margin: 0 auto;
    }
    .f-card { padding: 26px 24px 22px; display: flex; flex-direction: column; justify-content: space-between; }
    .viz-box { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; }
  `

  const body = `
  <div class="stage s8-stage">
    <div class="header" style="margin-bottom:38px;gap:22px">
      <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
      <h1 class="title" style="font-size:48px">${t.title}</h1>
      <p class="subtitle">${t.subtitle}</p>
    </div>

    <div class="four-grid">
      <div class="card f-card">
        <div class="card-head">
          <div><div class="card-title">${t.c1Title}</div><div class="card-desc">${t.c1Desc}</div></div>
          <kbd>V</kbd>
        </div>
        <div class="viz-box">
          <svg viewBox="0 0 320 260" width="100%" height="260">
            <!-- Marquee selection frame copied from useDrawing.drawSelectionOverlay -->
            <line x1="160" y1="36" x2="160" y2="66" stroke="#007AFF" stroke-width="1.5"/>
            <circle cx="160" cy="34" r="6" fill="#FFFFFF" stroke="#007AFF" stroke-width="2"/>
            <rect x="64" y="66" width="192" height="106" fill="rgba(0,122,255,0.08)" stroke="#007AFF" stroke-width="1.6" stroke-dasharray="6 4"/>
            <ellipse cx="160" cy="119" rx="76" ry="38" fill="none" stroke="#34C759" stroke-width="3.4" stroke-dasharray="11 8" stroke-linecap="round"/>
            <rect x="60" y="62" width="8" height="8" fill="#FFFFFF" stroke="#007AFF" stroke-width="1.5"/>
            <rect x="252" y="62" width="8" height="8" fill="#FFFFFF" stroke="#007AFF" stroke-width="1.5"/>
            <rect x="60" y="168" width="8" height="8" fill="#FFFFFF" stroke="#007AFF" stroke-width="1.5"/>
            <rect x="252" y="168" width="8" height="8" fill="#FFFFFF" stroke="#007AFF" stroke-width="1.5"/>
            <!-- Free-form lasso hint underneath -->
            <path d="M 88 214 C 92 192, 162 190, 210 202 C 254 212, 242 238, 174 238 C 118 238, 84 230, 88 214 Z" fill="rgba(59,100,252,0.14)" stroke="#6e8fff" stroke-width="1.8" stroke-dasharray="5 4"/>
          </svg>
        </div>
        <div class="card-foot">${t.c1Foot}</div>
      </div>

      <div class="card f-card">
        <div class="card-head">
          <div><div class="card-title">${t.c2Title}</div><div class="card-desc">${t.c2Desc}</div></div>
          <kbd class="sm">0.5s</kbd>
        </div>
        <div class="viz-box">
          <svg viewBox="0 0 320 260" width="100%" height="260">
            <text x="32" y="68" fill="#8b9bb4" font-size="13">${t.c2A}</text>
            <path d="M 32 96 Q 82 82, 134 98" fill="none" stroke="#FF3B30" stroke-width="4" stroke-linecap="round"/>
            <text x="150" y="100" fill="#64748b" font-size="18">→</text>
            <text x="180" y="68" fill="#8b9bb4" font-size="13">${t.c2B}</text>
            <line x1="180" y1="95" x2="290" y2="95" stroke="#FF3B30" stroke-width="4" stroke-linecap="round"/>
            <!-- Midpoint bend -->
            <rect x="30" y="148" width="260" height="72" rx="6" fill="none" stroke="#007AFF" stroke-width="1.4" stroke-dasharray="6 4"/>
            <path d="M 48 198 Q 160 154, 272 198" fill="none" stroke="#FF3B30" stroke-width="4" stroke-linecap="round"/>
            <circle cx="48" cy="198" r="5" fill="#FFFFFF" stroke="#007AFF" stroke-width="2"/>
            <circle cx="160" cy="176" r="6" fill="#FFFFFF" stroke="#007AFF" stroke-width="2.5"/>
            <circle cx="272" cy="198" r="5" fill="#FFFFFF" stroke="#007AFF" stroke-width="2"/>
          </svg>
        </div>
        <div class="card-foot">${t.c2Foot}</div>
      </div>

      <div class="card f-card">
        <div class="card-head">
          <div><div class="card-title">${t.c3Title}</div><div class="card-desc">${t.c3Desc}</div></div>
          <kbd>T</kbd>
        </div>
        <div class="viz-box">
          <svg viewBox="0 0 320 260" width="100%" height="260">
            <rect x="22" y="42" width="276" height="68" rx="12" fill="#111622" stroke="rgba(255,255,255,0.12)"/>
            <text x="160" y="88" text-anchor="middle" fill="#FF3B30" stroke="#FFFFFF" stroke-width="5.5" paint-order="stroke" font-size="32" font-weight="800">${t.c3Sample}</text>
            <rect x="22" y="124" width="276" height="68" rx="12" fill="#f8fafc"/>
            <text x="160" y="170" text-anchor="middle" fill="#FF3B30" stroke="#0f172a" stroke-width="5.5" paint-order="stroke" font-size="32" font-weight="800">${t.c3Sample}</text>
            <g transform="translate(0, 224)" font-family="Cascadia Mono, monospace" font-size="13" text-anchor="middle">
              <text x="64" fill="#64748b">1</text>
              <text x="112" fill="#64748b">2</text>
              <text x="160" fill="#93b0ff" font-weight="700">3</text>
              <text x="208" fill="#64748b">5</text>
              <text x="256" fill="#64748b">8</text>
            </g>
          </svg>
        </div>
        <div class="card-foot">${t.c3Foot}</div>
      </div>

      <div class="card f-card">
        <div class="card-head">
          <div><div class="card-title">${t.c4Title}</div><div class="card-desc">${t.c4Desc}</div></div>
          <kbd>X</kbd>
        </div>
        <div class="viz-box">
          <svg viewBox="0 0 320 260" width="100%" height="260">
            <!-- Left: Drawing -->
            <rect x="16" y="42" width="134" height="140" rx="12" fill="#121826" stroke="#007AFF" stroke-width="1.6" stroke-dasharray="6 4"/>
            <rect x="34" y="66" width="76" height="10" rx="5" fill="#334155"/>
            <rect x="34" y="86" width="56" height="10" rx="5" fill="#1e293b"/>
            <rect x="34" y="128" width="66" height="24" rx="6" fill="#1e3a5f"/>
            <ellipse cx="110" cy="112" rx="22" ry="18" fill="none" stroke="#FF3B30" stroke-width="2.5" stroke-dasharray="6 4"/>
            <text x="83" y="210" text-anchor="middle" fill="#8b9bb4" font-size="12">${t.c4L}</text>
            <!-- Right: Click-through -->
            <rect x="170" y="42" width="134" height="140" rx="12" fill="#121826" stroke="rgba(255,255,255,0.14)" stroke-width="1.5"/>
            <rect x="188" y="66" width="76" height="10" rx="5" fill="#334155"/>
            <rect x="188" y="86" width="56" height="10" rx="5" fill="#1e293b"/>
            <rect x="188" y="128" width="66" height="24" rx="6" fill="#007AFF"/>
            <ellipse cx="264" cy="112" rx="22" ry="18" fill="none" stroke="#FF3B30" stroke-width="2.5" stroke-dasharray="6 4"/>
            <!-- Pointer clicking button -->
            <path d="M 218 136 L 218 162 L 225 156 L 231 168 L 236 165 L 230 153 L 239 152 Z" fill="#FFFFFF" stroke="#0f172a" stroke-width="1.5"/>
            <text x="237" y="210" text-anchor="middle" fill="#93b0ff" font-size="12" font-weight="650">${t.c4R}</text>
          </svg>
        </div>
        <div class="card-foot">${t.c4Foot}</div>
      </div>
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}

/* -------------------------------------------------------------------------- */
/* Scene 9 (NEW): Screenshot & Pin (Alt+S / Alt+D)                            */
/* -------------------------------------------------------------------------- */
export function buildScene9(locale) {
  const zh = locale === 'zh-CN'
  const captureBarImg = zh ? './capture-bar-zh.png' : './capture-bar-en.png'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 截图与置顶贴图',
        eyebrow: 'SCREENSHOT & LIVE PIN',
        title: '冻结截图、即时标注，一键贴在桌面',
        subtitle: '按 Alt+S 框选区域并直接在截图上画框打码，双击选区或按 Alt+D 置顶贴图参考',
        leftLabel: 'Alt+S 区域截图 · 内置标注与马赛克',
        rightLabel: 'Alt+D / 双击选区 · 交互式置顶贴图',
        winTitle: 'API 配置与发布清单 — VS Code',
        codeTitle: 'deploy.config.ts',
        keyLabel: 'API_SECRET',
        callout: '检查生产环境端点',
        tbSave: '保存',
        tbPin: '贴图',
        tbCopy: '复制',
        pinTitle: '置顶贴图窗口',
        pinSub: '参考对比不再反复切屏',
        pinSpecs: [
          ['滚轮', '以鼠标为中心缩放'],
          ['Ctrl+滚轮', '调节 10%–100% 透明度'],
          ['L', '锁定 / 解锁贴图位置'],
          ['Ctrl+0', '一键重置缩放与透明度'],
        ],
      }
    : {
        docTitle: 'MarkerOn — Screenshot & Pin',
        eyebrow: 'SCREENSHOT & LIVE PIN',
        title: 'Capture, annotate inline, and pin above apps',
        subtitle: 'Press Alt+S to freeze, annotate, and mosaic a region — double-click or press Alt+D to pin it live',
        leftLabel: 'Alt+S Region Capture · Inline Annotation & Mosaic',
        rightLabel: 'Alt+D / Double-Click · Interactive Floating Pin',
        winTitle: 'Release Checklist — VS Code',
        codeTitle: 'deploy.config.ts',
        keyLabel: 'API_SECRET',
        callout: 'Verify prod URL',
        tbSave: 'Save',
        tbPin: 'Pin',
        tbCopy: 'Copy',
        pinTitle: 'Floating Pin Window',
        pinSub: 'Keep reference visible above any app',
        pinSpecs: [
          ['Scroll', 'Zoom around the pointer'],
          ['Ctrl+Scroll', 'Opacity 10%–100%'],
          ['L', 'Lock / unlock position'],
          ['Ctrl+0', 'Reset zoom & opacity'],
        ],
      }

  const extraCss = `
    .s9-stage { padding: 40px 76px 72px; }
    .s9-grid {
      flex: 1; display: grid; grid-template-columns: 1.48fr 1fr; gap: 28px;
      width: 100%; max-width: 1768px; margin: 0 auto; align-items: stretch;
    }
    .stage-card {
      padding: 24px 26px 26px; display: flex; flex-direction: column; gap: 18px;
    }
    .stage-bar {
      display: flex; align-items: center; justify-content: space-between;
      font-size: 14px; font-weight: 640; color: #93b0ff;
    }
    .capture-viewport {
      position: relative; flex: 1; border-radius: 16px; overflow: hidden;
      background: #0d121f; border: 1px solid rgba(255, 255, 255, 0.1);
    }
    /* Dimmed frozen desktop behind selection */
    .frozen-bg {
      position: absolute; inset: 0; padding: 26px 30px; opacity: 0.34; filter: saturate(0.7);
      font-family: var(--font-mono); font-size: 14px; line-height: 1.9; color: #94a3b8;
    }
    /* Bright active selection region */
    .sel-region {
      position: absolute; left: 72px; top: 82px; width: 790px; height: 344px;
      background: #141a29; border: 2px solid #007aff; border-radius: 4px;
      box-shadow: 0 0 0 9999px rgba(4, 8, 18, 0.48), 0 24px 60px rgba(0, 0, 0, 0.65);
      overflow: visible;
    }
    .cap-endpoint-box {
      position: relative; display: inline-block; padding: 1px 10px; margin: -1px -4px;
      border: 2.5px solid #ff3b30; border-radius: 6px; background: rgba(255, 59, 48, 0.12);
    }
    .cap-arrow-note {
      display: inline-flex; align-items: center; gap: 8px; margin-left: 12px;
      font-family: var(--font-sans); font-size: 15px; font-weight: 700; color: #ff6b5b; vertical-align: middle;
    }
    .sel-size {
      position: absolute; top: -32px; left: 0;
      padding: 4px 10px; border-radius: 6px; background: #0f172a; border: 1px solid rgba(255,255,255,0.14);
      font-family: var(--font-mono); font-size: 12px; color: #e2e8f0;
    }
    .h-dot {
      position: absolute; width: 9px; height: 9px; background: #fff; border: 2px solid #007aff; border-radius: 2px;
    }
    .h-tl { top: -5px; left: -5px; } .h-tr { top: -5px; right: -5px; }
    .h-bl { bottom: -5px; left: -5px; } .h-br { bottom: -5px; right: -5px; }

    .code-inner { padding: 24px 28px; font-family: var(--font-mono); font-size: 15px; line-height: 2.05; color: #cbd5e1; }
    .code-head {
      display: flex; align-items: center; justify-content: space-between;
      padding-bottom: 14px; margin-bottom: 14px; border-bottom: 1px solid rgba(255,255,255,0.08);
      font-family: var(--font-sans); font-size: 13px; color: #94a3b8;
    }
    .kw { color: #93b0ff; } .str { color: #86efac; } .num { color: #fde047; } .cmt { color: #64748b; }

    /* Authentic real CaptureOverlay toolbar + property sub-bar screenshot */
    .cap-toolbar-real {
      position: absolute; right: -8px; bottom: -116px;
      width: 676px; height: auto; display: block;
      filter: drop-shadow(0 18px 36px rgba(0, 0, 0, 0.72));
    }

    /* Right column: Floating Pin Window */
    .pin-stage {
      flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 26px;
      padding: 12px 10px;
    }
    .pin-window {
      position: relative; width: 100%; max-width: 520px; border-radius: 14px;
      background: #141a29; border: 2px solid #3b64fc;
      box-shadow: 0 0 38px rgba(59, 100, 252, 0.48), 0 26px 60px rgba(0, 0, 0, 0.72);
      overflow: hidden;
    }
    .pin-hud {
      position: absolute; top: 12px; right: 12px;
      display: inline-flex; align-items: center; gap: 8px; padding: 5px 11px;
      border-radius: 999px; background: rgba(15, 23, 42, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.16); font-family: var(--font-mono); font-size: 12px; color: #e2e8f0;
    }
    .pin-hud .dot-g { width: 7px; height: 7px; border-radius: 50%; background: #34c759; }
    .pin-body { padding: 24px 24px 22px; }
    .pin-title { font-size: 16px; font-weight: 700; color: #f8fafc; margin-bottom: 6px; }
    .pin-sub { font-size: 13px; color: #94a3b8; margin-bottom: 18px; }
    .pin-metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .pm { padding: 12px; border-radius: 10px; background: rgba(255,255,255,0.045); border: 1px solid rgba(255,255,255,0.07); }
    .pm b { display: block; font-size: 22px; color: #f8fafc; }
    .pm span { font-size: 12px; color: #8b9bb4; }

    .pin-specs { width: 100%; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .ps-item {
      padding: 14px 16px; border-radius: 12px; background: rgba(255, 255, 255, 0.035);
      border: 1px solid rgba(255, 255, 255, 0.08); display: flex; flex-direction: column; gap: 6px;
    }
    .ps-item span { font-size: 13.5px; color: #cbd5e1; }
  `

  const body = `
  <div class="stage s9-stage">
    <div class="header" style="margin-bottom:34px;gap:22px">
      <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
      <h1 class="title" style="font-size:48px">${t.title}</h1>
      <p class="subtitle">${t.subtitle}</p>
    </div>

    <div class="s9-grid">
      <!-- Left: Alt+S Screenshot + Inline Annotation + Mosaic -->
      <div class="card stage-card">
        <div class="stage-bar"><span>${t.leftLabel}</span><kbd class="sm accent">Alt+S</kbd></div>
        <div class="capture-viewport">
          <div class="frozen-bg">
            <div>// workspace / markeron-release / pipeline.ts</div>
            <div>export const regions = ['us-east-1', 'eu-central-1', 'ap-northeast-1']</div>
            <div>export const cacheTTL = 3600</div>
          </div>

          <div class="sel-region">
            <div class="sel-size">790 × 356 px</div>
            <span class="h-dot h-tl"></span><span class="h-dot h-tr"></span>
            <span class="h-dot h-bl"></span><span class="h-dot h-br"></span>

            <div class="code-inner">
              <div class="code-head"><span>${t.winTitle}</span><span>${t.codeTitle}</span></div>
              <div><span class="kw">export const</span> deployConfig = {</div>
              <div>&nbsp;&nbsp;endpoint: <span class="cap-endpoint-box"><span class="stamp-dot" style="top:-14px;left:-14px;width:24px;height:24px;font-size:12px;background:#FF3B30">1</span><span class="str">'https://api.markeron.cn/v2/release'</span></span><span class="cap-arrow-note">← ${t.callout}</span></div>
              <div>&nbsp;&nbsp;timeoutMs: <span class="num">8000</span>,</div>
              <div>&nbsp;&nbsp;${t.keyLabel}: <span class="mosaic-inline" style="width:246px;height:24px"></span>,</div>
              <div>&nbsp;&nbsp;telemetry: <span class="kw">false</span>, <span class="cmt">// local-first</span></div>
              <div>}</div>
            </div>

            <!-- Real Alt+S CaptureOverlay Toolbar + Property Sub-bar -->
            <img class="cap-toolbar-real" src="${captureBarImg}" alt="MarkerOn Alt+S Capture Toolbar" />
          </div>
        </div>
      </div>

      <!-- Right: Floating Pin Window -->
      <div class="card stage-card">
        <div class="stage-bar"><span>${t.rightLabel}</span><kbd class="sm accent">Alt+D</kbd></div>
        <div class="pin-stage">
          <div class="pin-window">
            <div class="pin-hud"><span class="dot-g"></span><span>125% · 90% · LOCK</span></div>
            <div class="pin-body">
              <div class="pin-title">${t.pinTitle}</div>
              <div class="pin-sub">${t.pinSub}</div>
              <div class="pin-metrics">
                <div class="pm"><b>1.5 MB</b><span>Installer</span></div>
                <div class="pm"><b style="color:#34c759">99.9%</b><span>Uptime</span></div>
                <div class="pm"><b style="color:#60a5fa">8×</b><span>Max Zoom</span></div>
              </div>
              <svg viewBox="0 0 460 110" width="100%" height="110" style="margin-top:16px">
                <path d="M 6 92 C 80 86, 150 64, 230 58 C 310 52, 370 28, 452 16" fill="none" stroke="#3b64fc" stroke-width="3.5" stroke-linecap="round"/>
                <circle cx="452" cy="16" r="5" fill="#60a5fa"/>
                <ellipse cx="395" cy="28" rx="46" ry="20" fill="none" stroke="#FF3B30" stroke-width="2.6"/>
              </svg>
            </div>
          </div>

          <div class="pin-specs">
            ${t.pinSpecs
              .map(([key, desc]) => `<div class="ps-item"><div><kbd class="sm">${key}</kbd></div><span>${desc}</span></div>`)
              .join('')}
          </div>
        </div>
      </div>
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}

/* -------------------------------------------------------------------------- */
/* Scene 10 (NEW): Screen Zoom / Magnifier (Alt+Shift+Z, up to 8×)            */
/* -------------------------------------------------------------------------- */
export function buildScene10(locale) {
  const zh = locale === 'zh-CN'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 8× 屏幕放大与标注',
        eyebrow: 'SCREEN ZOOM · UP TO 8×',
        title: '冻结屏幕，最高 8 倍无损放大讲解',
        subtitle: '类似 ZoomIt 的演示级放大镜：平滑平移、滚轮缩放，单击即可直接在放大画面上标注',
        origTag: '原始桌面视图 (1.0×)',
        zoomTag: '放大并冻结标注中 · 3.5×',
        callout: '这里修改并发上限',
        steps: [
          ['Alt+Shift+Z', '启动冻结放大', '也可从工具栏放大镜按钮或托盘触发'],
          ['移动 / 滚轮', '丝滑平移与 1–8× 缩放', '支持方向键 ↑ / ↓ 精准调节倍率'],
          ['左键单击', '冻结画面并直接标注', '任意工具键 1–8 / V / T / N 立即切换'],
          ['Esc', '回到平移或退出放大', '平移时已画笔迹跟随画面，原有标注不丢失'],
        ],
      }
    : {
        docTitle: 'MarkerOn — 8× Screen Zoom',
        eyebrow: 'SCREEN ZOOM · UP TO 8×',
        title: 'Magnify any detail up to 8×, then draw on it',
        subtitle: 'ZoomIt-style presentation magnifier: move to pan, scroll to zoom, click to freeze and annotate',
        origTag: 'Original desktop (1.0×)',
        zoomTag: 'Zoomed & annotating · 3.5×',
        callout: 'Raise concurrency cap here',
        steps: [
          ['Alt+Shift+Z', 'Freeze & magnify', 'Also available from the toolbar magnifier or tray'],
          ['Move / Scroll', 'Smooth pan & 1–8× zoom', 'Use wheel or ↑ / ↓ keys for exact magnification'],
          ['Left-Click', 'Lock view & annotate', 'Press any tool key (1–8, V, T, N) to draw right away'],
          ['Esc', 'Back to pan or exit', 'Drawings move with the image; prior ink stays intact'],
        ],
      }

  const extraCss = `
    .s10-stage { padding: 38px 76px 68px; justify-content: center; gap: 44px; }
    .zoom-showcase {
      display: grid; grid-template-columns: 0.92fr 1.28fr; gap: 32px; align-items: center;
      width: 100%; max-width: 1768px; margin: 0 auto;
    }
    .z-panel {
      position: relative; height: 500px; border-radius: 22px; overflow: hidden;
      background: #101626; border: 1px solid rgba(255, 255, 255, 0.1);
      box-shadow: 0 28px 66px -20px rgba(0, 0, 0, 0.75);
      display: flex; flex-direction: column;
    }
    .z-panel.magnified {
      border: 2px solid #3b64fc;
      box-shadow: 0 0 42px rgba(59, 100, 252, 0.36), 0 32px 76px -20px rgba(0, 0, 0, 0.85);
    }
    .z-top {
      height: 44px; padding: 0 18px; background: #161d30;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      display: flex; align-items: center; justify-content: space-between; font-size: 13px; color: #94a3b8;
    }
    .z-badge {
      padding: 4px 11px; border-radius: 999px; font-family: var(--font-mono); font-size: 12px; font-weight: 700;
      background: rgba(59, 100, 252, 0.22); color: #93b0ff; border: 1px solid rgba(110, 143, 255, 0.4);
    }
    .dense-code {
      position: relative; flex: 1; padding: 22px 24px;
      font-family: var(--font-mono); font-size: 12px; line-height: 1.85; color: #64748b;
    }
    .focus-lines {
      margin: 4px -10px; padding: 6px 10px; border-radius: 8px;
      border: 2px solid #3b64fc; background: rgba(59, 100, 252, 0.12);
      box-shadow: 0 0 24px rgba(59, 100, 252, 0.32); color: #e2e8f0;
    }
    .zoomed-code {
      position: relative; flex: 1; padding: 54px 48px;
      font-family: var(--font-mono); font-size: 25px; line-height: 1.95; color: #e2e8f0;
      background: radial-gradient(circle at 70% 30%, rgba(59, 100, 252, 0.1), transparent 65%), #111828;
    }
    .zoom-hl {
      position: relative; display: inline-block; padding: 2px 12px; margin: -2px -12px;
      border-radius: 7px; background: rgba(255, 204, 2, 0.24);
    }
    .zoom-num {
      position: relative; display: inline-block; padding: 0 12px; margin: 0 -8px;
    }
    .zoom-num::after {
      content: ''; position: absolute; inset: -4px -2px;
      border: 4px solid #ff3b30; border-radius: 50%;
    }
    .kw { color: #93b0ff; } .num { color: #fde047; font-weight: 700; } .str { color: #86efac; } .cmt { color: #64748b; }

    .steps-bar {
      width: 100%; max-width: 1768px; margin: 0 auto;
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 18px;
    }
    .step-card {
      padding: 18px 20px; border-radius: 16px;
      background: rgba(20, 29, 49, 0.78); border: 1px solid rgba(255, 255, 255, 0.085);
      display: flex; flex-direction: column; gap: 8px;
    }
    .step-top { display: flex; align-items: center; justify-content: space-between; }
    .step-title { font-size: 16px; font-weight: 700; color: var(--ink); }
    .step-desc { font-size: 13.5px; color: var(--muted); line-height: 1.45; }
  `

  const body = `
  <div class="stage s10-stage">
    <div class="header" style="margin-bottom:0">
      <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
      <h1 class="title" style="font-size:48px">${t.title}</h1>
      <p class="subtitle">${t.subtitle}</p>
    </div>

    <div class="zoom-showcase">
      <div class="z-panel">
        <div class="z-top"><span>worker-pool.ts</span><span>${t.origTag}</span></div>
        <div class="dense-code">
          <div>import { createPool } from './scheduler'</div>
          <div>import { metrics } from './telemetry'</div>
          <div>export function initWorkerPool(env: RuntimeEnv) {</div>
          <div>&nbsp;&nbsp;const queueLimit = env.isProd ? 2048 : 256</div>
          <div>&nbsp;&nbsp;const retryBackoffMs = [100, 250, 500, 1200]</div>
          <div class="focus-lines">
            <div>&nbsp;&nbsp;const maxConcurrency = 4 // bottleneck!</div>
            <div>&nbsp;&nbsp;const batchSize = 32</div>
            <div>&nbsp;&nbsp;const timeoutMs = 15000</div>
            <div>&nbsp;&nbsp;return createPool({ maxConcurrency, batchSize })</div>
          </div>
          <div>&nbsp;&nbsp;// flush metrics every 10s</div>
          <div>&nbsp;&nbsp;metrics.gauge('pool.limit', queueLimit)</div>
          <div>&nbsp;&nbsp;return retryBackoffMs.length</div>
          <div>}</div>
        </div>
      </div>

      <div class="z-panel magnified">
        <div class="z-top"><span>worker-pool.ts</span><span class="z-badge">${t.zoomTag}</span></div>
        <div class="zoomed-code">
          <div><span class="zoom-hl"><span class="stamp-dot" style="top:-16px;left:-16px;background:#FF3B30">1</span><span class="kw">const</span> maxConcurrency = <span class="zoom-num"><span class="num">4</span></span></span> <span class="cmt">// bottleneck!</span></div>
          <div><span class="kw">const</span> batchSize = <span class="num">32</span></div>
          <div><span class="kw">const</span> timeoutMs = <span class="num">15000</span></div>
          <div><span class="kw">return</span> createPool({ maxConcurrency, batchSize })</div>

          <!-- Blue curved arrow from clean dark space below code up to 4 -->
          <svg viewBox="0 0 980 456" width="100%" height="100%" style="position:absolute;inset:0;pointer-events:none">
            <path d="M 520 342 Q 418 342, 396 120" fill="none" stroke="#007AFF" stroke-width="4.5" stroke-linecap="round"/>
            <polygon points="395,106 386,126 407,124" fill="#007AFF"/>
            <text x="538" y="350" fill="#60A5FA" font-size="25" font-weight="800" font-family="Segoe UI, PingFang SC, sans-serif">${t.callout}</text>
          </svg>
        </div>
      </div>
    </div>

    <div class="steps-bar">
      ${t.steps
        .map(
          ([key, title, desc]) => `
        <div class="step-card">
          <div class="step-top"><span class="step-title">${title}</span><kbd class="sm accent">${key}</kbd></div>
          <div class="step-desc">${desc}</div>
        </div>`,
        )
        .join('')}
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}

/* -------------------------------------------------------------------------- */
/* Brand Covers: Square (1080×1080 & 2160×2160) & Vertical (720×1080 & 2×)    */
/* -------------------------------------------------------------------------- */
export function buildCover({ width, height, orientation }) {
  const isVertical = orientation === 'vertical'
  const iconBox = isVertical ? 148 : 188
  const iconSvgSize = isVertical ? 88 : 112
  const titleSize = isVertical ? 76 : 96
  const subSize = isVertical ? 24 : 30
  const pillGap = isVertical ? 10 : 14

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <title>MarkerOn Brand Cover (${orientation})</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: ${width}px; height: ${height}px; overflow: hidden;
      background: #080d18; color: #f8fafc;
      font-family: 'Segoe UI Variable Display', 'Segoe UI', 'PingFang SC', 'Microsoft YaHei UI', sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .cover {
      position: relative; width: ${width}px; height: ${height}px;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      text-align: center; padding: ${isVertical ? '64px 48px' : '84px'};
      background:
        radial-gradient(${isVertical ? '620px 560px' : '820px 680px'} at 50% 38%, rgba(59, 100, 252, 0.28), transparent 68%),
        radial-gradient(520px 420px at 84% 86%, rgba(88, 86, 214, 0.16), transparent 65%),
        radial-gradient(480px 380px at 14% 16%, rgba(0, 122, 255, 0.14), transparent 62%),
        linear-gradient(160deg, #070b15 0%, #0d1528 52%, #080e1c 100%);
    }
    .cover::before {
      content: ''; position: absolute; inset: 0;
      background-image: radial-gradient(rgba(148, 163, 184, 0.14) 1px, transparent 1px);
      background-size: 28px 28px;
      mask-image: radial-gradient(circle at 50% 48%, #000 30%, transparent 86%);
    }
    .decor { position: absolute; inset: 0; pointer-events: none; }
    .center { position: relative; z-index: 2; display: flex; flex-direction: column; align-items: center; gap: ${isVertical ? '26px' : '30px'}; }
    .badge {
      width: ${iconBox}px; height: ${iconBox}px; border-radius: ${isVertical ? 36 : 44}px;
      background: linear-gradient(145deg, rgba(59, 100, 252, 0.28) 0%, rgba(18, 28, 52, 0.92) 100%);
      border: 1.5px solid rgba(110, 143, 255, 0.45);
      box-shadow: 0 28px 70px -12px rgba(59, 100, 252, 0.52), inset 0 1.5px 0 rgba(255, 255, 255, 0.24);
      display: flex; align-items: center; justify-content: center;
    }
    h1 { font-size: ${titleSize}px; font-weight: 800; letter-spacing: -0.03em; line-height: 1; }
    .sub { font-size: ${subSize}px; color: #94a3b8; font-weight: 460; letter-spacing: 0.02em; }
    .pills {
      display: ${isVertical ? 'grid; grid-template-columns: repeat(2, auto);' : 'flex; flex-wrap: wrap;'}
      justify-content: center; gap: ${pillGap}px; max-width: ${isVertical ? '520px' : '760px'}; margin-top: 6px;
    }
    .pill {
      display: inline-flex; align-items: center; gap: 8px;
      padding: ${isVertical ? '9px 16px' : '11px 20px'}; border-radius: 999px;
      background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.1);
      color: #dbe4f3; font-size: ${isVertical ? 16 : 18}px; font-weight: 560;
    }
    .pill i { width: 8px; height: 8px; border-radius: 50%; display: block; }
    .foot {
      position: absolute; bottom: ${isVertical ? 40 : 44}px; z-index: 2;
      font-size: ${isVertical ? 15 : 17}px; color: rgba(148, 163, 184, 0.58); letter-spacing: 0.06em;
    }
  </style>
</head>
<body>
  <div class="cover">
    <svg class="decor" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
      <!-- Subtle authentic annotation strokes in corners -->
      <path d="M ${width * 0.08} ${height * 0.14} Q ${width * 0.15} ${height * 0.09}, ${width * 0.22} ${height * 0.14} T ${width * 0.34} ${height * 0.13}" fill="none" stroke="#FF3B30" stroke-width="3" stroke-linecap="round" opacity="0.28"/>
      <rect x="${width * 0.72}" y="${height * 0.13}" width="${width * 0.18}" height="${height * 0.08}" rx="10" fill="none" stroke="#007AFF" stroke-width="2.5" stroke-dasharray="10 8" opacity="0.28"/>
      <ellipse cx="${width * 0.82}" cy="${height * 0.84}" rx="${width * 0.09}" ry="${height * 0.055}" fill="none" stroke="#34C759" stroke-width="2.5" opacity="0.25"/>
      <rect x="${width * 0.09}" y="${height * 0.82}" width="${width * 0.16}" height="14" rx="7" fill="#FFCC02" opacity="0.22"/>
    </svg>

    <div class="center">
      <div class="badge">${brandSvg('#5c82ff', iconSvgSize)}</div>
      <h1>MarkerOn</h1>
      <div class="sub">轻量级屏幕标注 · 截图贴图 · 屏幕放大</div>
      <div class="pills">
        <span class="pill"><i style="background:#FF3B30"></i>11 种标注工具</span>
        <span class="pill"><i style="background:#FFCC02"></i>截图与贴图</span>
        <span class="pill"><i style="background:#007AFF"></i>8× 屏幕放大</span>
        <span class="pill"><i style="background:#34C759"></i>点击穿透</span>
      </div>
    </div>
    <div class="foot">Windows · macOS · Free &amp; Open Source</div>
  </div>
</body>
</html>
`
}
