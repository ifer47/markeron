/**
 * Shared HTML shell, ambient ink wallpaper DNA, and authentic Windows 11 taskbar
 * for MarkerOn marketing scenes.
 */

export const BRAND_ICON_PATH =
  'M659.456 412.928l-6.058667-6.058667a233.6 233.6 0 0 0-101.973333-57.557333c-124.032-33.194667-243.157333 37.12-276.992 163.413333-1.834667 6.826667-2.816 14.506667-4.437333 33.749334-6.570667 79.786667-25.344 139.306667-76.8 199.68 96.426667 37.888 210.688 64.597333 297.557333 64.597333a234.88 234.88 0 0 0 227.114667-293.546667 234.538667 234.538667 0 0 0-58.410667-104.277333zM567.04 265.216l210.730667-163.84a42.666667 42.666667 0 0 1 56.32 3.456l127.786666 127.744a42.666667 42.666667 0 0 1 3.498667 56.362667l-163.84 210.688a320.170667 320.170667 0 0 1-310.741333 396.458666C341.333333 896.085333 149.333333 832 42.666667 768c169.813333-128 130.005333-205.226667 149.333333-277.333333 45.141333-168.533333 206.592-266.965333 374.997333-225.450667h0.042667z m145.621333 80.213333c2.773333 2.645333 5.546667 5.418667 8.234667 8.234667l48.426667 48.384 105.6-135.765333-74.496-74.496-135.765334 105.6 48 48z'

export function brandSvg(fill = '#3b64fc', size = 20) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="${size}" height="${size}" aria-hidden="true"><path fill="${fill}" d="${BRAND_ICON_PATH}"/></svg>`
}

function taskbarHtml(lang) {
  const zh = lang === 'zh-CN'
  const timeStr = zh ? '14:30' : '2:30 PM'
  const dateStr = zh ? '2026/12/17' : '12/17/2026'
  return `
    <div class="taskbar" aria-hidden="true">
      <!-- Windows Start -->
      <div class="tb-icon">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor">
          <rect x="1" y="1" width="7.2" height="7.2" rx="1"/>
          <rect x="9.8" y="1" width="7.2" height="7.2" rx="1"/>
          <rect x="1" y="9.8" width="7.2" height="7.2" rx="1"/>
          <rect x="9.8" y="9.8" width="7.2" height="7.2" rx="1"/>
        </svg>
      </div>
      <!-- Search -->
      <div class="tb-icon">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/>
        </svg>
      </div>
      <!-- Active Workspace Window -->
      <div class="tb-icon active">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
          <rect x="3" y="4" width="18" height="15" rx="2.5"/><line x1="3" y1="9" x2="21" y2="9"/>
        </svg>
      </div>
      <!-- Browser -->
      <div class="tb-icon">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
          <circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>
        </svg>
      </div>
      <!-- System Tray + MarkerOn Tray Icon + Clock -->
      <div class="tb-tray">
        <div class="tb-tray-app">${brandSvg('#6e92ff', 15)}</div>
        <div class="tb-clock"><span>${timeStr}</span><span>${dateStr}</span></div>
      </div>
    </div>`
}

function ambientInkSvg(showDecor) {
  if (!showDecor) return ''
  return `
    <svg class="ambient-ink" viewBox="0 0 1920 1032" width="1920" height="1032" aria-hidden="true">
      <!-- Delicate coral double wave (top-left) -->
      <path d="M 118 228 Q 152 198, 186 226 T 254 222" fill="none" stroke="#FF6B35" stroke-width="2.4" stroke-linecap="round" opacity="0.34"/>
      <path d="M 122 246 Q 156 216, 190 244 T 258 240" fill="none" stroke="#FF3B30" stroke-width="2" stroke-linecap="round" opacity="0.24"/>
      <!-- Soft royal-blue rectangle outline (top-right) -->
      <rect x="1636" y="158" width="142" height="78" rx="6" fill="none" stroke="#3B64FC" stroke-width="2.2" transform="rotate(6 1707 197)" opacity="0.36"/>
      <!-- Warm gold arc (mid-right) -->
      <path d="M 1716 446 Q 1774 432, 1834 452" fill="none" stroke="#FFCC02" stroke-width="2.4" stroke-linecap="round" opacity="0.32"/>
      <!-- Mint circle (bottom-left) -->
      <circle cx="116" cy="766" r="36" fill="none" stroke="#34C759" stroke-width="2.2" opacity="0.3"/>
      <!-- Soft violet arrow (bottom-right) -->
      <line x1="1728" y1="848" x2="1804" y2="804" stroke="#818CF8" stroke-width="2.4" stroke-linecap="round" opacity="0.34"/>
      <polyline points="1788,801 1806,803 1798,819" fill="none" stroke="#818CF8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" opacity="0.34"/>
    </svg>`
}

export function wrapScene({ lang, title, extraCss = '', body, ambientDecor = false }) {
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
  <meta charset="UTF-8" />
  <title>${title}</title>
  <link rel="stylesheet" href="./studio.css" />
  <style>
${extraCss}
  </style>
</head>
<body>
  <div class="canvas">
    ${ambientInkSvg(ambientDecor)}
    ${body}
    <div class="brand-mark">${brandSvg('#6e92ff', 17)}<span>MarkerOn</span></div>
    ${taskbarHtml(lang)}
  </div>
</body>
</html>
`
}
