import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'

const origin = 'http://nerve-landing.test'
const root = resolve('dist')
const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg' }

test.beforeEach(async ({ page }) => {
  await page.route(`${origin}/**`, route => {
    const pathname = new URL(route.request().url()).pathname
    if (pathname.startsWith('/api/')) return route.fulfill({ json: { user: null } })
    const file = resolve(root, `.${extname(pathname) ? pathname : '/index.html'}`)
    if (!file.startsWith(root + sep)) return route.fulfill({ status: 404 })
    return route.fulfill({ body: readFileSync(file), contentType: types[extname(file)] || 'application/octet-stream' })
  })
})

async function gotoLanding(page: Page, url = origin) {
  await page.goto(url)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

async function scrollHero(page: Page, progress: number) {
  await page.locator('.nvop-hero').evaluate((element, value) => {
    const header = document.querySelector('.nvop-header')!.getBoundingClientRect().height
    const pin = element.querySelector('.nvop-hero-pin')!
    const track = element.querySelector('.nvop-hero-art-track')!
    const artwork = element.querySelector('.nvop-hero-art')!
    const pinned = getComputedStyle(pin).position === 'sticky'
    const source = (pinned ? element : track).getBoundingClientRect()
    const height = (pinned ? pin : artwork).getBoundingClientRect().height
    window.scrollTo({ top: scrollY + source.top - header + (source.height - height) * value, behavior: 'instant' })
  }, progress)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

async function scrollWorkflow(page: Page, timeline: number, wait = true) {
  await page.locator('#workflows').evaluate((element, value) => {
    const header = document.querySelector('.nvop-header')!.getBoundingClientRect().height
    const pin = element.querySelector('.nvop-operations-pin')!.getBoundingClientRect().height
    window.scrollTo({ top: element.getBoundingClientRect().top + scrollY - header + (element.clientHeight - pin) * value / 4, behavior: 'instant' })
  }, timeline)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  if (wait) await expect.poll(async () => Number(await page.locator('#workflows').getAttribute('data-story-timeline'))).toBeCloseTo(timeline, 2)
}

async function scrollEntry(page: Page, selector: string, progress: number) {
  await page.locator(selector).evaluate((element, value) => window.scrollTo({ top: element.getBoundingClientRect().top + scrollY - innerHeight * (.8 - .6 * value), behavior: 'instant' }), progress)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

test('mobile navigation and department keyboard controls preserve internal access', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await gotoLanding(page)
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
  await gotoLanding(page)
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
    await expect(page.locator(`.nvop-workflow-visual`)).toHaveAttribute('aria-label', new RegExp(name))
    await expect(page.locator(`.nvop-workflow-visual .nvop-scene-svg`)).toBeVisible()
  }
})

test('reduced motion keeps each chosen workflow aligned and stops decorative motion', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await gotoLanding(page)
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

test('diagrams render without WebGL and keep all content available', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: function (type: string, ...options: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
      return Reflect.apply(original, this, [type, ...options])
    } })
  })
  await page.setViewportSize({ width: 320, height: 700 })
  await gotoLanding(page)
  await expect(page.locator('.nvop-hero-art .nvop-scene-svg')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('One Nerve')
  await page.getByRole('tab', { name: 'Media', exact: true }).click()
  await expect(page.getByRole('tabpanel')).toContainText('shoot calendars')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('hero frames follow scroll, reverse exactly and freeze when paused', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page)
  const scene = page.locator('.nvop-hero-art .nvop-scene-svg')
  const scroll = (progress: number) => scrollHero(page, progress)
  await expect(scene).toHaveAttribute('data-motion-phase', 'globe')
  await scroll(.5)
  await expect(scene).toHaveAttribute('data-motion-phase', 'orbit')
  const middle = await scene.innerHTML()
  await page.waitForTimeout(200)
  expect(await scene.innerHTML()).toBe(middle)
  await scroll(1)
  await expect(scene).toHaveAttribute('data-motion-phase', 'layers')
  await scroll(.5)
  await expect(scene).toHaveAttribute('data-motion-phase', 'orbit')
  expect(await scene.innerHTML()).toBe(middle)
  await page.getByRole('button', { name: 'Pause animations', exact: true }).click()
  await scroll(.2)
  await page.waitForTimeout(100)
  expect(await scene.innerHTML()).toBe(middle)
  await page.getByRole('button', { name: 'Play animations', exact: true }).click()
  await expect(scene).toHaveAttribute('data-motion-phase', 'wireframes')
})

test('multicolor department blocks drop without scrolling and stay assembled on reverse scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.addInitScript(() => localStorage.setItem('nerve.primary', '#BE123C'))
  await gotoLanding(page)
  const scene = page.locator('.nvop-department-art .nvop-scene-svg')
  await scrollEntry(page, '.nvop-department-art', .1)
  await expect.poll(async () => Number(await scene.getAttribute('data-frame-progress'))).toBeGreaterThan(.2)
  const middle = Number(await scene.getAttribute('data-frame-progress'))
  await page.waitForTimeout(200)
  expect(Number(await scene.getAttribute('data-frame-progress'))).toBeGreaterThan(middle)
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  for (const color of ['#edbd3d', '#5475ee', '#ed6e79']) await expect(scene.locator(`polygon[fill="${color}"]`).first()).toBeAttached()
  await scene.screenshot({ path: '/tmp/nerve-department-multicolor.png' })
  const assembled = await scene.innerHTML()
  await scrollEntry(page, '.nvop-department-art', .7)
  await scrollEntry(page, '.nvop-department-art', .2)
  expect(await scene.innerHTML()).toBe(assembled)
  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await expect(scene).toContainText('Briefs')
  await expect(page.getByRole('tab', { name: 'Design', exact: true })).toBeFocused()
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  for (const color of ['#add267', '#6680e3', '#d477b9']) await expect(scene.locator(`polygon[fill="${color}"]`).first()).toBeAttached()
})

test('the full-width brand finish reveals on entry and stays legible', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page)
  const outro = page.locator('.nvop-outro')
  const mark = page.locator('.nvop-outro-mark')
  await outro.evaluate(element => window.scrollTo(0, element.getBoundingClientRect().top + scrollY - innerHeight * .6))
  await expect(mark).toHaveCSS('opacity', '0')
  await outro.evaluate(element => window.scrollTo(0, element.getBoundingClientRect().top + scrollY))
  await expect(mark).toHaveCSS('opacity', '1')
  const pin = await page.locator('.nvop-outro-pin').boundingBox()
  expect(Math.abs(pin!.y)).toBeLessThanOrEqual(1)
  expect(pin!.width).toBe(1440)
  await expect(page.locator('.nvop-outro-bars')).toHaveCount(0)
  await expect(page.locator('.nvop-outro-backdrop')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.locator('.nvop-outro-pin')).toHaveCSS('position', 'relative')
  await expect(mark).toHaveCSS('opacity', '1')
})

test('paused and rapid department selection immediately show the chosen blocks', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page)
  await scrollEntry(page, '.nvop-department-art', .95)
  const scene = page.locator('.nvop-department-art .nvop-scene-svg')
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  await page.getByRole('button', { name: 'Pause animations', exact: true }).click()
  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await expect(scene.locator('[data-block-label="Briefs"]')).toHaveAttribute('opacity', '1')
  await page.getByRole('tab', { name: 'Outreach', exact: true }).click()
  await page.getByRole('tab', { name: 'Media', exact: true }).click()
  await expect(scene.locator('[data-block-label="Shoots"]')).toHaveAttribute('opacity', '1')
  await expect(scene.locator('[data-block-set="outgoing"]')).toHaveCount(0)
  await expect(scene.locator('[data-block-label]')).toHaveCount(3)
})

test('black canvas reaches every viewport edge', async ({ page }) => {
  for (const width of [320, 390, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 })
    await gotoLanding(page)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    const stage = await page.locator('.nvop-stage').boundingBox()
    expect(stage!.x).toBe(0)
    expect(stage!.width).toBe(width)
    await expect(page.locator('.nvop')).toHaveCSS('background-color', 'rgb(12, 13, 14)')
    await expect(page.locator('.nvop')).toHaveCSS('padding', '0px')
    await expect(page.locator('.nvop-studio-label')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})

test('operations copy and the persistent scroll-scrubbed diagram stay in the pinned stage', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page)
  const svg = page.locator('.nvop-workflow-visual .nvop-scene-svg')
  await scrollWorkflow(page, .2)
  await expect(svg).toBeVisible()
  await svg.evaluate(element => element.setAttribute('data-test-identity', 'same-svg'))
  const titleTop = (await page.locator('.nvop-operations-heading').boundingBox())!.y
  for (const timeline of [.36, .75, .89, 1.36, 1.75, 1.89, 2.36, 2.75, 2.89, 3.36, 3.75]) {
    await scrollWorkflow(page, timeline)
    await expect(svg).toHaveAttribute('data-test-identity', 'same-svg')
    const title = await page.locator('.nvop-operations-heading').boundingBox()
    expect(Math.abs(title!.y - titleTop)).toBeLessThanOrEqual(1)
    for (const selector of ['.nvop-workflow-copy.is-active', '.nvop-workflow-rail', '.nvop-workflow-visual']) {
      const box = await page.locator(selector).boundingBox()
      expect(box!.y).toBeGreaterThanOrEqual(76)
      expect(box!.y + box!.height).toBeLessThanOrEqual(1000)
    }
  }
  await scrollWorkflow(page, 1.89)
  await expect(svg.locator('[data-sequence-mode]')).toHaveCount(2)
  const frame = await svg.innerHTML()
  await page.waitForTimeout(200)
  expect(await svg.innerHTML()).toBe(frame)
})

test('manual operations navigation keeps copy and diagram grouped on mobile and short screens', async ({ page }) => {
  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height })
    await gotoLanding(page)
    const story = page.locator('#workflows')
    await expect(story).not.toHaveClass(/is-scroll-story/)
    const rail = page.getByRole('navigation', { name: 'Platform walkthrough' })
    await rail.locator('a[href="#workflow-2"]').click()
    await expect(page.locator('.nvop-workflow-copy.is-active')).toHaveAttribute('data-workflow', '2')
    await expect(page.locator('.nvop-workflow-visual')).toHaveAttribute('aria-label', /Insights/)
    await expect(page.locator('.nvop-workflow-visual .nvop-scene-svg')).toBeVisible()
    const copy = await page.locator('.nvop-workflow-copy-stage').boundingBox()
    const diagram = await page.locator('.nvop-workflow-visual').boundingBox()
    if (width < 761) expect(diagram!.y - copy!.y - copy!.height).toBeLessThanOrEqual(25)
    else expect(Math.abs(diagram!.y + diagram!.height / 2 - copy!.y - copy!.height / 2)).toBeLessThan(3)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})

test('workflow deep links work without resize or motion settings pulling the visitor back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page, `${origin}/#workflow-2`)
  await expect(page.locator('.nvop-workflow-copy.is-active')).toHaveAttribute('data-workflow', '2')
  await expect(page.locator('.nvop-workflow-visual')).toHaveAttribute('aria-label', /Insights/)
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(100)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(page.getByRole('button', { name: 'Animations disabled by reduced motion preference' })).toBeDisabled()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(100)
  await expect(page.getByRole('heading', { level: 1 })).toBeInViewport()
})

test('wider page proportions reduce gutters and keep structured hero departments visible', async ({ page }) => {
  for (const width of [1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 })
    await gotoLanding(page)
    const wrap = await page.locator('.nvop-header-inner').boundingBox()
    expect(wrap!.x).toBeLessThan(width * .05)
    expect(wrap!.width).toBeGreaterThan(width * .9)
    const frame = page.locator('.nvop-hero-art')
    const scene = frame.locator('.nvop-scene-svg')
    await expect(scene).toBeVisible()
    for (const name of ['Branding', 'Design', 'Outreach', 'Media', 'SMC', 'Content']) {
      const node = scene.locator(`[data-diagram-label="${name}"]`)
      await expect(node).toBeVisible()
      const card = await node.boundingBox()
      const bounds = await frame.boundingBox()
      expect(card!.x).toBeGreaterThan(bounds!.x)
      expect(card!.x + card!.width).toBeLessThan(bounds!.x + bounds!.width)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})

test('reference sequence uses open orbital, layered, extruding and stacked Nerve drawings', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await gotoLanding(page)
  const rail = page.getByRole('navigation', { name: 'Platform walkthrough' })
  const visual = page.locator('.nvop-workflow-visual')
  const views = [
    ['orbit', '[data-orbit-path]', 3, ['Daily reports', 'Projects', 'Approvals', 'KRAs', 'Team roles', 'Calendar']],
    ['planes', '[data-data-planes]', 1, ['Shared knowledge']],
    ['extrusion', '[data-insight-column]', 1, ['View ready']],
    ['stack', '[data-knowledge-foundation]', 1, ['Knowledge-backed answers']],
  ] as const
  for (const [index, [view, selector, count, labels]] of views.entries()) {
    await rail.locator(`a[href="#workflow-${index}"]`).click()
    const scene = visual.locator('.nvop-scene-svg')
    await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
    await expect(scene.locator(`[data-reference-view="${view}"]`)).toBeVisible()
    await expect(scene.locator(selector)).toHaveCount(count)
    await expect(visual).not.toHaveClass(/nvop-diagram-frame/)
    await expect(scene.locator('.nvop-diagram-node')).toHaveCount(0)
    for (const label of labels) await expect(scene.locator(`[data-diagram-label="${label}"]`)).toBeVisible()
    const bounds = await visual.boundingBox()
    for (const label of await scene.locator('[data-diagram-label]').all()) {
      const box = await label.boundingBox()
      expect(box!.x).toBeGreaterThanOrEqual(bounds!.x)
      expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width)
    }
  }
  await expect(visual).toContainText('Knowledge')
  await expect(visual).toContainText('Workspace')
  await expect(visual).toContainText('Insights')
})

test('operations opening and closing reproduce the wireframe compositions with working Nerve access', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await gotoLanding(page)
  const opening = page.locator('.nvop-operations-intro')
  await opening.scrollIntoViewIfNeeded()
  await expect(opening.getByRole('heading', { level: 2 })).toHaveText('Streamline your operations.')
  const overview = opening.locator('[data-reference-view="overview"]')
  await expect(overview).toBeVisible()
  await expect(overview).toContainText('Team workflows')
  await expect(overview).toContainText('Shared knowledge')
  await expect(overview).toContainText('Role-based access')
  const ending = page.locator('.nvop-operations-upgrade')
  await ending.scrollIntoViewIfNeeded()
  await expect(ending.locator('[data-upgrade-connector]')).toBeVisible()
  await expect(ending.getByRole('heading', { level: 2 })).toHaveText('Upgrade your operations.')
  const heading = await ending.getByRole('heading', { level: 2 }).boundingBox()
  const nodes = await ending.locator('[data-reference-view="upgrade"] > g').all()
  for (const node of nodes) {
    const bounds = await node.boundingBox()
    expect(bounds!.x + bounds!.width < heading!.x || bounds!.x > heading!.x + heading!.width).toBe(true)
  }
  await ending.getByRole('link', { name: 'Open workspace', exact: true }).click()
  await expect(page).toHaveURL(`${origin}/signin`)
})

test('every operations construction holds, reverses exactly and respects pause', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page)
  const svg = page.locator('.nvop-workflow-visual .nvop-scene-svg')
  for (const [index, mode] of ['workspace', 'knowledge', 'insights', 'automation'].entries()) {
    await scrollWorkflow(page, index + .36)
    await expect(svg).toHaveAttribute('data-scene-mode', mode)
    await expect(svg).toHaveAttribute('data-motion-phase', 'transforming')
    const middle = await svg.innerHTML()
    await page.waitForTimeout(150)
    expect(await svg.innerHTML()).toBe(middle)
    await scrollWorkflow(page, index + .75)
    await expect(svg).toHaveAttribute('data-motion-phase', 'assembled')
    expect(await svg.innerHTML()).not.toBe(middle)
    await scrollWorkflow(page, index + .36)
    await expect(svg).toHaveAttribute('data-motion-phase', 'transforming')
    expect(await svg.innerHTML()).toBe(middle)
  }
  await page.getByRole('button', { name: 'Pause animations', exact: true }).click()
  const frozen = await svg.innerHTML()
  await scrollWorkflow(page, 3.6, false)
  await page.waitForTimeout(150)
  expect(await svg.innerHTML()).toBe(frozen)
  await page.locator('.nvop-workflow-rail a[href="#workflow-2"]').click()
  await expect(svg).toHaveAttribute('data-scene-mode', 'insights')
  await expect(svg).toHaveAttribute('data-motion-phase', 'assembled')
  await page.getByRole('button', { name: 'Play animations', exact: true }).click()
  await scrollWorkflow(page, 2.36)
  await expect(svg).toHaveAttribute('data-motion-phase', 'transforming')
})

test('scrolling keeps adjacent drawings in separate clipped lanes in both directions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page)
  const svg = page.locator('.nvop-workflow-visual .nvop-scene-svg')
  for (const timeline of [.82, .89, .96, 1.82, 1.89, 1.96, 2.82, 2.89, 2.96, 2.89, 1.89, .89]) {
    await scrollWorkflow(page, timeline)
    await expect(svg.locator('[data-sequence-mode]')).toHaveCount(2)
    const lanes = await svg.locator('[data-sequence-mode]').evaluateAll(elements => elements.map(element => {
      const group = element as SVGGraphicsElement
      const matrix = group.getScreenCTM()!
      const top = new DOMPoint(0, 0).matrixTransform(matrix).y
      const bottom = new DOMPoint(0, 460).matrixTransform(matrix).y
      const child = group.firstElementChild!
      return { top, bottom, clip: getComputedStyle(child).clipPath, opacity: getComputedStyle(group).opacity }
    }).sort((a, b) => a.top - b.top))
    expect(lanes[0].bottom).toBeLessThanOrEqual(lanes[1].top + 1)
    for (const lane of lanes) {
      expect(lane.clip).toMatch(/url\(/)
      expect(lane.opacity).toBe('1')
    }
  }
})

test('streamline cubes converge from different directions with reversible scroll and frozen pause', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page)
  const opening = page.locator('.nvop-operations-intro')
  const svg = opening.locator('.nvop-scene-svg')
  const cubes = svg.locator('[data-overview-cube] > g:first-child')
  const scroll = async (progress: number) => opening.evaluate((element, value) => {
    window.scrollTo(0, element.getBoundingClientRect().top + scrollY - innerHeight * (.25 - .4 * value))
  }, progress)
  const positions = () => cubes.evaluateAll(elements => elements.map(element => element.getBoundingClientRect().toJSON()))
  await scroll(0)
  await expect(svg).toBeVisible()
  await expect(svg).toHaveAttribute('data-motion-phase', 'dispersed')
  const dispersed = await positions()
  expect(dispersed[0].x - dispersed[1].x).toBeGreaterThan(200)
  expect(dispersed[0].y).toBeLessThan(dispersed[1].y)
  expect(dispersed[1].y).toBeLessThan(dispersed[2].y)
  await scroll(.45)
  await expect(svg).toHaveAttribute('data-motion-phase', 'gathering')
  await page.getByRole('button', { name: 'Pause animations', exact: true }).click()
  const midway = await svg.innerHTML()
  await scroll(.8)
  await page.waitForTimeout(150)
  expect(await svg.innerHTML()).toBe(midway)
  await page.getByRole('button', { name: 'Play animations', exact: true }).click()
  await scroll(1)
  await expect(svg).toHaveAttribute('data-motion-phase', 'aligned')
  const aligned = await positions()
  expect(Math.max(...aligned.map(cube => cube.x)) - Math.min(...aligned.map(cube => cube.x))).toBeLessThan(1)
  expect(aligned[0].bottom).toBeLessThan(aligned[1].top)
  expect(aligned[1].bottom).toBeLessThan(aligned[2].top)
  await scroll(.2)
  await expect(svg).toHaveAttribute('data-motion-phase', 'gathering')
  expect((await positions())[0].x - (await positions())[1].x).toBeGreaterThan(150)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(svg).toHaveAttribute('data-motion-phase', 'aligned')
})

test('INS fills both sides to the same base and restores intermediate 3D frames', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page, `${origin}/#workflow-2`)
  const scene = page.locator('.nvop-workflow-visual .nvop-scene-svg')
  const insights = scene.locator('[data-reference-view="extrusion"]')
  await expect(insights).toHaveAttribute('data-insight-phase', 'complete')
  const faces = insights.locator('[data-insight-column] [data-reference-cube] > g:has(> polygon[fill="var(--nvop-cube, #221dff)"])')
  await expect(faces).toHaveAttribute('opacity', '1')
  const geometry = await faces.locator('polygon[fill="var(--nvop-cube, #221dff)"]').evaluateAll(elements => {
    const [left, right] = elements as SVGPolygonElement[]
    return {
      leftHeight: left.points.getItem(3).y - left.points.getItem(0).y,
      rightHeight: right.points.getItem(2).y - right.points.getItem(1).y,
    }
  })
  expect(geometry.leftHeight).toBe(220)
  expect(geometry.rightHeight).toBe(220)
  await expect(insights.locator('[data-insight-trail]')).toHaveCount(0)
  await expect(insights.locator('[data-wire-columns] > [data-reference-cube]')).toHaveCount(7)
  await scrollWorkflow(page, 2.6)
  const middle = await scene.innerHTML()
  await page.waitForTimeout(250)
  expect(await scene.innerHTML()).toBe(middle)
  await scrollWorkflow(page, 2.75)
  await expect(insights).toHaveAttribute('data-insight-phase', 'complete')
  await scrollWorkflow(page, 2.6)
  await expect(insights).toHaveAttribute('data-insight-phase', 'climbing')
  expect(await scene.innerHTML()).toBe(middle)
})

test('closing connectors are scrubbed by scroll and stop without idle drift', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page)
  const scene = page.locator('.nvop-upgrade-lines .nvop-scene-svg')
  await scrollEntry(page, '.nvop-operations-upgrade', .35)
  await expect(scene).toHaveAttribute('data-motion-phase', 'transforming')
  const frame = await scene.innerHTML()
  await page.waitForTimeout(250)
  expect(await scene.innerHTML()).toBe(frame)
  await scrollEntry(page, '.nvop-operations-upgrade', .85)
  await expect.poll(() => scene.innerHTML()).not.toBe(frame)
  await scrollEntry(page, '.nvop-operations-upgrade', .35)
  await expect.poll(() => scene.innerHTML()).toBe(frame)
})


test('mobile manual selection joins the scroll timeline without jumping backward', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await gotoLanding(page)
  await page.locator('.nvop-workflow-rail a[href="#workflow-2"]').click()
  const scene = page.locator('.nvop-workflow-visual .nvop-scene-svg')
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  const anchor = await page.evaluate(() => scrollY)
  const complete = await scene.innerHTML()
  await page.evaluate(value => window.scrollTo({ top: value + 20, behavior: 'instant' }), anchor)
  await page.waitForTimeout(100)
  expect(await scene.innerHTML()).toBe(complete)
  await page.evaluate(value => window.scrollTo({ top: value - 180, behavior: 'instant' }), anchor)
  await expect(scene).toHaveAttribute('data-motion-phase', 'transforming')
  await page.evaluate(value => window.scrollTo({ top: value, behavior: 'instant' }), anchor)
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  expect(await scene.innerHTML()).toBe(complete)
})


test('the complete opening drawing and copy stay visible through desktop scroll phases', async ({ page }) => {
  for (const [width, height] of [[1440, 1000], [1920, 800], [901, 800]]) {
    await page.setViewportSize({ width, height })
    await gotoLanding(page)
    const scene = page.locator('.nvop-hero-art .nvop-scene-svg')
    const header = await page.locator('.nvop-header').boundingBox()
    await expect(page.locator('.nvop-hero-pin')).toHaveCSS('position', 'sticky')
    for (const [progress, phase] of [[0, 'globe'], [.22, 'wireframes'], [.5, 'orbit'], [.7, 'gather'], [.95, 'layers'], [1, 'layers']] as const) {
      await scrollHero(page, progress)
      await expect(scene).toHaveAttribute('data-motion-phase', phase)
      for (const selector of ['.nvop-hero-art', '#nvop-hero-title', '.nvop-hero .nvop-actions']) {
        const box = await page.locator(selector).boundingBox()
        expect(box!.y).toBeGreaterThanOrEqual(header!.height - 1)
        expect(box!.y + box!.height).toBeLessThanOrEqual(height + 1)
      }
    }
    const pin = await page.locator('.nvop-hero-pin').boundingBox()
    await page.evaluate(() => window.scrollBy({ top: 60, behavior: 'instant' }))
    await expect.poll(async () => (await page.locator('.nvop-hero-pin').boundingBox())!.y).toBeLessThan(pin!.y - 50)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})

test('mobile and short opening diagrams start at their own pin and remain visible through every phase', async ({ page }) => {
  for (const [width, height] of [[390, 844], [320, 700], [844, 390]]) {
    await page.setViewportSize({ width, height })
    await gotoLanding(page)
    const scene = page.locator('.nvop-hero-art .nvop-scene-svg')
    const header = await page.locator('.nvop-header').boundingBox()
    await expect(page.locator('.nvop-hero-pin')).toHaveCSS('position', 'relative')
    await scrollHero(page, -.15)
    await expect(scene).toHaveAttribute('data-motion-phase', 'globe')
    await expect(scene).toHaveAttribute('data-frame-progress', '0')
    for (const [progress, phase] of [[0, 'globe'], [.22, 'wireframes'], [.5, 'orbit'], [.7, 'gather'], [.95, 'layers'], [1, 'layers']] as const) {
      await scrollHero(page, progress)
      await expect(scene).toHaveAttribute('data-motion-phase', phase)
      const art = await page.locator('.nvop-hero-art').boundingBox()
      expect(art!.y).toBeGreaterThanOrEqual(header!.height - 1)
      expect(art!.y + art!.height).toBeLessThanOrEqual(height + 1)
    }
    await scrollHero(page, .5)
    const middle = await scene.innerHTML()
    await scrollHero(page, .95)
    await scrollHero(page, .5)
    expect(await scene.innerHTML()).toBe(middle)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})

test('reduced motion keeps the completed opening without extra pin travel', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 })
    await gotoLanding(page)
    await expect(page.locator('.nvop-hero-pin')).toHaveCSS('position', 'relative')
    await expect(page.locator('.nvop-hero-art')).toHaveCSS('position', 'relative')
    await expect(page.locator('.nvop-hero-art .nvop-scene-svg')).toHaveAttribute('data-motion-phase', 'layers')
    const track = await page.locator('.nvop-hero-art-track').boundingBox()
    const artwork = await page.locator('.nvop-hero-art').boundingBox()
    expect(Math.abs(track!.height - artwork!.height)).toBeLessThan(1)
  }
})

test('department drop freezes when paused and reduced motion shows complete blocks', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await gotoLanding(page)
  const scene = page.locator('.nvop-department-art .nvop-scene-svg')
  await scrollEntry(page, '.nvop-department-art', .1)
  await expect.poll(async () => Number(await scene.getAttribute('data-frame-progress'))).toBeGreaterThan(.25)
  await page.getByRole('button', { name: 'Pause animations', exact: true }).click()
  const frozen = await scene.innerHTML()
  await page.waitForTimeout(250)
  expect(await scene.innerHTML()).toBe(frozen)
  await page.getByRole('button', { name: 'Play animations', exact: true }).click()
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('tab', { name: 'Media', exact: true }).click()
  await expect(scene).toHaveAttribute('data-frame-progress', '1')
  await expect(scene.locator('[data-block-label="Shoots"]')).toHaveAttribute('opacity', '1')
  const reduced = await scene.innerHTML()
  await page.waitForTimeout(200)
  expect(await scene.innerHTML()).toBe(reduced)
})
