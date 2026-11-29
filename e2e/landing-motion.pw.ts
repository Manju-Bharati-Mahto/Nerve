import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

const origin = 'http://nerve-landing.test'
const root = resolve('dist')
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' }

test.beforeEach(async ({ page }) => {
  await page.route(`${origin}/**`, route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.startsWith('/api/')) return route.fulfill({ json: { user: null } })
    const file = resolve(root, `.${extname(pathname) ? pathname : '/index.html'}`)
    if (!file.startsWith(root + sep)) return route.fulfill({ status: 404 })
    return route.fulfill({ body: readFileSync(file), contentType: types[extname(file)] || 'application/octet-stream' })
  })
})

test('department controls preserve the internal access path on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin)
  await page.getByRole('button', { name: 'Open menu', exact: true }).click()
  await page.getByRole('navigation').getByRole('link', { name: 'Our departments' }).click()
  await expect(page.getByRole('button', { name: 'Open menu', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Next department', exact: true }).click()
  await expect(page.locator('.nr-carousel-controls p')).toContainText('Outreach')
  await page.getByRole('button', { name: 'SMC', exact: true }).click()
  await expect(page.locator('.nr-chosen')).toContainText('Institute coverage')
  await expect(page.getByRole('button', { name: 'SMC', exact: true })).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.getByRole('link', { name: 'Request access from your administrator.' }).click()
  await expect(page).toHaveURL(`${origin}/contact`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Request access')
})

test('reduced motion pauses footage and explicit play recovers after autoplay rejection', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      return document.documentElement.dataset.allowPlayback ? play.call(this) : Promise.reject(new DOMException('Autoplay blocked', 'NotAllowedError'))
    }
  })
  await page.goto(origin)
  await expect(page.locator('.nr-reduced-stats')).toBeAttached()
  expect(await page.locator('video').evaluateAll(videos => videos.every(video => video.paused))).toBe(true)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(page.getByRole('button', { name: 'Play hero team footage' })).toBeVisible()
  await page.evaluate(() => { document.documentElement.dataset.allowPlayback = 'true' })
  await page.getByRole('button', { name: 'Play hero team footage' }).click()
  await expect(page.getByRole('button', { name: 'Pause hero team footage' })).toBeVisible()
  await page.locator('#in-motion').scrollIntoViewIfNeeded()
  await expect.poll(() => page.locator('video').first().evaluate(video => video.paused)).toBe(true)
})

test('all pinned statistics remain readable on a landscape phone', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 })
  await page.goto(origin)
  for (const [progress, value] of [[.1, '06'], [.5, '15'], [.85, '01']] as const) {
    await page.locator('.nr-impact').evaluate((element, position) => {
      window.scrollTo(0, element.getBoundingClientRect().top + scrollY + (element.clientHeight - innerHeight) * position)
    }, progress)
    await expect(page.locator('.nr-stat-number')).toHaveText(value)
    const label = await page.locator('.nr-stat h3').boundingBox()
    expect(label).not.toBeNull()
    expect(label!.y).toBeGreaterThanOrEqual(0)
    expect(label!.y + label!.height).toBeLessThanOrEqual(390)
  }
})
