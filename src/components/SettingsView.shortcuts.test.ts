/** @vitest-environment jsdom */
import { createApp, type App } from 'vue'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { clearMocks, mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { useI18n } from '../i18n'
import * as platform from '../utils/platform'
import SettingsView from './SettingsView.vue'

vi.mock('./settings/SettingsSidebarFooter.vue', () => ({ default: { render: () => null } }))

const { t } = useI18n()
const saves: string[] = []
let app: App
let row: HTMLElement
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  saves.length = 0
  window.location.hash = '#settings/shortcuts'
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  mockWindows('settings')
  mockIPC(
    (command, args) => {
      if (command === 'get_config')
        return { general: { theme: 'dark' }, shortcuts: { toggleDrawing: 'Alt+S', screenshot: 'F20' } }
      if (command === 'save_shortcuts') {
        saves.push((args as { shortcuts: { toggleDrawing: string } }).shortcuts.toggleDrawing)
        return { ok: true, issues: [] }
      }
      return null
    },
    { shouldMockEvents: true },
  )
})

afterEach(() => {
  app.unmount()
  clearMocks()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  window.location.hash = ''
})

function button(label: string) {
  return [...row.querySelectorAll('button')].find((el) => el.textContent?.trim() === t(label))
}

async function start(mac = false) {
  vi.spyOn(platform, 'isMacOS').mockReturnValue(mac)
  const host = document.createElement('div')
  app = createApp(SettingsView)
  app.mount(host)
  await settle()
  row = host.querySelector<HTMLElement>('.settings-card')!
  button('settings.edit')!.click()
}

async function press(key: string, code: string, mods: KeyboardEventInit = {}) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, code, ...mods }))
  await settle()
}

it('keeps listening after a plain key and saves the Windows keypad navigation action', async () => {
  await start()
  await press('a', 'KeyA')
  await press('End', 'Numpad1', { ctrlKey: true })
  expect(saves).toEqual(['Ctrl+End'])
})

it('requires confirmation for zoom symbols and still blocks duplicate bindings', async () => {
  await start()
  await press('+', 'Equal', { shiftKey: true })
  expect(saves).toEqual([])
  expect(row.textContent).toContain(t('help.zoomInOut'))
  button('settings.shortcutUseAnyway')!.click()
  await settle()
  expect(saves).toEqual(['Shift+='])
  button('settings.edit')!.click()
  await press('F20', 'F20')
  expect(button('settings.shortcutUseAnyway')).toBeUndefined()
  expect(button('settings.shortcutChooseAnother')).toBeDefined()
  expect(saves).toEqual(['Shift+='])
})

it('warns for the copy command on a remapped macOS key before registering its physical position', async () => {
  await start(true)
  await press('c', 'KeyI', { metaKey: true })
  expect(saves).toEqual([])
  expect(row.textContent).toContain('Command+C')
  expect(row.textContent).toContain(t('help.copy'))
  button('settings.shortcutUseAnyway')!.click()
  await settle()
  expect(saves).toEqual(['Command+I'])
})
