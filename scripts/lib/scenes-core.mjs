/**
 * Core marketing scenes (0–5) in both Chinese (zh-CN) and English (en).
 * Designed at 1920×1080 and exported at 2880×1620 (1.5×).
 */
import { brandSvg, wrapScene } from './scenes-shared.mjs'

/* -------------------------------------------------------------------------- */
/* Scene 0: Hero                                                              */
/* -------------------------------------------------------------------------- */
export function buildScene0(locale) {
  const zh = locale === 'zh-CN'
  const panelCompactImg = zh ? './panel-compact-zh.png' : './panel-compact-en.png'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 轻量级屏幕标注工具',
        tagline: '按下快捷键，随时在桌面标注、截图贴图与屏幕放大 —— 轻量开源，即开即用',
        pills: [
          ['#FF3B30', '11 种标注工具'],
          ['#FFCC02', '截图与贴图'],
          ['#007AFF', '8× 屏幕放大'],
          ['#34C759', '点击穿透'],
          ['#5856D6', '白板 / 黑板'],
        ],
        launchHint: '开始标注',
        winTitle: '产品增长仪表盘 — Chrome',
        url: 'analytics.markeron.cn/overview',
        m1: '活跃用户',
        m2: '日均会话',
        m3: '转化率',
        chartTitle: '周活跃趋势',
        callout: '重点提升指标',
        maskNote: '隐私打码',
        panelCap: '独立浮动工具栏 · 紧凑默认态',
        quickPin: '截图 / 贴图',
        quickZoom: '屏幕放大',
        quickThrough: '点击穿透',
      }
    : {
        docTitle: 'MarkerOn — Lightweight Screen Annotation Tool',
        tagline: 'Press a hotkey to annotate anywhere, capture & pin screenshots, and magnify the screen up to 8×',
        pills: [
          ['#FF3B30', '11 Annotation Tools'],
          ['#FFCC02', 'Screenshot & Pin'],
          ['#007AFF', '8× Screen Zoom'],
          ['#34C759', 'Click-Through'],
          ['#5856D6', 'Whiteboard'],
        ],
        launchHint: 'Start annotating',
        winTitle: 'Product Analytics — Chrome',
        url: 'analytics.markeron.cn/overview',
        m1: 'Active Users',
        m2: 'Daily Sessions',
        m3: 'Conversion',
        chartTitle: 'Weekly Growth Trend',
        callout: 'Key focus metric',
        maskNote: 'Mosaic mask',
        panelCap: 'Independent Floating Toolbar · Compact',
        quickPin: 'Capture / Pin',
        quickZoom: 'Screen zoom',
        quickThrough: 'Click-through',
      }

  const extraCss = `
    .hero-stage { padding: 34px 88px 66px; gap: 46px; align-items: center; justify-content: center; }
    .hero-top { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 32px; }
    .app-badge {
      width: 72px; height: 72px; border-radius: 20px;
      background: linear-gradient(145deg, #4b74ff 0%, #2648d4 100%);
      border: 1px solid rgba(164, 190, 255, 0.55);
      box-shadow: 0 18px 46px -8px rgba(59, 100, 252, 0.72), inset 0 1.5px 0 rgba(255, 255, 255, 0.35);
      display: flex; align-items: center; justify-content: center;
    }
    .wordmark {
      font-size: 76px; font-weight: 820; letter-spacing: -0.032em; line-height: 1.02;
      text-shadow: 0 10px 36px rgba(0, 0, 0, 0.45);
    }
    .hero-sub { font-size: 20px; color: #a5b6d4; max-width: 960px; font-weight: 420; }
    .pill-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: center; margin-top: 2px; }
    .pill {
      display: inline-flex; align-items: center; gap: 8px; padding: 7px 16px;
      border-radius: 999px; background: rgba(18, 28, 52, 0.72);
      border: 1px solid rgba(255, 255, 255, 0.11); color: #e2eaf8; font-size: 14px; font-weight: 560;
      backdrop-filter: blur(12px);
    }
    .pill i { width: 8px; height: 8px; border-radius: 50%; display: block; }
    .hotkey-bar {
      display: inline-flex; align-items: center; gap: 8px;
      padding: 5px 15px; border-radius: 10px;
      background: rgba(59, 100, 252, 0.13); border: 1px solid rgba(118, 152, 255, 0.28);
      color: #b4c8ee; font-size: 13.5px;
    }

    /* Editorial 3D layered showcase — zero overlap with core dashboard or real toolbar */
    .showcase {
      position: relative; width: 100%; max-width: 1460px;
      display: grid; grid-template-columns: 1fr 376px; gap: 44px; align-items: center;
      padding-top: 6px;
    }
    .mock-wrap {
      position: relative;
      transform: rotate(-1.1deg);
      filter: drop-shadow(0 38px 72px rgba(0, 0, 0, 0.62));
    }
    .dash-body { padding: 24px 26px 26px; background: #f8fafc; position: relative; }
    .kpi-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 15px; margin-bottom: 16px; }
    .kpi {
      position: relative; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 18px;
      box-shadow: 0 2px 6px rgba(15, 23, 42, 0.04);
    }
    .kpi-label { font-size: 13px; color: #64748b; font-weight: 550; }
    .kpi-val { font-size: 31px; font-weight: 760; color: #0f172a; margin-top: 5px; letter-spacing: -0.02em; }
    .kpi-val.green { color: #16a34a; display: inline-block; position: relative; }
    .kpi-circle { position: relative; display: inline-block; padding: 0 14px; margin: 0 -14px; }
    .kpi-circle::after {
      content: ''; position: absolute; inset: -6px -8px;
      border: 3.5px solid #ff3b30; border-radius: 50%; transform: rotate(-3deg);
      pointer-events: none;
    }
    .kpi-callout {
      position: absolute; left: 50%; top: calc(100% + 12px); transform: translateX(-50%);
      display: flex; flex-direction: column; align-items: center; gap: 2px;
      white-space: nowrap; z-index: 6; pointer-events: none;
    }
    .kpi-callout span { color: #007aff; font-size: 16px; font-weight: 760; }
    .kpi-delta { font-size: 13px; color: #16a34a; margin-top: 4px; font-weight: 600; }
    .chart-card {
      background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 20px;
      height: 214px; position: relative;
    }
    .chart-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; }
    .chart-title { font-size: 14px; font-weight: 650; color: #334155; }
    .user-chip {
      display: inline-flex; align-items: center; gap: 8px;
      font-size: 12px; color: #475569; background: #f1f5f9; padding: 4px 10px; border-radius: 6px;
      font-family: var(--font-mono);
    }
    .chart-peak-box {
      position: absolute; right: 38px; bottom: 22px; width: 256px; height: 112px; border-radius: 8px;
      background: rgba(52, 199, 89, 0.11); border: 2.8px dashed #34c759; pointer-events: none;
    }

    /* Sculpted floating glass accent badge at bottom-left edge */
    .float-zoom-card {
      position: absolute; left: -34px; bottom: -26px; z-index: 8;
      width: 244px; padding: 14px 16px; border-radius: 16px;
      background: rgba(16, 23, 42, 0.92); backdrop-filter: blur(20px);
      border: 1.5px solid rgba(110, 143, 255, 0.42);
      box-shadow: 0 22px 48px rgba(0, 0, 0, 0.68), 0 0 28px rgba(59, 100, 252, 0.25);
      transform: rotate(-2.5deg);
    }
    .fz-head { display: flex; align-items: center; justify-content: space-between; font-size: 12px; color: #93b0ff; font-weight: 700; margin-bottom: 8px; }
    .fz-body { display: flex; align-items: center; justify-content: space-between; }
    .fz-val { font-size: 24px; font-weight: 800; color: #f8fafc; font-family: var(--font-mono); }
    .fz-sub { font-size: 12px; color: #94a3b8; }

    .panel-col {
      display: flex; flex-direction: column; align-items: center; gap: 16px;
      transform: rotate(1.4deg);
    }
    .panel-frame {
      position: relative; padding: 12px; border-radius: 24px;
      background: radial-gradient(circle at 50% 0%, rgba(59, 100, 252, 0.34), rgba(14, 22, 42, 0.78) 72%);
      border: 1px solid rgba(124, 158, 255, 0.38);
      box-shadow: 0 34px 76px -14px rgba(0, 0, 0, 0.85), 0 0 44px rgba(59, 100, 252, 0.22);
      display: flex; flex-direction: column; align-items: center; gap: 10px;
    }
    .panel-frame img { width: 344px; height: auto; display: block; border-radius: 14px; }
    .panel-cap { font-size: 12px; color: #9cb0d1; letter-spacing: 0.02em; }
    .quick-strip { width: 368px; display: flex; flex-direction: column; gap: 9px; }
    .quick-chip {
      display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 15px;
      border-radius: 12px; background: rgba(16, 24, 44, 0.86); backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.1);
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.4);
    }
    .quick-chip span { font-size: 13px; color: #dbe4f3; font-weight: 560; }
    .quick-chip .keys { display: flex; align-items: center; gap: 4px; color: #64748b; font-size: 12px; }
  `

  const body = `
  <div class="stage hero-stage">
    <div class="hero-top">
      <div class="app-badge">${brandSvg('#ffffff', 42)}</div>
      <h1 class="wordmark">MarkerOn</h1>
      <p class="hero-sub">${t.tagline}</p>
      <div class="pill-row">
        ${t.pills.map(([c, label]) => `<span class="pill"><i style="background:${c}"></i>${label}</span>`).join('')}
      </div>
      <div class="hotkey-bar">
        <kbd class="sm">Ctrl</kbd>+<kbd class="sm">Shift</kbd>+<kbd class="sm accent">D</kbd>
        <span style="margin-left:4px">${t.launchHint}</span>
      </div>
    </div>

    <div class="showcase">
      <div class="mock-wrap">
        <div class="app-window">
          <div class="app-chrome">
            <div class="win-dots"><i></i><i></i><i></i></div>
            <span>${t.winTitle}</span>
            <span class="app-url">${t.url}</span>
          </div>
          <div class="dash-body">
            <div class="kpi-grid">
              <div class="kpi">
                <span class="stamp-dot" style="top:-12px;left:-12px;background:#FF3B30">1</span>
                <div class="kpi-label">${t.m1}</div>
                <div class="kpi-val"><span class="hl-yellow">12,847</span></div>
                <div class="kpi-delta">↑ 12.5%</div>
              </div>
              <div class="kpi">
                <div class="kpi-label">${t.m2}</div>
                <div class="kpi-val">3,621</div>
                <div class="kpi-delta">↑ 8.3%</div>
              </div>
              <div class="kpi">
                <div class="kpi-label">${t.m3}</div>
                <div class="kpi-val green">
                  <span class="kpi-circle">18.5%</span>
                  <div class="kpi-callout">
                    <svg width="20" height="40" viewBox="0 0 20 40"><line x1="10" y1="38" x2="10" y2="10" stroke="#007AFF" stroke-width="3.2" stroke-linecap="round"/><polygon points="10,2 3,14 17,14" fill="#007AFF"/></svg>
                    <span>${t.callout}</span>
                  </div>
                </div>
                <div class="kpi-delta">↑ 2.1%</div>
              </div>
            </div>
            <div class="chart-card">
              <div class="chart-head">
                <span class="chart-title">${t.chartTitle}</span>
                <span class="user-chip">ID: <span class="mosaic-inline" style="width:116px;height:18px"></span></span>
              </div>
              <svg viewBox="0 0 980 152" width="100%" height="152">
                <defs>
                  <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="#3b64fc" stop-opacity="0.22"/>
                    <stop offset="100%" stop-color="#3b64fc" stop-opacity="0.0"/>
                  </linearGradient>
                </defs>
                <g stroke="#e2e8f0" stroke-width="1">
                  <line x1="0" y1="28" x2="980" y2="28"/>
                  <line x1="0" y1="78" x2="980" y2="78"/>
                  <line x1="0" y1="128" x2="980" y2="128"/>
                </g>
                <path d="M 10 124 C 140 116, 240 104, 360 96 C 480 88, 560 78, 680 56 C 790 36, 880 24, 965 15 L 965 144 L 10 144 Z" fill="url(#areaGrad)"/>
                <path d="M 10 124 C 140 116, 240 104, 360 96 C 480 88, 560 78, 680 56 C 790 36, 880 24, 965 15" fill="none" stroke="#3b64fc" stroke-width="3.2" stroke-linecap="round"/>
                <path d="M 10 134 C 160 130, 280 120, 410 110 C 530 100, 630 86, 760 70 C 850 60, 910 52, 965 44" fill="none" stroke="#34c759" stroke-width="2.6" stroke-linecap="round" opacity="0.85"/>
              </svg>
              <div class="chart-peak-box"></div>
            </div>
          </div>
        </div>

        <!-- Sculpted floating 8× Zoom accent badge -->
        <div class="float-zoom-card">
          <div class="fz-head"><span>${zh ? '屏幕放大' : 'SCREEN ZOOM'}</span><kbd class="sm accent">Alt+Shift+Z</kbd></div>
          <div class="fz-body">
            <div><div class="fz-val">1×–8×</div><div class="fz-sub">${zh ? '冻结缩放并标注' : 'Magnify & annotate'}</div></div>
            <svg width="42" height="42" viewBox="0 0 42 42"><circle cx="18" cy="18" r="12" fill="rgba(59,100,252,0.22)" stroke="#6e92ff" stroke-width="2.4"/><line x1="27" y1="27" x2="36" y2="36" stroke="#6e92ff" stroke-width="3" stroke-linecap="round"/><line x1="13" y1="18" x2="23" y2="18" stroke="#fff" stroke-width="2" stroke-linecap="round"/><line x1="18" y1="13" x2="18" y2="23" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>
          </div>
        </div>
      </div>

      <div class="panel-col">
        <div class="panel-frame">
          <img src="${panelCompactImg}" alt="MarkerOn Floating Toolbar" />
          <div class="panel-cap">${t.panelCap}</div>
        </div>
        <div class="quick-strip">
          <div class="quick-chip">
            <span>${t.quickPin}</span>
            <div class="keys"><kbd class="sm">Alt</kbd>+<kbd class="sm accent">S</kbd> / <kbd class="sm accent">D</kbd></div>
          </div>
          <div class="quick-chip">
            <span>${t.quickThrough}</span>
            <div class="keys"><kbd class="sm">X</kbd> / <kbd class="sm">Ctrl</kbd>+<kbd class="sm">Shift</kbd>+<kbd class="sm accent">X</kbd></div>
          </div>
        </div>
      </div>
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body, ambientDecor: true })
}

/* -------------------------------------------------------------------------- */
/* Scene 1: Desktop Annotation Scenario                                       */
/* -------------------------------------------------------------------------- */
export function buildScene1(locale) {
  const zh = locale === 'zh-CN'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 桌面标注场景',
        eyebrow: 'LIVE DESKTOP ANNOTATION',
        title: '在任意窗口上方，直接圈点批注',
        subtitle: '覆盖演示文稿、浏览器与代码编辑器，标注层始终置顶，按 X 一键穿透操作下层应用',
        pptWin: '季度复盘.pptx — 演示文稿',
        pptHead: 'Q4 季度业务总结',
        pptSub: '核心指标与下一阶段重点',
        b1: '营收同比增长 32%，超出目标 8 个百分点',
        b2: '新增企业客户 156 家，续费率 94%',
        b3: '产品 NPS 评分提升至 72 分',
        b4: '团队规模扩展至 48 人',
        note1: '核心亮点!',
        dashWin: '数据仪表盘 — Chrome',
        dashUrl: 'dashboard.example.com/analytics',
        k1: '总用户',
        k2: '日活跃',
        k3: '转化率',
        trend: '用户增长趋势',
        arrowLabel: '关键数据对比',
        trendLabel: '增长趋势明显',
        activeTool: '画笔 · Ctrl+Shift+X 穿透',
      }
    : {
        docTitle: 'MarkerOn — Desktop Annotation',
        eyebrow: 'LIVE DESKTOP ANNOTATION',
        title: 'Annotate directly over any window',
        subtitle: 'Draw across slides, browsers, and editors — press X anytime to click through to apps below',
        pptWin: 'Quarterly-Review.pptx — Slides',
        pptHead: 'Q4 Business Summary',
        pptSub: 'Key metrics and next-quarter priorities',
        b1: 'Revenue grew 32% YoY, 8 pts above target',
        b2: '156 new enterprise accounts, 94% retention',
        b3: 'Product NPS rose from 61 to 72',
        b4: 'Team expanded to 48 members',
        note1: 'Key highlight!',
        dashWin: 'Analytics Dashboard — Chrome',
        dashUrl: 'dashboard.example.com/analytics',
        k1: 'Total Users',
        k2: 'Daily Active',
        k3: 'Conversion',
        trend: 'User Growth Trend',
        arrowLabel: 'Compare conversion',
        trendLabel: 'Clear inflection',
        activeTool: 'Pen · Press X to click through',
      }

  const extraCss = `
    .s1-stage { padding: 38px 84px 68px; justify-content: center; gap: 48px; }
    .workspace {
      position: relative; width: 1620px; height: 670px; margin: 0 auto;
    }
    .win-ppt {
      position: absolute; left: 20px; top: 14px; width: 850px; height: 548px; z-index: 1;
    }
    .ppt-body { padding: 48px 54px; background: #ffffff; height: calc(100% - 40px); }
    .ppt-title-row { display: flex; align-items: center; gap: 18px; flex-wrap: nowrap; }
    .ppt-title-box {
      position: relative; display: inline-block; padding: 8px 18px; margin: -8px -18px;
      border: 3.5px solid #ff3b30; border-radius: 10px;
      font-size: 38px; font-weight: 800; color: #0f172a; letter-spacing: -0.02em; line-height: 1.15;
    }
    .ppt-callout {
      font-size: 24px; font-weight: 800; color: #ff3b30; white-space: nowrap; margin-left: 16px;
    }
    .ppt-sub { font-size: 16px; color: #64748b; margin-top: 16px; margin-bottom: 34px; }
    .ppt-list { list-style: none; display: flex; flex-direction: column; gap: 24px; }
    .ppt-list li { font-size: 20px; color: #1e293b; display: flex; align-items: center; gap: 12px; font-weight: 500; }
    .ppt-list li::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: #3b64fc; flex-shrink: 0; }

    .win-dash {
      position: absolute; right: 20px; top: 112px; width: 920px; height: 526px; z-index: 2;
    }
    .dash-body { padding: 26px 28px; background: #f8fafc; height: calc(100% - 40px); }
    .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 18px; }
    .kpi {
      position: relative; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px 18px;
    }
    .kpi.kpi-dashed {
      border: 3px dashed #34c759; background: rgba(52, 199, 89, 0.08);
    }
    .kpi-l { font-size: 13px; color: #64748b; }
    .kpi-v { font-size: 30px; font-weight: 760; color: #0f172a; margin-top: 4px; }
    .kpi-v.g { color: #16a34a; }
    .kpi-d { font-size: 12px; color: #16a34a; margin-top: 4px; font-weight: 600; }
    .chart-box {
      position: relative; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px 20px; height: 280px;
    }
    .chart-t { font-size: 14px; font-weight: 650; color: #334155; margin-bottom: 10px; }

    .overlay-svg { position: absolute; inset: 0; width: 1620px; height: 700px; z-index: 5; pointer-events: none; }
    .tool-pill {
      position: absolute; left: 50%; bottom: 0; transform: translateX(-50%); z-index: 6;
      display: inline-flex; align-items: center; gap: 10px; padding: 10px 20px;
      border-radius: 999px; background: rgba(18, 24, 38, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.14); color: #e2e8f0; font-size: 14px; font-weight: 560;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    }
    .tool-dot { width: 9px; height: 9px; border-radius: 50%; background: #ff3b30; box-shadow: 0 0 10px #ff3b30; }
  `

  const body = `
  <div class="stage s1-stage">
    <div class="header" style="margin-bottom:0">
      <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
      <h1 class="title" style="font-size:48px">${t.title}</h1>
      <p class="subtitle">${t.subtitle}</p>
    </div>
    <div class="workspace">
      <div class="app-window win-ppt">
        <div class="app-chrome"><div class="win-dots"><i></i><i></i><i></i></div><span>${t.pptWin}</span></div>
        <div class="ppt-body">
          <div class="ppt-title-row">
            <span class="ppt-title-box">
              <span class="stamp-dot" style="top:-15px;left:-15px;background:#FF3B30">1</span>
              ${t.pptHead}
            </span>
            <span class="ppt-callout">${t.note1}</span>
          </div>
          <div class="ppt-sub">${t.pptSub}</div>
          <ul class="ppt-list">
            <li><span>${t.b1}</span></li>
            <li><span class="hl-yellow">${t.b2}</span></li>
            <li><span class="hl-orange">${t.b3}</span></li>
            <li><span>${t.b4}</span></li>
          </ul>
        </div>
      </div>

      <div class="app-window win-dash">
        <div class="app-chrome">
          <div class="win-dots"><i></i><i></i><i></i></div>
          <span>${t.dashWin}</span>
          <span class="app-url">${t.dashUrl}</span>
        </div>
        <div class="dash-body">
          <div class="kpis">
            <div class="kpi"><div class="kpi-l">${t.k1}</div><div class="kpi-v">12,847</div><div class="kpi-d">↑ 12.5%</div></div>
            <div class="kpi"><div class="kpi-l">${t.k2}</div><div class="kpi-v">3,621</div><div class="kpi-d">↑ 8.3%</div></div>
            <div class="kpi kpi-dashed">
              <span class="stamp-dot" style="top:-14px;left:-14px;background:#007AFF">2</span>
              <div class="kpi-l">${t.k3}</div><div class="kpi-v g">18.5%</div><div class="kpi-d">↑ 2.1%</div>
            </div>
          </div>
          <div class="chart-box">
            <div class="chart-t">${t.trend}</div>
            <svg viewBox="0 0 820 210" width="100%" height="210">
              <defs>
                <linearGradient id="s1g" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#007aff" stop-opacity="0.22"/>
                  <stop offset="100%" stop-color="#007aff" stop-opacity="0"/>
                </linearGradient>
              </defs>
              <line x1="0" y1="42" x2="820" y2="42" stroke="#e2e8f0"/>
              <line x1="0" y1="108" x2="820" y2="108" stroke="#e2e8f0"/>
              <line x1="0" y1="174" x2="820" y2="174" stroke="#e2e8f0"/>
              <path d="M 10 166 C 180 156, 320 134, 470 110 C 600 88, 710 58, 810 30 L 810 196 L 10 196 Z" fill="url(#s1g)"/>
              <path d="M 10 166 C 180 156, 320 134, 470 110 C 600 88, 710 58, 810 30" fill="none" stroke="#007aff" stroke-width="3.5" stroke-linecap="round"/>
              <!-- Red ellipse anchored right on the chart peak -->
              <ellipse cx="660" cy="82" rx="146" ry="44" fill="none" stroke="#FF3B30" stroke-width="3.4" transform="rotate(-11 660 82)"/>
              <text x="646" y="160" text-anchor="middle" fill="#16A34A" font-size="18" font-weight="750">${t.trendLabel}</text>
            </svg>
          </div>
        </div>
      </div>

      <!-- Curved blue arrow from clean dark space above Chrome to Conversion KPI -->
      <svg class="overlay-svg" viewBox="0 0 1620 700">
        <path d="M 1244 54 Q 1358 54, 1410 162" fill="none" stroke="#007AFF" stroke-width="3.4" stroke-linecap="round"/>
        <polygon points="1415,172 1400,161 1415,154" fill="#007AFF"/>
        <text x="1228" y="61" text-anchor="end" fill="#60A5FA" font-size="20" font-weight="700">${t.arrowLabel}</text>
      </svg>

      <div class="tool-pill"><span class="tool-dot"></span><span>${t.activeTool}</span></div>
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}

/* -------------------------------------------------------------------------- */
/* Scene 2: 11 Annotation Tools                                               */
/* -------------------------------------------------------------------------- */
export function buildScene2(locale) {
  const zh = locale === 'zh-CN'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 11 种专业标注工具',
        eyebrow: '11 PRECISION TOOLS',
        title: '11 种标注工具，覆盖讲解全场景',
        subtitle: '数字键 1–8 / T / N 瞬时切换绘制工具，V 键随时框选或套索批量精修',
        selectBadge: '选择与套索',
        selectDesc: '按 V 框选批量拖动、缩放与旋转；再按 V 切换自由套索；双击 V 或 Ctrl+A 全选',
        tools: [
          ['1', '画笔', '毛笔笔锋随速变化；停顿拉直', 'pen'],
          ['2', '荧光笔', '半透明等宽高亮，不遮挡文字', 'highlighter'],
          ['3', '箭头', '清晰指示方向；拖中点可弯曲', 'arrow'],
          ['4', '矩形', 'F 切换 5 档填充，M 马赛克打码', 'rect'],
          ['5', '椭圆', '支持虚线、半透明填充与马赛克', 'ellipse'],
          ['6', '直线', 'Alt 角度吸附；选中可弯成弧线', 'line'],
          ['7', '橡皮擦', '再按 7 切换轨迹擦除 / 对象擦除', 'eraser'],
          ['8', '激光笔', '拖尾 / 书写双模式；自动淡出', 'laser'],
          ['T', '文字', '9 级字号 + 自动反色描边', 'text'],
          ['N', '序号', '单击递增放置；数字 / 字母切换', 'stamp'],
        ],
        textSample1: '核心结论',
        textSample2: '支持多级字号与描边',
      }
    : {
        docTitle: 'MarkerOn — 11 Precision Annotation Tools',
        eyebrow: '11 PRECISION TOOLS',
        title: '11 annotation tools for every moment',
        subtitle: 'Switch instantly with 1–8, T, N — press V anytime for marquee or lasso batch editing',
        selectBadge: 'Select & Lasso',
        selectDesc: 'Press V for box marquee, drag/resize/rotate; press V again for free-form lasso; V×2 or Ctrl+A to select all',
        tools: [
          ['1', 'Pen', 'Velocity-sensitive brush taper; hold to straighten', 'pen'],
          ['2', 'Highlighter', 'Translucent highlight without hiding text', 'highlighter'],
          ['3', 'Arrow', 'Crisp pointers; drag midpoint to curve', 'arrow'],
          ['4', 'Rectangle', 'F for 5 fill steps, M for mosaic mask', 'rect'],
          ['5', 'Ellipse', 'Solid/dashed/dotted, fill & mosaic mask', 'ellipse'],
          ['6', 'Line', 'Alt angle snap; bend into arcs when selected', 'line'],
          ['7', 'Eraser', 'Press 7 again for stroke / object erase', 'eraser'],
          ['8', 'Laser', 'Trail or writing mode with smooth fade', 'laser'],
          ['T', 'Text', '9 font sizes + auto-contrast outline', 'text'],
          ['N', 'Stamp', 'Click to place 1, 2, 3 or A, B, C badges', 'stamp'],
        ],
        textSample1: 'Key Takeaway',
        textSample2: '9 sizes + crisp outline',
      }

  const svgs = {
    pen: `<svg viewBox="0 0 260 110" width="260" height="110">
      <path d="M 18 68 C 48 34, 82 34, 112 64 C 142 92, 176 86, 206 42 C 218 26, 232 22, 244 28" fill="none" stroke="#FF3B30" stroke-width="5" stroke-linecap="round"/>
      <path d="M 24 82 C 62 56, 98 92, 140 58 C 176 30, 212 68, 242 54" fill="none" stroke="#007AFF" stroke-width="3.2" stroke-linecap="round" opacity="0.9"/>
    </svg>`,
    highlighter: `<svg viewBox="0 0 260 110" width="260" height="110">
      <rect x="26" y="18" width="208" height="20" rx="5" fill="#FFCC02" opacity="0.45"/>
      <rect x="26" y="46" width="176" height="20" rx="5" fill="#34C759" opacity="0.42"/>
      <rect x="26" y="74" width="194" height="20" rx="5" fill="#FF3B30" opacity="0.38"/>
      <line x1="36" y1="28" x2="180" y2="28" stroke="#F8FAFC" stroke-width="2.5" stroke-linecap="round" opacity="0.82"/>
      <line x1="36" y1="56" x2="152" y2="56" stroke="#F8FAFC" stroke-width="2.5" stroke-linecap="round" opacity="0.82"/>
      <line x1="36" y1="84" x2="168" y2="84" stroke="#F8FAFC" stroke-width="2.5" stroke-linecap="round" opacity="0.82"/>
    </svg>`,
    arrow: `<svg viewBox="0 0 260 110" width="260" height="110">
      <path d="M 38 82 Q 128 24, 212 34" fill="none" stroke="#34C759" stroke-width="4" stroke-linecap="round"/>
      <polygon points="222,36 204,25 206,44" fill="#34C759"/>
      <line x1="214" y1="78" x2="54" y2="38" stroke="#FF3B30" stroke-width="3.5" stroke-linecap="round"/>
      <polygon points="44,35 63,31 58,48" fill="#FF3B30"/>
    </svg>`,
    rect: `<svg viewBox="0 0 260 110" width="260" height="110">
      <rect x="24" y="22" width="84" height="62" rx="6" fill="none" stroke="#FF3B30" stroke-width="3.2"/>
      <rect x="86" y="34" width="82" height="58" rx="6" fill="#007AFF" fill-opacity="0.28" stroke="#007AFF" stroke-width="2.6" stroke-dasharray="9 7" stroke-linecap="round"/>
      <g transform="translate(178, 22)">
        <rect x="0" y="0" width="58" height="58" rx="6" fill="#1e293b" stroke="rgba(255,255,255,0.22)" stroke-width="1.5"/>
        <rect x="6" y="6" width="15" height="15" fill="#64748b"/><rect x="21" y="6" width="15" height="15" fill="#94a3b8"/><rect x="36" y="6" width="16" height="15" fill="#475569"/>
        <rect x="6" y="21" width="15" height="15" fill="#94a3b8"/><rect x="21" y="21" width="15" height="15" fill="#475569"/><rect x="36" y="21" width="16" height="15" fill="#cbd5e1"/>
        <rect x="6" y="36" width="15" height="16" fill="#475569"/><rect x="21" y="36" width="15" height="16" fill="#cbd5e1"/><rect x="36" y="36" width="16" height="16" fill="#64748b"/>
      </g>
    </svg>`,
    ellipse: `<svg viewBox="0 0 260 110" width="260" height="110">
      <ellipse cx="78" cy="58" rx="52" ry="34" fill="none" stroke="#FF6B35" stroke-width="3.4"/>
      <ellipse cx="144" cy="50" rx="44" ry="38" fill="#5856D6" fill-opacity="0.26" stroke="#818CF8" stroke-width="2.8"/>
      <ellipse cx="204" cy="64" rx="34" ry="26" fill="none" stroke="#34C759" stroke-width="3" stroke-dasharray="8 6" stroke-linecap="round"/>
    </svg>`,
    line: `<svg viewBox="0 0 260 110" width="260" height="110">
      <line x1="28" y1="84" x2="232" y2="26" stroke="#007AFF" stroke-width="3.6" stroke-linecap="round"/>
      <line x1="28" y1="56" x2="232" y2="56" stroke="#FFCC02" stroke-width="3" stroke-linecap="round"/>
      <line x1="130" y1="16" x2="130" y2="96" stroke="#34C759" stroke-width="3" stroke-linecap="round"/>
      <circle cx="130" cy="56" r="5" fill="#FFFFFF" stroke="#007AFF" stroke-width="2"/>
    </svg>`,
    eraser: `<svg viewBox="0 0 260 110" width="260" height="110">
      <path d="M 28 74 Q 72 34, 118 66" fill="none" stroke="#FF3B30" stroke-width="4" stroke-linecap="round"/>
      <path d="M 142 64 Q 186 28, 232 62" fill="none" stroke="#64748B" stroke-width="3" stroke-dasharray="6 6" stroke-linecap="round"/>
      <circle cx="130" cy="65" r="14" fill="rgba(255,255,255,0.08)" stroke="#E2E8F0" stroke-width="2" stroke-dasharray="4 3"/>
    </svg>`,
    laser: `<svg viewBox="0 0 260 110" width="260" height="110">
      <defs>
        <linearGradient id="lz" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#FF3B30" stop-opacity="0"/>
          <stop offset="65%" stop-color="#FF3B30" stop-opacity="0.75"/>
          <stop offset="100%" stop-color="#FF6B5B" stop-opacity="1"/>
        </linearGradient>
      </defs>
      <path d="M 26 78 C 72 36, 118 82, 166 48 C 188 34, 204 44, 214 50" fill="none" stroke="url(#lz)" stroke-width="4.5" stroke-linecap="round"/>
      <circle cx="216" cy="50" r="14" fill="#FF3B30" opacity="0.22"/>
      <circle cx="216" cy="50" r="6" fill="#FF3B30" stroke="#FFFFFF" stroke-width="2"/>
    </svg>`,
    text: `<svg viewBox="0 0 260 110" width="260" height="110">
      <text x="130" y="54" text-anchor="middle" fill="#FF3B30" stroke="#FFFFFF" stroke-width="4" paint-order="stroke" font-size="30" font-weight="800">${t.textSample1}</text>
      <text x="130" y="84" text-anchor="middle" fill="#FFCC02" font-size="15" font-weight="650">${t.textSample2}</text>
    </svg>`,
    stamp: `<svg viewBox="0 0 260 110" width="260" height="110">
      <g transform="translate(66, 56)"><circle r="21" fill="#FF3B30" stroke="#FFF" stroke-width="3"/><text y="7" text-anchor="middle" fill="#FFF" font-size="19" font-weight="800">1</text></g>
      <g transform="translate(130, 56)"><circle r="21" fill="#007AFF" stroke="#FFF" stroke-width="3"/><text y="7" text-anchor="middle" fill="#FFF" font-size="19" font-weight="800">2</text></g>
      <g transform="translate(194, 56)"><circle r="21" fill="#34C759" stroke="#FFF" stroke-width="3"/><text y="7" text-anchor="middle" fill="#FFF" font-size="19" font-weight="800">A</text></g>
    </svg>`,
  }

  const extraCss = `
    .s2-stage { padding: 40px 80px 72px; }
    .select-bar {
      width: 100%; max-width: 1760px; margin: 0 auto 20px;
      padding: 16px 24px; border-radius: 16px;
      background: linear-gradient(90deg, rgba(59, 100, 252, 0.16) 0%, rgba(20, 29, 49, 0.85) 60%);
      border: 1px solid rgba(110, 143, 255, 0.28);
      display: flex; align-items: center; justify-content: space-between; gap: 20px;
    }
    .select-left { display: flex; align-items: center; gap: 14px; }
    .select-title { font-size: 18px; font-weight: 700; color: var(--ink); }
    .select-desc { font-size: 15px; color: var(--ink-2); }
    .tools-grid {
      flex: 1; width: 100%; max-width: 1760px; margin: 0 auto;
      display: grid; grid-template-columns: repeat(5, 1fr); grid-template-rows: repeat(2, 1fr);
      gap: 18px;
    }
    .tool-card {
      padding: 22px 22px 18px; display: flex; flex-direction: column; justify-content: space-between;
    }
    .tool-viz { display: flex; align-items: center; justify-content: center; flex: 1; margin-top: 8px; }
  `

  const body = `
  <div class="stage s2-stage">
    <div class="header" style="margin-bottom:30px;gap:20px">
      <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
      <h1 class="title" style="font-size:48px">${t.title}</h1>
      <p class="subtitle">${t.subtitle}</p>
    </div>

    <div class="select-bar">
      <div class="select-left">
        <kbd class="accent">V</kbd>
        <span class="select-title">${t.selectBadge}</span>
        <span style="color:rgba(255,255,255,0.18)">|</span>
        <span class="select-desc">${t.selectDesc}</span>
      </div>
      <svg viewBox="0 0 180 38" width="180" height="38" style="flex-shrink:0">
        <rect x="8" y="6" width="68" height="26" rx="4" fill="rgba(0,122,255,0.12)" stroke="#007AFF" stroke-width="1.8" stroke-dasharray="5 3"/>
        <rect x="4" y="2" width="7" height="7" fill="#FFF" stroke="#007AFF" stroke-width="1.5"/>
        <rect x="73" y="2" width="7" height="7" fill="#FFF" stroke="#007AFF" stroke-width="1.5"/>
        <rect x="4" y="29" width="7" height="7" fill="#FFF" stroke="#007AFF" stroke-width="1.5"/>
        <rect x="73" y="29" width="7" height="7" fill="#FFF" stroke="#007AFF" stroke-width="1.5"/>
        <path d="M 104 20 C 106 6, 134 4, 152 12 C 170 19, 166 34, 140 34 C 116 34, 102 30, 104 20 Z" fill="rgba(52,199,89,0.14)" stroke="#34C759" stroke-width="1.8" stroke-dasharray="5 3"/>
      </svg>
    </div>

    <div class="tools-grid">
      ${t.tools
        .map(
          ([key, name, desc, id]) => `
        <div class="card tool-card">
          <div class="card-head">
            <div>
              <div class="card-title">${name}</div>
              <div class="card-desc">${desc}</div>
            </div>
            <kbd>${key}</kbd>
          </div>
          <div class="tool-viz">${svgs[id]}</div>
        </div>`,
        )
        .join('')}
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}

/* -------------------------------------------------------------------------- */
/* Scene 3: Toolbar Panel (FIXED: Clean 2-Column Split, Zero Overlap!)        */
/* -------------------------------------------------------------------------- */
export function buildScene3(locale) {
  const zh = locale === 'zh-CN'
  const panelCompactImg = zh ? './panel-compact-zh.png' : './panel-compact-en.png'
  const panelExpandedImg = zh ? './panel-zh.png' : './panel-en.png'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 直观的工具面板',
        eyebrow: 'INDEPENDENT FLOATING TOOLBAR',
        title: '紧凑与展开，一栏掌控全部',
        subtitle: '独立浮动窗口随心拖放；默认紧凑条零干扰，点击「展开」即刻查看完整工具与快捷键提示',
        compactLabel: '默认 · 紧凑浮动条',
        expandedLabel: '展开 · 完整工具面板',
        features: [
          ['#FF3B30', '顶栏十项核心控制', '绘制 / 点击穿透一键切换，集成选择、撤销/重做、清空、白板、复制、图钉常驻与关闭'],
          ['#007AFF', '边框 / 填充双色目标 + 屏幕取色器', '支持拖动 8 色预设排序、右键自定义色板，边框与填充色可独立切换'],
          ['#34C759', '9 级几何等比线宽 + 一键屏幕放大', '1.15px → 9.2px 均匀步进，各工具独立记忆；左下角放大镜直达 8× 屏幕放大'],
          ['#5856D6', '自由折叠，不遮挡演示画面', '按 Space 随时呼出或隐藏，也可点图钉按钮常驻桌面任意角落'],
        ],
      }
    : {
        docTitle: 'MarkerOn — Floating Tool Panel',
        eyebrow: 'INDEPENDENT FLOATING TOOLBAR',
        title: 'Compact by default, expandable on demand',
        subtitle: 'Drag anywhere as an independent floating window — stay minimal or expand for full tool labels & hints',
        compactLabel: 'Default · Compact Bar',
        expandedLabel: 'Expanded · Full Panel',
        features: [
          ['#FF3B30', '10-action top control row', 'Switch Drawing / Click-Through, Select, Undo/Redo, Clear, Whiteboard, Copy, Pin & Close'],
          ['#007AFF', 'Stroke & fill color target + eyedropper', 'Drag to reorder 8 presets, right-click to customize, and sample any pixel on screen'],
          ['#34C759', '9-step width ladder + one-click zoom', '1.15px → 9.2px geometric steps remembered per tool, plus instant 8× screen magnifier'],
          ['#5856D6', 'Zero clutter over your presentation', 'Summon with Space or pin it above every window in compact or expanded layout'],
        ],
      }

  const extraCss = `
    .s3-stage { padding: 44px 96px 76px; justify-content: center; }
    .s3-grid {
      display: grid; grid-template-columns: 820px 1fr; gap: 72px; align-items: center;
      width: 100%; max-width: 1728px; margin: 0 auto;
    }
    .panel-stage {
      position: relative; height: 780px; border-radius: 28px; padding: 36px 40px;
      background:
        radial-gradient(560px 440px at 50% 48%, rgba(59, 100, 252, 0.22), transparent 72%),
        linear-gradient(180deg, rgba(20, 29, 49, 0.76), rgba(12, 18, 32, 0.88));
      border: 1px solid rgba(255, 255, 255, 0.09);
      display: grid; grid-template-columns: 1fr 1fr; gap: 28px; align-items: center;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 30px 70px -24px rgba(0, 0, 0, 0.72);
    }
    .panel-col-view {
      display: flex; flex-direction: column; align-items: center; gap: 16px;
    }
    .panel-tag {
      display: inline-flex; align-items: center; gap: 8px; padding: 6px 14px;
      border-radius: 999px; background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(110, 143, 255, 0.3); color: #c7d7ff; font-size: 13px; font-weight: 600;
    }
    .panel-tag i { width: 7px; height: 7px; border-radius: 50%; background: var(--brand-soft); display: block; }
    .panel-real {
      width: 348px; height: auto; border-radius: 18px;
      box-shadow: 0 32px 72px -16px rgba(0, 0, 0, 0.85), 0 0 0 1px rgba(255, 255, 255, 0.12);
    }

    .feat-list { display: flex; flex-direction: column; gap: 18px; margin-top: 30px; }
    .feat-item {
      display: flex; align-items: flex-start; gap: 18px; padding: 20px 22px;
      border-radius: 16px; background: rgba(20, 29, 49, 0.72);
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .feat-dot {
      width: 38px; height: 38px; border-radius: 11px; flex-shrink: 0;
      display: flex; align-items: center; justify-content: center;
      border: 1px solid rgba(255, 255, 255, 0.12);
    }
    .feat-dot i { width: 12px; height: 12px; border-radius: 50%; display: block; }
    .feat-t { font-size: 19px; font-weight: 680; color: var(--ink); }
    .feat-d { margin-top: 5px; font-size: 15px; line-height: 1.5; color: var(--muted); }
  `

  const body = `
  <div class="stage s3-stage">
    <div class="s3-grid">
      <div class="panel-stage">
        <div class="panel-col-view">
          <div class="panel-tag"><i></i>${t.compactLabel}</div>
          <img class="panel-real" src="${panelCompactImg}" alt="MarkerOn Compact Toolbar" />
        </div>
        <div class="panel-col-view">
          <div class="panel-tag"><i style="background:#34c759"></i>${t.expandedLabel}</div>
          <img class="panel-real" src="${panelExpandedImg}" alt="MarkerOn Expanded Toolbar" />
        </div>
      </div>

      <div>
        <div class="header left">
          <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
          <h1 class="title" style="font-size:48px">${t.title}</h1>
          <p class="subtitle">${t.subtitle}</p>
        </div>
        <div class="feat-list">
          ${t.features
            .map(
              ([color, title, desc]) => `
            <div class="feat-item">
              <div class="feat-dot" style="background:${color}1f"><i style="background:${color};box-shadow:0 0 12px ${color}"></i></div>
              <div>
                <div class="feat-t">${title}</div>
                <div class="feat-d">${desc}</div>
              </div>
            </div>`,
            )
            .join('')}
        </div>
      </div>
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}

/* -------------------------------------------------------------------------- */
/* Scene 4: Complete Shortcuts Reference (v2.59.0)                            */
/* -------------------------------------------------------------------------- */
export function buildScene4(locale) {
  const zh = locale === 'zh-CN'
  const k = (text, cls = 'sm') => `<kbd class="${cls}">${text}</kbd>`
  const t = zh
    ? {
        docTitle: 'MarkerOn — 快捷键一览',
        eyebrow: 'KEYBOARD-FIRST WORKFLOW',
        title: '全键盘操控，效率翻倍',
        subtitle: 'macOS 上 Ctrl 对应 ⌘ Command，Alt 对应 ⌥ Option',
        g1: '全局快捷键',
        g1Rows: [
          [`${k('Ctrl')}+${k('Shift')}+${k('D', 'sm accent')}`, '开启 / 退出标注模式'],
          [`${k('Ctrl')}+${k('Shift')}+${k('X')}`, '切换点击穿透模式'],
          [`${k('Ctrl')}+${k('Shift')}+${k('C')}`, '清除所有标注（可撤销）'],
          [`${k('Alt')}+${k('S', 'sm accent')}`, '区域截图（支持标注与贴图）'],
          [`${k('Alt')}+${k('D', 'sm accent')}`, '贴图（剪贴板图片置顶）'],
          [`${k('Alt')}+${k('Shift')}+${k('Z', 'sm accent')}`, '屏幕放大（1–8× 平移与标注）'],
        ],
        g2: '颜色、填充与线型',
        g2Rows: [
          [`${k('Q')} / ${k('E')}`, '上一个 / 下一个颜色'],
          [`${k('D')} / ${k('Shift')}+${k('D')}`, '实线 → 虚线 → 点线'],
          [`${k('F')} / ${k('Shift')}+${k('F')}`, '边框 → 25% → 50% → 75% → 实色'],
          [`${k('M')} / ${k('B')}`, '马赛克打码 / 填充边框开关'],
          [`${k('按住右键')}`, '临时橡皮擦，松开恢复'],
        ],
        g3: '11 种工具切换',
        g3Rows: [
          [`${k('V', 'sm accent')}`, '选择（再按切套索，双击全选）'],
          [`${k('1')}`, '画笔 — 笔锋自由绘制'],
          [`${k('2')}`, '荧光笔 — 半透明高亮'],
          [`${k('3')}`, '箭头 — 指示线 / 可弯曲'],
          [`${k('4')}`, '矩形 — 边框 / 填充 / 马赛克'],
          [`${k('5')}`, '椭圆 — 边框 / 填充 / 马赛克'],
          [`${k('6')}`, '直线 — 精确线段'],
          [`${k('7')}`, '橡皮擦 — 再按切轨迹 / 对象'],
          [`${k('8')}`, '激光笔 — 拖尾 / 书写淡出'],
          [`${k('T')}`, '文字 — 双击放置与编辑'],
          [`${k('N')}`, '序号 — 数字 / 字母递增'],
        ],
        g4: '常用操作',
        g4Rows: [
          [`${k('Space')}`, '呼出 / 隐藏工具栏'],
          [`${k('X')} / ${k('`')}`, '绘制中切换点击穿透'],
          [`${k('W')}`, '切换白板 / 黑板模式'],
          [`${k('Ctrl')}+${k('Z')} / ${k('Y')}`, '撤销 / 重做'],
          [`${k('Ctrl')}+${k('C')} / ${k('V')}`, '复制画面或选区 / 粘贴'],
          [`${k('Ctrl')}+${k('滚轮')}`, '调整当前工具线宽'],
          [`${k('Esc')}`, '取消选中 / 退出标注'],
        ],
        g5: '修饰键快速绘制',
        g5Rows: [
          [`${k('Alt')}+拖动`, '精确直线（角度吸附）'],
          [`${k('Ctrl')}+拖动`, '矩形（+Alt 正方形）'],
          [`${k('Shift')}+拖动`, '椭圆（+Alt 正圆）'],
          [`${k('Ctrl')}+${k('Shift')}+拖动`, '快速绘制箭头'],
        ],
        stripZoom: '屏幕放大：滚轮 / ↑↓ 缩放 1–8× · 移动平移 · 左键冻结标注 · Esc 返回平移 / 退出',
        stripPin: '贴图窗口：滚轮缩放 · Ctrl+滚轮 透明度 · L 锁定位置 · Ctrl+0 重置 · 双击 / Esc 关闭',
      }
    : {
        docTitle: 'MarkerOn — Keyboard Shortcuts',
        eyebrow: 'KEYBOARD-FIRST WORKFLOW',
        title: 'Every action at your fingertips',
        subtitle: 'On macOS, use ⌘ Command for Ctrl and ⌥ Option for Alt',
        g1: 'Global Shortcuts',
        g1Rows: [
          [`${k('Ctrl')}+${k('Shift')}+${k('D', 'sm accent')}`, 'Toggle annotation mode'],
          [`${k('Ctrl')}+${k('Shift')}+${k('X')}`, 'Toggle click-through mode'],
          [`${k('Ctrl')}+${k('Shift')}+${k('C')}`, 'Clear all annotations'],
          [`${k('Alt')}+${k('S', 'sm accent')}`, 'Screenshot region & annotate'],
          [`${k('Alt')}+${k('D', 'sm accent')}`, 'Pin clipboard image'],
          [`${k('Alt')}+${k('Shift')}+${k('Z', 'sm accent')}`, 'Screen zoom (1–8×)'],
        ],
        g2: 'Color, Fill & Style',
        g2Rows: [
          [`${k('Q')} / ${k('E')}`, 'Previous / next color'],
          [`${k('D')} / ${k('Shift')}+${k('D')}`, 'Solid → dashed → dotted'],
          [`${k('F')} / ${k('Shift')}+${k('F')}`, 'Outline → 25/50/75% → solid'],
          [`${k('M')} / ${k('B')}`, 'Mosaic mask / fill border'],
          [`${k('Hold Right-Click')}`, 'Temporary eraser'],
        ],
        g3: '11 Tools',
        g3Rows: [
          [`${k('V', 'sm accent')}`, 'Select (again: lasso, ×2: all)'],
          [`${k('1')}`, 'Pen — brush freehand'],
          [`${k('2')}`, 'Highlighter — translucent'],
          [`${k('3')}`, 'Arrow — bendable pointer'],
          [`${k('4')}`, 'Rectangle — outline/fill/mosaic'],
          [`${k('5')}`, 'Ellipse — outline/fill/mosaic'],
          [`${k('6')}`, 'Line — straight segment'],
          [`${k('7')}`, 'Eraser — stroke / object'],
          [`${k('8')}`, 'Laser — trail / writing fade'],
          [`${k('T')}`, 'Text — double-click to edit'],
          [`${k('N')}`, 'Stamp — numbered / lettered'],
        ],
        g4: 'Common Actions',
        g4Rows: [
          [`${k('Space')}`, 'Toggle floating toolbar'],
          [`${k('X')} / ${k('`')}`, 'Click-through while drawing'],
          [`${k('W')}`, 'Toggle whiteboard mode'],
          [`${k('Ctrl')}+${k('Z')} / ${k('Y')}`, 'Undo / Redo'],
          [`${k('Ctrl')}+${k('C')} / ${k('V')}`, 'Copy screen/selection / Paste'],
          [`${k('Ctrl')}+${k('Scroll')}`, 'Adjust stroke width'],
          [`${k('Esc')}`, 'Clear selection / Exit'],
        ],
        g5: 'Modifier Drawing',
        g5Rows: [
          [`${k('Alt')}+Drag`, 'Straight line (angle snap)'],
          [`${k('Ctrl')}+Drag`, 'Rectangle (+Alt: square)'],
          [`${k('Shift')}+Drag`, 'Ellipse (+Alt: circle)'],
          [`${k('Ctrl')}+${k('Shift')}+Drag`, 'Quick arrow'],
        ],
        stripZoom: 'Screen Zoom: Scroll / ↑↓ 1–8× · Move to pan · Click to freeze & draw · Esc pan / exit',
        stripPin: 'Pin Window: Scroll zoom · Ctrl+Scroll opacity · L lock · Ctrl+0 reset · Double-click / Esc close',
      }

  const renderGroup = (color, heading, rows) => `
    <div class="card sc-card">
      <div class="sc-head"><i style="background:${color}"></i><span>${heading}</span></div>
      <div class="sc-rows">
        ${rows.map(([keys, desc]) => `<div class="sc-row"><div class="sc-k">${keys}</div><div class="sc-d">${desc}</div></div>`).join('')}
      </div>
    </div>`

  const extraCss = `
    .s4-stage { padding: 38px 72px 70px; }
    .sc-grid {
      flex: 1; display: grid; grid-template-columns: 1fr 1.04fr 1fr; gap: 18px;
      width: 100%; max-width: 1776px; margin: 0 auto;
    }
    .sc-col { display: flex; flex-direction: column; gap: 18px; }
    .sc-card { padding: 20px 22px; display: flex; flex-direction: column; }
    .sc-col > .sc-card:last-child { flex: 1; }
    .sc-head {
      display: flex; align-items: center; gap: 10px;
      font-size: 16px; font-weight: 700; color: var(--ink); margin-bottom: 12px;
    }
    .sc-head i { width: 8px; height: 8px; border-radius: 50%; display: block; }
    .sc-rows { display: flex; flex-direction: column; }
    .sc-row {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 8.5px 0; border-top: 1px solid rgba(255, 255, 255, 0.055);
    }
    .sc-row:first-child { border-top: none; }
    .sc-k { display: flex; align-items: center; gap: 4px; color: #94a3b8; font-size: 12px; flex-shrink: 0; }
    .sc-d { font-size: 13.5px; color: #cbd5e1; text-align: right; }
    .bottom-strip {
      width: 100%; max-width: 1776px; margin: 14px auto 0;
      display: grid; grid-template-columns: 1fr 1fr; gap: 18px;
    }
    .strip-item {
      padding: 11px 18px; border-radius: 12px;
      background: rgba(59, 100, 252, 0.1); border: 1px solid rgba(110, 143, 255, 0.24);
      font-size: 13px; color: #c7d7ff; text-align: center; font-weight: 520;
    }
  `

  const body = `
  <div class="stage s4-stage">
    <div class="header" style="margin-bottom:28px;gap:20px">
      <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
      <h1 class="title" style="font-size:46px">${t.title}</h1>
      <p class="subtitle">${t.subtitle}</p>
    </div>
    <div class="sc-grid">
      <div class="sc-col">
        ${renderGroup('#FF3B30', t.g1, t.g1Rows)}
        ${renderGroup('#5856D6', t.g2, t.g2Rows)}
      </div>
      <div class="sc-col">
        ${renderGroup('#007AFF', t.g3, t.g3Rows)}
      </div>
      <div class="sc-col">
        ${renderGroup('#34C759', t.g4, t.g4Rows)}
        ${renderGroup('#FF6B35', t.g5, t.g5Rows)}
      </div>
    </div>
    <div class="bottom-strip">
      <div class="strip-item">${t.stripZoom}</div>
      <div class="strip-item">${t.stripPin}</div>
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}

/* -------------------------------------------------------------------------- */
/* Scene 5: Settings Window (Real v2.59.0 Capture)                            */
/* -------------------------------------------------------------------------- */
export function buildScene5(locale) {
  const zh = locale === 'zh-CN'
  const winImg = zh ? './settings-window-zh.png' : './settings-window-en.png'
  const t = zh
    ? {
        docTitle: 'MarkerOn — 设置窗口',
        eyebrow: 'UNIFIED SETTINGS',
        title: '一个窗口，管好全部偏好',
        subtitle: '无边框统一标题栏，五个标签页覆盖常规、快捷键、帮助、诊断与关于，改动即时生效',
        tabs: [
          ['#FF3B30', '常规', '外观主题、毛笔字笔锋、辅助参考线、白板颜色、橡皮擦与元素拖拽'],
          ['#007AFF', '快捷键', '自定义标注、穿透、截图、贴图与屏幕放大全局热键，冲突即时提示'],
          ['#34C759', '使用帮助', '一行一个操作，覆盖绘图、截图贴图与屏幕放大全键位速查'],
          ['#5856D6', '应用诊断', '导出本地诊断包，支持在线反馈表单与 GitHub Issue 一键提交'],
          ['#FF6B35', '关于与致谢', '自动检查更新、GPLv3 开源协议与社区赞助者致谢名单'],
        ],
      }
    : {
        docTitle: 'MarkerOn — Settings Window',
        eyebrow: 'UNIFIED SETTINGS',
        title: 'One clean window for every preference',
        subtitle: 'Frameless unified titlebar with five tabs — every change takes effect immediately',
        tabs: [
          ['#FF3B30', 'General', 'Theme, brush strokes, guide lines, whiteboard color, eraser & drag mode'],
          ['#007AFF', 'Shortcuts', 'Record global hotkeys for annotation, capture, pin & zoom with conflict checks'],
          ['#34C759', 'Help', 'Concise one-line shortcut reference across drawing, capture, pin & zoom'],
          ['#5856D6', 'Diagnostics', 'Export diagnostic reports and submit feedback online or via GitHub Issues'],
          ['#FF6B35', 'About & Credits', 'Update checks, GPLv3 license, and community supporter credits'],
        ],
      }

  const extraCss = `
    .s5-stage { padding: 44px 96px 76px; justify-content: center; }
    .s5-grid {
      display: grid; grid-template-columns: 980px 1fr; gap: 72px; align-items: center;
      width: 100%; max-width: 1728px; margin: 0 auto;
    }
    .win-pedestal {
      padding: 16px; border-radius: 26px;
      background: linear-gradient(145deg, rgba(59, 100, 252, 0.16), rgba(15, 23, 42, 0.72));
      border: 1px solid rgba(255, 255, 255, 0.1);
      box-shadow: 0 36px 90px -20px rgba(0, 0, 0, 0.8);
    }
    .win-pedestal img {
      width: 100%; height: auto; display: block; border-radius: 14px;
      border: 1px solid rgba(255, 255, 255, 0.08);
    }
    .tab-list { display: flex; flex-direction: column; gap: 14px; margin-top: 28px; }
    .tab-item {
      display: flex; align-items: flex-start; gap: 14px; padding: 15px 18px;
      border-radius: 14px; background: rgba(20, 29, 49, 0.7);
      border: 1px solid rgba(255, 255, 255, 0.075);
    }
    .tab-dot { width: 10px; height: 10px; border-radius: 50%; margin-top: 7px; flex-shrink: 0; }
    .tab-name { font-size: 17px; font-weight: 680; color: var(--ink); }
    .tab-desc { margin-top: 3px; font-size: 14px; line-height: 1.48; color: var(--muted); }
  `

  const body = `
  <div class="stage s5-stage">
    <div class="s5-grid">
      <div class="win-pedestal">
        <img src="${winImg}" alt="MarkerOn Settings Window" />
      </div>
      <div>
        <div class="header left">
          <div class="eyebrow"><span class="dot"></span>${t.eyebrow}</div>
          <h1 class="title" style="font-size:48px">${t.title}</h1>
          <p class="subtitle">${t.subtitle}</p>
        </div>
        <div class="tab-list">
          ${t.tabs
            .map(
              ([c, name, desc]) => `
            <div class="tab-item">
              <span class="tab-dot" style="background:${c};box-shadow:0 0 10px ${c}"></span>
              <div><div class="tab-name">${name}</div><div class="tab-desc">${desc}</div></div>
            </div>`,
            )
            .join('')}
        </div>
      </div>
    </div>
  </div>`

  return wrapScene({ lang: locale, title: t.docTitle, extraCss, body })
}
