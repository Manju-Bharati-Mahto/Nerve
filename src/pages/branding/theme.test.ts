import { JSDOM } from 'jsdom'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

let theme: typeof import('./theme')
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

beforeEach(async () => {
  vi.resetModules()
  vi.stubGlobal('localStorage', new JSDOM('', { url: 'http://appearance.test' }).window.localStorage)
  document.documentElement.className = ''
  document.documentElement.removeAttribute('style')
  theme = await import('./theme')
})
afterEach(() => { theme?.clearAppearanceUser(); theme?.setAppearanceSaver(null); vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('platform appearance', () => {
  it('defaults to the existing dark surface without forcing a custom public accent', () => {
    expect(theme.loadMode()).toBe('dark')
    theme.applySavedMode()
    expect(theme.isDark()).toBe(true)
    expect(document.documentElement.style.getPropertyValue('--nerve-primary')).toBe(theme.DEFAULT_PRIMARY)
    expect(document.documentElement.style.getPropertyValue('--nerve-selected-primary')).toBe('')
    expect(theme.DARK_SURFACE).toBe('#171B24')
  })

  it('persists an explicit light choice across module reloads', async () => {
    theme.saveMode('light')
    theme.applyMode('light')
    vi.resetModules()
    const restored = await import('./theme')
    expect(restored.loadMode()).toBe('light')
    expect(restored.applySavedMode()).toBe('light')
    expect(theme.LIGHT_SURFACE).toBe('#E9E8E1')
  })

  it('restores mode and primary on account sign-in and email preview', () => {
    theme.applyUserAppearance('one', { mode: 'light', primary: '#0f766e' }, 'one@example.test')
    expect(theme.loadMode()).toBe('light')
    expect(theme.loadPrimary()).toBe('#0F766E')
    theme.clearAppearanceUser()
    theme.applyUserAppearance('two', { mode: 'dark', primary: '#be123c' })
    expect(theme.loadPrimary()).toBe('#BE123C')
    theme.clearAppearanceUser()
    expect(theme.applyAppearanceForEmail('ONE@example.test')).toBe(true)
    expect(theme.loadPrimary()).toBe('#0F766E')
    expect(theme.isDark()).toBe(false)
    expect(theme.applyAppearanceForEmail('unknown@example.test')).toBe(false)
    expect(theme.loadPrimary()).toBe('#0F766E')
  })

  it('normalizes malformed account and browser values safely', () => {
    localStorage.setItem('nerve.mode', 'invalid')
    localStorage.setItem('nerve.appearance.one', 'null')
    expect(theme.loadMode()).toBe('dark')
    theme.applyUserAppearance('one', { primary: 'invalid', mode: 'invalid' } as never)
    expect(theme.loadMode()).toBe('dark')
    expect(theme.loadPrimary()).toBe(theme.DEFAULT_PRIMARY)
  })

  it('keeps the chosen primary when toggling modes, including explicit brand blue', () => {
    for (const primary of ['#BE123C', theme.DEFAULT_PRIMARY]) {
      theme.savePrimary(primary)
      theme.applyPrimary(primary)
      for (const mode of ['light', 'dark'] as const) {
        theme.saveMode(mode)
        theme.applyMode(mode)
        expect(document.documentElement.style.getPropertyValue('--nerve-selected-primary')).toBe(primary)
      }
    }
  })

  it('keeps the appearance through sign-out without writing against the old account', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    theme.setAppearanceSaver(save)
    theme.applyUserAppearance('one', { mode: 'light', primary: '#BE123C' })
    theme.savePrimary('#0F766E')
    await settle()
    theme.clearAppearanceUser()
    theme.saveMode('dark')
    expect(save).toHaveBeenCalledTimes(1)
    expect(theme.loadPrimary()).toBe('#0F766E')
    expect(JSON.parse(localStorage.getItem('nerve.appearance.one')!).mode).toBe('light')
  })

  it('serializes rapid selections and only clears the pending latest snapshot after acknowledgement', async () => {
    let release!: () => void
    const save = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve })).mockResolvedValue(undefined)
    theme.setAppearanceSaver(save)
    theme.applyUserAppearance('one', { mode: 'dark', primary: '#0077B6' })
    theme.savePrimary('#BE123C')
    theme.saveMode('light')
    await settle()
    expect(save).toHaveBeenCalledTimes(1)
    expect(JSON.parse(localStorage.getItem('nerve.appearance.pending.one')!).mode).toBe('light')
    release()
    await settle()
    expect(save.mock.calls[1][0]).toEqual({ primary: '#BE123C', mode: 'light' })
    expect(localStorage.getItem('nerve.appearance.pending.one')).toBeNull()
  })

  it('retains a failed local save across reload instead of restoring an older server snapshot', async () => {
    theme.setAppearanceSaver(vi.fn().mockRejectedValue(new Error('offline')))
    theme.applyUserAppearance('one', { mode: 'dark', primary: '#0077B6' })
    theme.savePrimary('#0F766E')
    theme.saveMode('light')
    await settle()
    vi.resetModules()
    const restored = await import('./theme')
    const retry = vi.fn().mockResolvedValue(undefined)
    restored.setAppearanceSaver(retry)
    restored.applyUserAppearance('one', { mode: 'dark', primary: '#0077B6' })
    expect(restored.loadMode()).toBe('light')
    expect(restored.loadPrimary()).toBe('#0F766E')
    await settle()
    expect(retry).toHaveBeenCalledWith({ primary: '#0F766E', mode: 'light' })
    expect(localStorage.getItem('nerve.appearance.pending.one')).toBeNull()
    restored.clearAppearanceUser()
  })

  it('does not send a queued preference to a different signed-in account', async () => {
    const save = vi.fn().mockResolvedValue(undefined)
    theme.setAppearanceSaver(save)
    theme.applyUserAppearance('one', { mode: 'dark' })
    theme.savePrimary('#BE123C')
    theme.clearAppearanceUser()
    theme.applyUserAppearance('two', { mode: 'light', primary: '#0F766E' })
    await settle()
    expect(save).not.toHaveBeenCalled()
    expect(theme.loadPrimary()).toBe('#0F766E')
    expect(localStorage.getItem('nerve.appearance.pending.one')).not.toBeNull()
  })

  it('keeps session preferences if local storage is unavailable', () => {
    vi.spyOn(Object.getPrototypeOf(localStorage), 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Object.getPrototypeOf(localStorage), 'setItem').mockImplementation(() => { throw new Error('blocked') })
    theme.saveMode('light')
    theme.savePrimary('#BE123C')
    theme.applySavedMode()
    expect(theme.loadMode()).toBe('light')
    expect(theme.loadPrimary()).toBe('#BE123C')
    expect(theme.isDark()).toBe(false)
  })

  it('only follows OS mode changes when system was explicitly chosen', () => {
    let change!: () => void
    const media = { matches: false, addEventListener: vi.fn((_, listener) => { change = listener }) }
    vi.stubGlobal('matchMedia', () => media)
    theme.saveMode('system')
    theme.applySavedMode()
    expect(theme.isDark()).toBe(false)
    media.matches = true
    change()
    expect(theme.isDark()).toBe(true)
    theme.saveMode('light')
    theme.applyMode('light')
    change()
    expect(theme.isDark()).toBe(false)
    vi.unstubAllGlobals()
  })

  it('keeps primary text readable against the reference white and current dark surface', () => {
    for (const primary of [...theme.PRIMARY_PRESETS.map(value => value.hex), '#FFFFFF', '#000000', '#FFFF00']) {
      for (const dark of [false, true]) {
        const palette = theme.derivePalette(primary, dark)
        expect(theme.contrast(palette.text, dark ? theme.DARK_SURFACE : theme.LIGHT_SURFACE)).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
