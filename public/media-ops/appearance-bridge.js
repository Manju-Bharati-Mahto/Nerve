/* Adapt shared appearance tokens to the standalone shell's hex-valued ramp. */
(() => {
  const appearance = window.NerveAppearance
  const root = document.documentElement
  const primaryTokens = ['primary', 'primary-solid', 'primary-hover', 'primary-active', 'primary-contrast', 'primary-text', 'primary-surface', 'primary-surface-2', 'primary-border', 'primary-ring', 'primary-muted', 'ring-from', 'ring-to', 'ring-glow']
  function sync() {
    const dark = appearance.isDark()
    root.dataset.theme = dark ? 'dark' : 'light'
    const selected = root.style.getPropertyValue('--nerve-selected-primary')
    for (const step of Object.keys(appearance.deriveRamp(appearance.DEFAULT_PRIMARY))) root.style.removeProperty(`--brand-${step}`)
    for (const token of primaryTokens) root.style.removeProperty(`--${token}`)
    if (selected) {
      const palette = appearance.derivePalette(selected, dark)
      for (const [step, value] of Object.entries(appearance.deriveRamp(selected, dark))) root.style.setProperty(`--brand-${step}`, value)
      const tokens = {
        primary: palette.primary, 'primary-solid': palette.primary, 'primary-hover': palette.dark,
        'primary-active': palette.dark, 'primary-contrast': palette.onPrimary, 'primary-text': palette.text,
        'primary-surface': palette.soft, 'primary-surface-2': palette.softBorder, 'primary-border': palette.softBorder,
        'primary-muted': palette.text, 'primary-ring': `color-mix(in srgb, ${palette.primary} 32%, transparent)`,
        'ring-from': 'var(--brand-300)', 'ring-to': palette.primary,
        'ring-glow': `color-mix(in srgb, ${palette.primary} 30%, transparent)`,
      }
      for (const [token, value] of Object.entries(tokens)) root.style.setProperty(`--${token}`, value)
    }
    for (const step of [300, 400, 500, 600, 700]) {
      if (selected) root.style.setProperty(`--mo-accent-${step}-rgb`, root.style.getPropertyValue(`--bp-${step}-rgb`).trim().replaceAll(' ', ','))
      else root.style.removeProperty(`--mo-accent-${step}-rgb`)
    }
    window.moThemeColor?.()
    window.moAppearanceChanged?.(root.dataset.theme)
  }
  window.addEventListener('nerve-mode', sync)
  window.addEventListener('storage', event => {
    if (event.key === 'nerve.mode' || event.key === 'nerve.primary') appearance.applySavedMode()
  })
  appearance.applySavedMode()
  window.moRestoreAppearance = async () => {
    try {
      const response = await fetch('/api/auth/me', { credentials: 'same-origin' })
      if (!response.ok) return
      const { user } = await response.json()
      if (!user) return
      appearance.setAppearanceSaver(async value => {
        const saved = await fetch('/api/users/me', {
          method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appearance: value }),
        })
        if (!saved.ok) throw new Error('Appearance save failed')
      })
      appearance.applyUserAppearance(user.id, user.appearance, user.email)
    } catch { /* Keep the remembered appearance when opening offline. */ }
  }
})()
