import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

const origin = 'http://nerve-appearance.test'
const root = resolve('dist')
const white = 'rgb(255, 255, 255)'
const canvas = 'rgb(249, 250, 251)'
const teal = 'rgb(15, 118, 110)'
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
const account = (appearance: object | null = null) => ({ id: 'appearance-user', full_name: 'Theme User', email: 'theme@example.test', role: 'super_admin', team: 'content', department: 'Content', capabilities: [], creator: null, appearance, created_at: '2026-01-01' })

async function serve(page: Page, initialUser: ReturnType<typeof account> | null = null, signInUser = account({ mode: 'light', primary: '#0F766E' })) {
  let user = initialUser
  let logins = 0
  const saves: Array<{ primary?: string; mode?: string }> = []
  await page.route(`${origin}/**`, route => {
    const request = route.request()
    const pathname = new URL(request.url()).pathname
    if (pathname.startsWith('/api/') && !pathname.startsWith('/api/media-ops/')) {
      if (pathname === '/api/auth/login' && request.method() === 'POST') {
        logins++; user = signInUser; return route.fulfill({ json: { user } })
      }
      if (pathname === '/api/auth/me') return route.fulfill({ json: { user } })
      if (pathname === '/api/auth/logout') { user = null; return route.fulfill({ json: { ok: true } }) }
      if (pathname === '/api/users/me' && request.method() === 'PATCH') {
        const appearance = request.postDataJSON().appearance
        saves.push(appearance)
        if (user) user = { ...user, appearance }
        return route.fulfill({ json: { user } })
      }
      if (pathname === '/api/bootstrap') return route.fulfill({ json: { entries: [], users: user ? [user] : [], teams: [], brandingRows: [] } })
      if (pathname.startsWith('/api/v1/media/')) return route.abort('connectionrefused')
      return route.fulfill({ json: { settings: {}, categories: [], notifications: [], unread: 0, users: [], projects: [], parameters: [], enabled: false, pages: [], creators: [], campaigns: [], posts: [] } })
    }
    const path = pathname.startsWith('/api/media-ops/') ? pathname.replace('/api/media-ops/', '/media-ops/') : pathname
    const file = resolve(root, `.${path === '/media-ops/' ? '/media-ops/index.html' : extname(path) ? path : '/index.html'}`)
    if (!file.startsWith(root + sep)) return route.fulfill({ status: 404 })
    return route.fulfill({ body: readFileSync(file), contentType: types[extname(file)] || 'application/octet-stream' })
  })
  return { saves, get logins() { return logins } }
}

async function screenshot(page: Page, path: string) {
  await page.evaluate(async () => {
    await Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})))
  })
  await page.screenshot({ path })
}

async function expectPrimary(page: Page, value = teal) {
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--nerve-primary').trim())).toBe(value === teal ? '#0F766E' : value)
}

async function expectLogo(page: Page, color = teal) {
  await expect(page.locator('svg path[fill="var(--nerve-primary)"]').first()).toHaveCSS('fill', color)
}

test('signin defaults dark and original light surfaces survive reload and public auth routes', async ({ page }) => {
  await serve(page)
  await page.goto(`${origin}/signin`)
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await expect(page.locator('html')).toHaveClass('dark')
  await expect(page.locator('main section')).toHaveCSS('background-color', 'rgb(23, 27, 36)')
  await page.getByRole('button', { name: 'Switch to light mode' }).click()
  await expect(page.locator('.nerve-light')).toHaveCSS('background-color', canvas)
  await expect(page.locator('main section')).toHaveCSS('background-color', white)
  await expect(page.locator('input[type=email]')).toHaveCSS('background-color', white)
  const statusColors = await page.evaluate(() => ['bg-green-50', 'bg-red-50', 'bg-violet-50'].map(className => {
    const element = document.createElement('div'); element.className = className; document.body.append(element)
    const color = getComputedStyle(element).backgroundColor; element.remove(); return color
  }))
  expect(statusColors).toEqual(['rgb(240, 253, 244)', 'rgb(254, 242, 242)', 'rgb(245, 243, 255)'])
  await page.reload()
  await expect(page.getByRole('button', { name: 'Switch to dark mode' })).toBeVisible()
  await expect(page.locator('main section')).toHaveCSS('background-color', white)
  await screenshot(page, '/tmp/nerve-login-light.png')
  for (const path of ['/reset-password', '/verify-email']) {
    await page.goto(origin + path)
    await expect(page.locator('.nerve-light')).toHaveCSS('background-color', canvas)
    await expect(page.locator('html')).not.toHaveClass('dark')
  }
})

test('account mode and palette persist through navigation, reload and sign-out', async ({ page }) => {
  const { saves } = await serve(page, account({ mode: 'dark', primary: '#0077B6' }))
  await page.goto(`${origin}/super-admin/users`)
  await page.getByRole('button', { name: 'Appearance', exact: true }).click()
  await page.getByRole('button', { name: 'Teal', exact: true }).click()
  await page.getByRole('tab', { name: 'Light', exact: true }).click()
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await expect.poll(() => saves.at(-1)).toEqual({ primary: '#0F766E', mode: 'light' })
  await expectLogo(page)
  await expect(page.locator('header').first()).toHaveCSS('background-color', white)
  await page.goto(`${origin}/super-admin/settings`)
  await expectPrimary(page)
  await expectLogo(page)
  await page.reload()
  await expect(page.locator('html')).not.toHaveClass('dark')
  await expectLogo(page)
  await screenshot(page, '/tmp/nerve-dashboard-light.png')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page).toHaveURL(`${origin}/`)
  await expect(page.locator('.nvop-hero h1')).toBeVisible()
  await expectLogo(page)
  await page.locator('.nvop-header').getByRole('link', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(`${origin}/signin`)
  await expect(page.locator('main section')).toHaveCSS('background-color', white)
})

for (const path of ['/branding/categories', '/branding/account', '/design/categories', '/content/dashboard', '/outreach/dashboard']) {
  test(`original light surfaces and palette reach ${path}`, async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await serve(page, account({ mode: 'light', primary: '#0F766E' }))
    await page.goto(origin + path)
    await expect(page.locator('header').first()).toHaveCSS('background-color', white)
    await expectLogo(page)
    await expectPrimary(page)
    await expect(page.locator('.nerve-light').first()).toBeVisible()
    if (path === '/branding/account') {
      await page.getByRole('button', { name: 'Edit Profile', exact: true }).click()
      await expect(page.locator('input[readonly]').first()).toHaveCSS('background-color', canvas)
    }
    expect(errors).toEqual([])
  })
}

test('public logo, cube faces and final mark inherit a saved custom palette without changing scroll frames', async ({ page }) => {
  await serve(page)
  await page.addInitScript(() => { localStorage.setItem('nerve.primary', '#0F766E'); localStorage.setItem('nerve.mode', 'dark') })
  await page.goto(origin)
  await expectLogo(page)
  await expect(page.locator('.nvop-hero svg[data-scene-mode=hero]')).toBeVisible()
  const face = page.locator('.nvop-hero polygon[fill="var(--nvop-cube-blue, #2447f5)"]').first()
  await expect(face).toHaveCSS('fill', teal)
  await expect(page.locator('.nvop-outro-mark svg path[fill="var(--nerve-primary)"]').first()).toHaveCSS('fill', teal)
})

test('Media, SMC and Creator shell use the same appearance and retain it through desktop logout', async ({ page }) => {
  const { saves } = await serve(page, account({ mode: 'light', primary: '#0F766E' }))
  await page.goto(`${origin}/api/media-ops/`)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('#sidebar')).toHaveCSS('background-color', white)
  await expectPrimary(page)
  await expect(page.locator('.brand-mark')).toHaveCSS('color', 'rgb(255, 255, 255)')
  await expect.poll(() => page.locator('.brand-mark').evaluate(element => getComputedStyle(element).backgroundImage)).toContain('39, 132, 125')
  await screenshot(page, '/tmp/nerve-media-light.png')
  await page.locator('#btn-theme').click()
  await expect.poll(() => saves.at(-1)?.mode).toBe('dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expectPrimary(page)
  await page.evaluate(() => {
    localStorage.setItem('mo_theme', 'light');
    (window as unknown as { moLayout: { set(value: string): void } }).moLayout.set('mobile')
  })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expectPrimary(page)
  await page.evaluate(() => (window as unknown as { doLogout(): Promise<void> }).doLogout())
  await expect(page).toHaveURL(`${origin}/`)
  await expect(page.locator('.nvop-hero h1')).toBeVisible()
  await expect(page.locator('html')).toHaveClass('dark')
  await expectLogo(page)
})

test('standalone shell starts with the existing dark palette when no preference exists', async ({ page }) => {
  await serve(page)
  await page.goto(`${origin}/api/media-ops/`)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(() => page.locator('.brand-mark').evaluate(element => getComputedStyle(element).backgroundImage)).toContain('rgb(59, 130, 246)')
  await page.locator('#btn-theme').click()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('#sidebar')).toHaveCSS('background-color', white)
  await page.evaluate("NerveAppearance.saveMode('system'); NerveAppearance.applyMode('system'); ACTIONS.setTheme({v:'light'})")
  expect(await page.evaluate(() => localStorage.getItem('nerve.mode'))).toBe('light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('saved login bookmarks lead through landing and signin to the authorized dashboard', async ({ page }) => {
  const session = await serve(page)
  await page.goto(`${origin}/login`)
  await expect(page).toHaveURL(`${origin}/`)
  await expect(page.locator('.nvop-hero h1')).toBeVisible()
  await page.locator('.nvop-header').getByRole('link', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(`${origin}/signin`)
  await page.locator('input[type=email]').fill('theme@example.test')
  await page.locator('input[type=password]').fill('test-password-only')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(`${origin}/super-admin/dashboard`)
  await expectPrimary(page)
  await expect(page.locator('html')).not.toHaveClass('dark')
  expect(session.logins).toBe(1)
})

test('landing stays public for active sessions and signin preserves dashboard routing', async ({ page }) => {
  const session = await serve(page, account({ mode: 'dark', primary: '#0F766E' }))
  await page.goto(`${origin}/login`)
  await expect(page).toHaveURL(`${origin}/`)
  await expect(page.locator('.nvop-hero h1')).toBeVisible()
  await page.locator('.nvop-header').getByRole('link', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(`${origin}/super-admin/dashboard`)
  expect(session.logins).toBe(0)
})

test('expired bookmarks preserve the notice when entering the renamed signin page', async ({ page }) => {
  await serve(page)
  await page.goto(`${origin}/login?expired=1`)
  await expect(page).toHaveURL(`${origin}/?expired=1`)
  await page.locator('.nvop-header').getByRole('link', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(`${origin}/signin?expired=1`)
  await expect(page.getByRole('alert')).toContainText('Your session has expired')
})

test('a protected bookmark without a session opens the landing page', async ({ page }) => {
  await serve(page)
  await page.goto(`${origin}/super-admin/users`)
  await expect(page).toHaveURL(`${origin}/`)
  await expect(page.locator('.nvop-hero h1')).toBeVisible()
})
