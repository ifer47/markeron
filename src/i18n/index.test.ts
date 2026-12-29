import { describe, it, expect, vi } from 'vitest'

vi.stubGlobal('navigator', { language: 'en' })

const { useI18n } = await import('./index')

describe('useI18n', () => {
  it.each(['en', 'zh-CN'] as const)('shows pen fill shortcuts in %s', (language) => {
    const { locale, t } = useI18n()
    locale.locale = language
    expect(t('toolDesc.pen')).toMatch(/G.*Q \/ E/)
  })

  it.each(['en', 'zh-CN'] as const)('identifies the current and historical licenses in %s', (language) => {
    const { locale, t } = useI18n()
    locale.locale = language
    expect(t('about.licenseShort')).toBe('GPLv3')
    expect(t('about.legacyLicense')).toBe(language === 'en' ? 'MIT (legacy)' : 'MIT（历史）')
  })

  describe('locale detection', () => {
    it('exposes current locale', () => {
      const { locale } = useI18n()
      expect(locale.locale).toBeDefined()
    })
  })

  describe('t() path resolution', () => {
    it('resolves a simple dot-path key', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      expect(t('tools.pen')).toBe('Pen')
    })

    it('resolves nested keys', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      expect(t('settings.tabs.general')).toBe('General')
    })

    it('returns the raw path for a missing key', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      expect(t('nonexistent.deep.path')).toBe('nonexistent.deep.path')
    })

    it('returns the raw path when intermediate key is not an object', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      // tools.pen is a string, so tools.pen.deeper should fail
      expect(t('tools.pen.deeper')).toBe('tools.pen.deeper')
    })

    it('returns the raw path for an empty string', () => {
      const { t } = useI18n()
      expect(t('')).toBe('')
    })
  })

  describe('locale switching', () => {
    it('returns Chinese for zh-CN locale', () => {
      const { locale, t } = useI18n()
      locale.locale = 'zh-CN'
      expect(t('tools.pen')).toBe('画笔')
      expect(t('tools.eraser')).toBe('橡皮擦')
    })

    it('returns English for en locale', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      expect(t('tools.pen')).toBe('Pen')
      expect(t('tools.eraser')).toBe('Eraser')
    })

    it('falls back to English for unknown locale', () => {
      const { locale, t } = useI18n()
      locale.locale = 'fr'
      expect(t('tools.pen')).toBe('Pen')
    })
  })

  describe('variable substitution', () => {
    it('replaces {var} placeholders', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      const result = t('settings.shortcutsConflict', { keys: 'Ctrl+A' })
      expect(result).toBe('These shortcuts conflict or are invalid: Ctrl+A')
    })

    it('exposes select-all copy in both locales', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      expect(t('overlay.selectedAll', { count: '2' })).toBe('Selected all 2 object(s)')
      expect(t('overlay.selectionCleared')).toBe('Selection cleared')
      expect(t('overlay.nothingToSelect')).toBe('Nothing to select')
      locale.locale = 'zh-CN'
      expect(t('overlay.selectedAll', { count: '2' })).toBe('已全选 2 个对象')
      expect(t('overlay.selectionCleared')).toBe('已取消全选')
    })

    it('formats soft-fail registration warning', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      expect(t('settings.shortcutsSavedPartial', { keys: 'Clear: Ctrl+C' })).toBe(
        'Saved, but could not register: Clear: Ctrl+C',
      )
      locale.locale = 'zh-CN'
      expect(t('settings.shortcutNotSet')).toBe('未设置')
      expect(t('settings.shortcutsSavedPartial', { keys: '清除标注: Ctrl+C' })).toContain('已保存')
    })

    it('describes a second screenshot shortcut as cancel', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      expect(t('help.tips.screenshot')).toContain('Press the shortcut again to cancel')
      expect(t('capture.save')).toBe('Save')
      expect(t('capture.mosaic')).toBe('Mosaic')
      expect(t('capture.fillSolid')).toBe('Solid fill')
      expect(t('capture.eyedropper')).toBe('Pick screen color')
      expect(t('capture.stampReset')).toBe('Reset counter')
      expect(t('capture.colorCopied', { color: '#123456' })).toBe('Copied #123456')
      expect(t('capture.dragToolbar')).toBe('Drag toolbar (double-click to reset)')
      expect(t('capture.textOutlineAuto')).toBe('Auto')
      expect(t('panel.eyedropper')).toBe('Pick screen color')
      locale.locale = 'zh-CN'
      expect(t('help.tips.screenshot')).toContain('再按一次取消')
      expect(t('capture.save')).toBe('保存')
      expect(t('capture.mosaic')).toBe('马赛克')
      expect(t('capture.fillSolid')).toBe('实色填充')
      expect(t('capture.eyedropper')).toBe('吸取屏幕颜色')
      expect(t('capture.stampReset')).toBe('重置序号')
      expect(t('capture.colorCopied', { color: '#123456' })).toBe('已复制 #123456')
      expect(t('capture.dragToolbar')).toBe('拖动工具条（双击复位）')
      expect(t('capture.textOutlineAuto')).toBe('自动')
      expect(t('panel.eyedropper')).toBe('吸取屏幕颜色')
    })

    it('exposes autostart failure copy in both locales', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      expect(t('settings.autoStartFailedEnable')).toContain('login/startup')
      expect(t('settings.autoStartFailedDisable')).toContain('login/startup')
      locale.locale = 'zh-CN'
      expect(t('settings.autoStartFailedEnable')).toContain('登录项')
      expect(t('settings.autoStartFailedDisable')).toContain('登录项')
    })

    it.each(['en', 'zh-CN'])('describes the available single keys on each platform in %s', (language) => {
      const { locale, t } = useI18n()
      locale.locale = language
      expect(t('settings.shortcutLayout', { keys: 'Command+C' })).toContain('Command+C')
      expect(t('settings.shortcutConflictSession', { action: t('help.zoomInOut') })).toContain(t('help.zoomInOut'))
      for (const message of ['settings.comboRequirement', 'settings.shortcutConflictInvalid']) {
        expect(t(message, { keys: t('settings.singleKeysWindows') })).toMatch(/F1–F24.*PrintScreen.*Pause/)
        const mac = t(message, { keys: t('settings.singleKeysMac') })
        expect(mac).toMatch(/F1–F20.*PrintScreen/)
        expect(mac).not.toContain('Pause')
      }
    })

    it('replaces every occurrence of the same placeholder', () => {
      const { locale, t } = useI18n()
      locale.locale = 'zh-CN'
      const result = t('settings.dragModeDescModifier', { modKey: 'Ctrl' })
      expect(result).not.toContain('{modKey}')
      expect(result).toContain('Ctrl')
    })

    it('leaves unmatched placeholders untouched', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      const result = t('settings.shortcutsConflict', { wrong: 'value' })
      expect(result).toContain('{keys}')
    })

    it('works without vars parameter', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      const result = t('settings.shortcutsConflict')
      expect(result).toContain('{keys}')
    })
  })

  describe('width preset labels', () => {
    it('labels every stroke-width and text-size step in both locales', async () => {
      const { WIDTH_LABEL_KEYS, WIDTH_PRESETS } = await import('../constants/tools')
      const zh = (await import('./zh-CN')).default
      const en = (await import('./en')).default

      expect(WIDTH_LABEL_KEYS).toHaveLength(WIDTH_PRESETS.length)
      expect(new Set(WIDTH_LABEL_KEYS).size).toBe(WIDTH_LABEL_KEYS.length)
      for (const key of WIDTH_LABEL_KEYS) {
        expect(zh.widths[key]).toBeTruthy()
        expect(en.widths[key]).toBeTruthy()
        expect(zh.textSizes[key]).toBeTruthy()
        expect(en.textSizes[key]).toBeTruthy()
      }
    })
  })

  describe('settings titlebar labels', () => {
    it('exposes window control labels in both locales', () => {
      const { locale, t } = useI18n()
      for (const code of ['en', 'zh-CN'] as const) {
        locale.locale = code
        expect(t('settings.windowControls.minimize')).not.toBe('settings.windowControls.minimize')
        expect(t('settings.windowControls.maximize')).not.toBe('settings.windowControls.maximize')
        expect(t('settings.windowControls.restore')).not.toBe('settings.windowControls.restore')
        expect(t('settings.windowControls.close')).not.toBe('settings.windowControls.close')
      }
    })
  })

  describe('color target labels', () => {
    it('exposes outline/fill target toast and tooltip copy in both locales', () => {
      const { locale, t } = useI18n()
      for (const code of ['en', 'zh-CN'] as const) {
        locale.locale = code
        expect(t('tools.colorTargetStroke')).not.toBe('tools.colorTargetStroke')
        expect(t('tools.colorTargetFill')).not.toBe('tools.colorTargetFill')
        expect(t('tools.shapeFillColorReset')).not.toBe('tools.shapeFillColorReset')
        expect(t('tools.shapeFillColorFollowing')).not.toBe('tools.shapeFillColorFollowing')
        expect(t('panel.strokeColorTargetHint')).toContain('G')
        expect(t('panel.fillColorTargetHint')).toContain('G')
        for (const key of ['strokeColorTargetHint', 'fillColorTargetHint']) {
          expect(t('panel.' + key)).toContain(code === 'en' ? 'double-click' : '双击')
        }
      }
    })
  })

  describe('pin toolbar labels', () => {
    it('labels the compact more-actions trigger in both locales', () => {
      const { locale, t } = useI18n()
      locale.locale = 'en'
      expect(t('pin.more')).toBe('More actions')
      locale.locale = 'zh-CN'
      expect(t('pin.more')).toBe('更多操作')
    })
  })

  describe('feedback form labels', () => {
    it('exposes feedback form copy in both locales', () => {
      const { locale, t } = useI18n()
      for (const code of ['en', 'zh-CN'] as const) {
        locale.locale = code
        expect(t('about.feedbackForm')).not.toBe('about.feedbackForm')
        expect(t('about.feedbackGithub')).not.toBe('about.feedbackGithub')
        expect(t('diagnostics.reportForm')).not.toBe('diagnostics.reportForm')
        expect(t('diagnostics.formOpened')).not.toBe('diagnostics.formOpened')
        expect(t('diagnostics.formFailed')).not.toBe('diagnostics.formFailed')
      }
    })
  })
})
