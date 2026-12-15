;(function () {
  const IMG_SRC = 'assets/sponsor-pay.png'
  const CONTACT_EMAIL = 'iamajser@gmail.com'
  const BANNER_KEY = 'markeron-sponsor-banner-v1'

  const COPY = {
    en: {
      heading: 'Support MarkerOn',
      title: 'WeChat / Alipay QR',
      close: 'Close',
      businessTitle: 'Company / exclusive sponsor',
      businessDesc:
        'One brand at a time. Your logo and name appear in the website banner, the GitHub README, and the in-app Settings → Credits page. Email to discuss terms.',
      mailSubject: 'MarkerOn sponsorship',
      tiersTitle: 'Sponsorship tiers (4)',
      tiers: [
        { key: 'supporter', name: 'Supporter', desc: 'Any amount or one-time' },
        { key: 'patron', name: 'Patron', desc: 'Cumulative ¥50+ or 3 months' },
        { key: 'guardian', name: 'Guardian', desc: 'Cumulative ¥200+ or 12 months' },
        { key: 'contributor', name: 'Co-creator', desc: 'Code / docs / design' },
      ],
      tiersNote: 'Tiers only change the badge in the in-app credits list. Amounts are guidelines.',
    },
    'zh-CN': {
      heading: '赞助 MarkerOn',
      title: '微信 / 支付宝收款码',
      close: '关闭',
      businessTitle: '企业赞助 / 独家冠名',
      businessDesc: '同一时期只展示一家品牌。Logo 与名称会出现在官网顶部横幅、GitHub README 赞助区，以及软件「设置 → 致谢」页面。合作周期与形式欢迎邮件沟通。',
      mailSubject: 'MarkerOn 赞助合作',
      tiersTitle: '赞助档位（4 档）',
      tiers: [
        { key: 'supporter', name: '支持者', desc: '任意金额 / 一次性' },
        { key: 'patron', name: '同行者', desc: '累计 ≥ ¥50 或连续 3 个月' },
        { key: 'guardian', name: '守护者', desc: '累计 ≥ ¥200 或连续 12 个月' },
        { key: 'contributor', name: '共创者', desc: '代码 / 文档 / 设计等' },
      ],
      tiersNote: '档位只影响应用内致谢名单的标签，金额与时长仅供参考。',
    },
  }

  let modal = null
  let previouslyFocused = null
  let closeTimer = null
  let openGeneration = 0

  function locale() {
    const value = document.documentElement.dataset.locale
    return value === 'zh-CN' ? 'zh-CN' : 'en'
  }

  function copy() {
    return COPY[locale()]
  }

  function clearCloseTimer() {
    if (closeTimer !== null) {
      window.clearTimeout(closeTimer)
      closeTimer = null
    }
  }

  function ensureModal() {
    if (modal) return modal

    modal = document.createElement('div')
    modal.id = 'sponsor-modal'
    modal.className = 'sponsor-modal'
    modal.hidden = true
    modal.innerHTML =
      '<div class="sponsor-modal__backdrop" data-sponsor-close></div>' +
      '<div class="sponsor-modal__panel" role="dialog" aria-modal="true">' +
      '<header class="sponsor-modal__header"><h2 data-sponsor-heading></h2>' +
      '<button type="button" class="sponsor-modal__close" data-sponsor-close aria-label=""></button></header>' +
      '<div class="sponsor-modal__scroll">' +
      '<img class="sponsor-modal__img" src="' +
      IMG_SRC +
      '" alt="" width="1353" height="849" decoding="async" />' +
      '<div class="sponsor-modal__business">' +
      '<p class="sponsor-modal__business-title" data-business-title></p>' +
      '<p class="sponsor-modal__business-desc" data-business-desc></p>' +
      '<a class="sponsor-modal__business-mail" data-business-mail></a>' +
      '</div>' +
      '<div class="sponsor-modal__tiers">' +
      '<details class="sponsor-modal__tier-details">' +
      '<summary class="sponsor-modal__tiers-title" data-tier-title></summary>' +
      '<ul class="sponsor-modal__tier-list" data-tier-list></ul>' +
      '<p class="sponsor-modal__tiers-note" data-tier-note></p>' +
      '</details>' +
      '</div>' +
      '</div>' +
      '</div>'

    document.body.appendChild(modal)

    modal.addEventListener('click', (event) => {
      if (event.target.closest('[data-sponsor-close]')) {
        closeModal()
      }
    })

    return modal
  }

  function renderTiers(list, tiers) {
    list.textContent = ''
    for (const tier of tiers) {
      const item = document.createElement('li')
      item.className = 'sponsor-modal__tier sponsor-modal__tier--' + tier.key

      const name = document.createElement('span')
      name.className = 'sponsor-modal__tier-name'
      name.textContent = tier.name

      const desc = document.createElement('span')
      desc.className = 'sponsor-modal__tier-desc'
      desc.textContent = tier.desc

      item.append(name, desc)
      list.append(item)
    }
  }

  function syncCopy() {
    if (!modal) return
    const text = copy()
    const dialog = modal.querySelector('[role="dialog"]')
    const closeBtn = modal.querySelector('.sponsor-modal__close')
    const img = modal.querySelector('.sponsor-modal__img')
    const tiersTitle = modal.querySelector('[data-tier-title]')
    const tierList = modal.querySelector('[data-tier-list]')
    const tiersNote = modal.querySelector('[data-tier-note]')
    dialog.setAttribute('aria-label', text.heading)
    dialog.querySelector('[data-sponsor-heading]').textContent = text.heading
    if (closeBtn) {
      closeBtn.setAttribute('aria-label', text.close)
      closeBtn.textContent = '×'
    }
    if (img) img.setAttribute('alt', text.title)
    if (tiersTitle) tiersTitle.textContent = text.tiersTitle
    if (tierList) renderTiers(tierList, text.tiers)
    if (tiersNote) tiersNote.textContent = text.tiersNote

    const businessTitle = modal.querySelector('[data-business-title]')
    const businessDesc = modal.querySelector('[data-business-desc]')
    const businessMail = modal.querySelector('[data-business-mail]')
    if (businessTitle) businessTitle.textContent = text.businessTitle
    if (businessDesc) businessDesc.textContent = text.businessDesc
    if (businessMail) {
      businessMail.textContent = CONTACT_EMAIL
      businessMail.setAttribute('href', 'mailto:' + CONTACT_EMAIL + '?subject=' + encodeURIComponent(text.mailSubject))
    }
  }

  function dismissBanner() {
    document.documentElement.classList.add('sponsor-banner-dismissed')
    try {
      localStorage.setItem(BANNER_KEY, 'dismissed')
    } catch {
      // Storage can be blocked (private mode); hiding for this page view is enough.
    }
  }

  function openModal() {
    const root = ensureModal()
    clearCloseTimer()
    openGeneration += 1
    syncCopy()
    // Always start collapsed so the QR stays the focus of the dialog.
    const tierDetails = root.querySelector('.sponsor-modal__tier-details')
    if (tierDetails) tierDetails.open = false
    previouslyFocused = document.querySelector('.nav-links.is-open .nav-sponsor:focus')
      ? document.querySelector('.nav-toggle')
      : document.activeElement
    root.querySelector('.sponsor-modal__scroll').scrollTop = 0
    root.hidden = false
    requestAnimationFrame(() => {
      root.classList.add('is-open')
    })
    document.documentElement.classList.add('sponsor-modal-open')
    const closeBtn = root.querySelector('.sponsor-modal__close')
    closeBtn?.focus()
  }

  function closeModal() {
    if (!modal || modal.hidden) return
    const generation = openGeneration
    modal.classList.remove('is-open')
    document.documentElement.classList.remove('sponsor-modal-open')

    const finish = () => {
      closeTimer = null
      if (!modal || generation !== openGeneration) return
      modal.hidden = true
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus()
      }
      previouslyFocused = null
    }

    clearCloseTimer()
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish()
      return
    }

    closeTimer = window.setTimeout(finish, 160)
  }

  function onKeydown(event) {
    if (!modal || modal.hidden) return
    if (event.key === 'Tab') {
      const first = modal.querySelector('.sponsor-modal__close')
      const last = modal.querySelector('summary')
      if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      closeModal()
    }
  }

  function init() {
    document.addEventListener('click', (event) => {
      if (event.target.closest('[data-sponsor-banner-close]')) {
        dismissBanner()
        return
      }
      const trigger = event.target.closest('[data-sponsor-open]')
      if (!trigger) return
      event.preventDefault()
      openModal()
    })

    document.addEventListener('keydown', onKeydown)

    document.querySelectorAll('[data-lang]').forEach((button) => {
      button.addEventListener('click', () => {
        if (modal && !modal.hidden) syncCopy()
      })
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init)
  } else {
    init()
  }
})()
