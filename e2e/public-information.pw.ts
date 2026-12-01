import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

const origin = 'http://nerve-public.test'
const root = resolve('dist')
const svg = readFileSync('src/assets/nerve1.svg', 'utf8')
const officialViewBox = /viewBox="([^"]+)"/.exec(svg)![1]
const officialPath = /<path[^>]*\bd="([^"]+)"/.exec(svg)![1]
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' }
const pages = [
  { path: '/privacy', title: 'Privacy & data', label: 'Privacy', section: 'retention-questions' },
  { path: '/terms', title: 'Terms of use', label: 'Terms', section: 'platform-administration' },
  { path: '/contact', title: 'Request workspace access', label: 'Request access', section: 'workspace-support' },
]

test.beforeEach(async ({ page }) => {
  await page.route(origin + '/**', route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.startsWith('/api/')) return route.fulfill({ json: { user: null } })
    const file = resolve(root, `.${extname(pathname) ? pathname : '/index.html'}`)
    if (!file.startsWith(root + sep)) return route.fulfill({ status: 404 })
    return route.fulfill({ body: readFileSync(file), contentType: types[extname(file)] || 'application/octet-stream' })
  })
})

async function ready(page: Page, path: string) {
  await page.goto(origin + path)
  await expect(page.locator('h1')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
}

for (const mode of ['dark', 'light']) {
  for (const width of [1440, 390, 320]) {
    for (const info of pages) {
      test(`${info.path} uses the official logo and aligned ${mode} layout at ${width}px`, async ({ page }) => {
        const errors: string[] = []
        page.on('pageerror', error => errors.push(error.message))
        await page.setViewportSize({ width, height: 1000 })
        await page.addInitScript(value => {
          localStorage.setItem('nerve.mode', value)
          localStorage.setItem('nerve.primary', '#BE123C')
        }, mode)
        await ready(page, info.path)
        await expect(page).toHaveTitle(`${info.title} | Nerve`)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(info.title)
        const logo = page.locator('.public-header').getByRole('img', { name: 'Nerve · Powered by Parul University' })
        await expect(logo.locator('svg')).toHaveAttribute('viewBox', officialViewBox)
        await expect(logo.locator('path').first()).toHaveAttribute('d', officialPath)
        await expect(logo.locator('path[fill="var(--nerve-primary)"]').first()).toHaveCSS('fill', 'rgb(190, 18, 60)')
        const expectedWordmark = mode === 'dark' ? 'rgb(221, 227, 238)' : 'rgb(27, 31, 84)'
        await expect(logo.locator('path[fill^="var(--nv-wordmark"]').first()).toHaveCSS('fill', expectedWordmark)
        await expect(page.getByRole('navigation', { name: 'Public navigation' }).getByRole('link', { name: info.label, exact: true })).toHaveAttribute('aria-current', 'page')
        await expect(page.locator('.public-header').getByRole('link', { name: 'Sign in', exact: true })).toBeVisible()
        await expect(page.locator('.public-header').getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', '/signin')
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
        const positions = await page.locator('.public-header-inner, .public-main, .public-footer-inner').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().x))
        expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(1)
        expect(errors).toEqual([])
        if (width !== 320) await page.screenshot({ path: `/tmp/nerve-${info.path.slice(1)}-${mode}-${width}.png`, fullPage: true })
      })
    }
  }
}

test('public navigation, section bookmarks and keyboard skip links preserve access', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await ready(page, '/privacy#retention-questions')
  const section = page.locator('#retention-questions')
  await expect(section).toBeVisible()
  const bounds = await section.boundingBox()
  const header = await page.locator('.public-header').boundingBox()
  expect(bounds!.y).toBeGreaterThanOrEqual(header!.height)
  await page.getByRole('navigation', { name: 'Public navigation' }).getByRole('link', { name: 'Terms', exact: true }).click()
  await expect(page).toHaveTitle('Terms of use | Nerve')
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await page.getByRole('navigation', { name: 'On this page' }).getByRole('link', { name: 'Your account and activity' }).click()
  await expect(page).toHaveURL(origin + '/terms#account-responsibility')
  await page.locator('.public-logo').click()
  await expect(page).toHaveURL(origin + '/')
  await expect(page.locator('.nvop-hero h1')).toBeVisible()
  await ready(page, '/contact')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('#public-content')).toBeFocused()
  await page.getByRole('link', { name: 'Sign in to Nerve', exact: true }).click()
  await expect(page).toHaveURL(origin + '/signin')
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
})

test('request access retains administrator-led setup for all six departments', async ({ page }) => {
  await ready(page, '/contact')
  await expect(page.getByRole('heading', { name: 'Administrator-managed access' })).toBeVisible()
  await expect(page.locator('.public-departments li')).toHaveText(['Branding', 'Design', 'Outreach', 'Media', 'SMC', 'Content'])
  await expect(page.locator('#account-setup')).toContainText('Your Super Admin creates your account')
  await expect(page.locator('form, input, textarea')).toHaveCount(0)
})
