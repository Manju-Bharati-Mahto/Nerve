import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

const origin = 'http://nerve-landing.test'
const root = resolve('dist')
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' }

test.use({ launchOptions: { args: ['--enable-unsafe-swiftshader', '--use-gl=angle', '--use-angle=swiftshader'] } })

test.beforeEach(async ({ page }) => {
  await page.route(`${origin}/**`, route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.startsWith('/api/')) return route.fulfill({ json: { user: null } })
    const file = resolve(root, `.${extname(pathname) ? pathname : '/index.html'}`)
    if (!file.startsWith(root + sep)) return route.fulfill({ status: 404 })
    return route.fulfill({ body: readFileSync(file), contentType: types[extname(file)] || 'application/octet-stream' })
  })
})

test('mobile navigation and department keyboard controls preserve internal access', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin)
  await page.getByRole('button', { name: 'Open menu', exact: true }).click()
  await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Platform', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toBeFocused()
  await page.getByRole('button', { name: 'Open menu', exact: true }).click()
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Departments', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toBeVisible()
  await page.getByRole('tab', { name: 'SMC', exact: true }).click()
  await expect(page.getByRole('tabpanel')).toContainText('institute coverage')
  await page.keyboard.press('ArrowRight')
  await expect(page.getByRole('tab', { name: 'Content', exact: true })).toBeFocused()
  await expect(page.getByRole('tabpanel')).toContainText('knowledge entries')
  await page.locator('.nvop-department-strip').getByRole('button', { name: 'Media', exact: true }).click()
  await page.getByRole('link', { name: 'Explore your department', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Media', exact: true })).toHaveAttribute('aria-selected', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.locator('.nvop-access').getByRole('link', { name: 'Request access', exact: true }).click()
  await expect(page).toHaveURL(`${origin}/contact`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Request access')
})

test('scrolling expands the illustrative sheet and advances the pinned workflow', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(origin)
  await page.locator('.nvop-sheet-scroll').evaluate(element => window.scrollTo(0, element.getBoundingClientRect().top + scrollY - innerHeight * .5))
  const sheet = page.locator('.nvop-sheet')
  const initial = await sheet.boundingBox()
  await page.locator('.nvop-sheet-scroll').evaluate(element => window.scrollTo(0, element.getBoundingClientRect().top + scrollY + element.clientHeight - innerHeight * .4))
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeGreaterThan(initial!.width * 1.08)
  await expect(page.getByText('Illustrative example · No live data')).toBeAttached()
  const rail = page.getByRole('navigation', { name: 'Platform walkthrough' })
  for (const [index, name] of ['Workspace', 'Knowledge', 'Insights', 'Ask AI'].entries()) {
    await rail.locator(`a[href="#workflow-${index}"]`).click()
    await expect(rail.locator('[aria-current="step"]')).toContainText(name)
    await expect(page.locator('.nvop-workflow-visual')).toHaveAttribute('aria-label', new RegExp(name))
  }
})

test('reduced motion keeps each chosen workflow aligned and stops decorative motion', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(origin)
  await expect(page.getByRole('button', { name: 'Animations disabled by reduced motion preference' })).toBeDisabled()
  const rail = page.getByRole('navigation', { name: 'Platform walkthrough' })
  await rail.locator('a[href="#workflow-0"]').click()
  await expect(rail.locator('[aria-current="step"]')).toContainText('Workspace')
  await expect(page.locator('.nvop-sheet')).toHaveCSS('transform', 'none')
  await expect(page.locator('.nvop-access-wire').first()).toHaveCSS('animation-name', 'none')
  await rail.locator('a[href="#workflow-2"]').click()
  await expect(rail.locator('[aria-current="step"]')).toContainText('Insights')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 760, height: 1600 })
  await rail.locator('a[href="#workflow-0"]').click()
  await expect(rail.locator('[aria-current="step"]')).toContainText('Workspace')
})

test('WebGL failure keeps a useful diagram and all content available', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: function (type: string, ...options: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
      return Reflect.apply(original, this, [type, ...options])
    } })
  })
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto(origin)
  await expect(page.locator('.nvop-hero-art .nvop-scene-fallback')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('One Nerve')
  await page.getByRole('tab', { name: 'Media', exact: true }).click()
  await expect(page.getByRole('tabpanel')).toContainText('shoot calendars')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test.describe('rendered isometric animation', () => {
  test('blue blocks animate and the pause control freezes them', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(origin)
    const canvas = page.locator('.nvop-hero-art canvas')
    await expect(canvas).toBeVisible({ timeout: 10000 })
    const moving = await canvas.screenshot()
    await expect.poll(async () => moving.equals(await canvas.screenshot()), { timeout: 5000 }).toBe(false)
    await page.getByRole('button', { name: 'Pause animations', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Play animations', exact: true })).toHaveAttribute('aria-pressed', 'true')
    expect(await page.locator('[data-reveal]').evaluateAll(elements => elements.flatMap(element => element.getAnimations()).filter(animation => animation.playState === 'running').length)).toBe(0)
    const stopped = await canvas.screenshot()
    await expect.poll(async () => stopped.equals(await canvas.screenshot())).toBe(true)
    await page.waitForTimeout(400)
    expect(stopped.equals(await canvas.screenshot())).toBe(true)
    await page.getByRole('button', { name: 'Play animations', exact: true }).click()
    await expect.poll(async () => stopped.equals(await canvas.screenshot()), { timeout: 5000 }).toBe(false)
  })
})
