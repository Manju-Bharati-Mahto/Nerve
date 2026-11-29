import { test, expect } from '@playwright/test'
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
    await expect(page.locator(`.nvop-workflow-visual`)).toHaveAttribute('aria-label', new RegExp(name))
    await expect(page.locator(`.nvop-workflow-visual .nvop-scene-svg`)).toBeVisible()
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

test('diagrams render without WebGL and keep all content available', async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: function (type: string, ...options: unknown[]) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null
      return Reflect.apply(original, this, [type, ...options])
    } })
  })
  await page.setViewportSize({ width: 320, height: 700 })
  await page.goto(origin)
  await expect(page.locator('.nvop-hero-art .nvop-scene-svg')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('One Nerve')
  await page.getByRole('tab', { name: 'Media', exact: true }).click()
  await expect(page.getByRole('tabpanel')).toContainText('shoot calendars')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})

test('hero follows globe, orbit and layered states, and pause freezes the diagrams', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(origin)
  const scene = page.locator('.nvop-hero-art .nvop-scene-svg')
  await expect(scene).toBeVisible()
  await expect(scene).toHaveAttribute('data-motion-phase', 'globe')
  await expect(scene).toHaveAttribute('data-motion-phase', 'orbit', { timeout: 5000 })
  await expect(scene).toHaveAttribute('data-motion-phase', 'layers', { timeout: 5000 })
  await page.getByRole('button', { name: 'Pause animations', exact: true }).click()
  expect(await page.locator('[data-reveal]').evaluateAll(elements => elements.flatMap(element => element.getAnimations()).filter(animation => animation.playState === 'running').length)).toBe(0)
  const stopped = await scene.innerHTML()
  await page.waitForTimeout(250)
  expect(await scene.innerHTML()).toBe(stopped)
  await page.getByRole('button', { name: 'Play animations', exact: true }).click()
  await expect.poll(() => scene.innerHTML()).not.toBe(stopped)
})

test('department changes clear and reassemble the blocks while retaining their platform', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(origin)
  await page.getByRole('tab', { name: 'Branding', exact: true }).click()
  const scene = page.locator('.nvop-department-art .nvop-scene-svg')
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  const before = await scene.innerHTML()
  await scene.evaluate(element => {
    element.setAttribute('data-observed-phases', '')
    new MutationObserver(() => {
      const phase = element.getAttribute('data-motion-phase') || ''
      const phases = (element.getAttribute('data-observed-phases') || '').split(',')
      if (!phases.includes(phase)) element.setAttribute('data-observed-phases', [...phases, phase].join(','))
      if (phase === 'platform') {
        const visibleBlocks = [...element.querySelectorAll('[data-block-label]')].filter(block => Number(block.getAttribute('opacity')) > .01).length
        element.setAttribute('data-platform-visible-blocks', String(visibleBlocks))
      }
    }).observe(element, { attributes: true, attributeFilter: ['data-motion-phase'] })
  })
  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  await expect(scene).toHaveAttribute('data-motion-phase', 'outgoing')
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  await expect(scene).toHaveAttribute('data-observed-phases', /outgoing,platform,incoming,assembled/)
  await expect(scene).toHaveAttribute('data-platform-visible-blocks', '0')
  await expect(scene).toContainText('Briefs')
  expect(await scene.innerHTML()).not.toBe(before)
  await expect(page.getByRole('tab', { name: 'Design', exact: true })).toBeFocused()
})

test('the full-width brand finish reveals on entry and stays legible', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(origin)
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

test('paused and rapid department selection show the newly selected blocks', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(origin)
  await page.getByRole('button', { name: 'Pause animations', exact: true }).click()
  await page.getByRole('tab', { name: 'Design', exact: true }).click()
  const scene = page.locator('.nvop-department-art .nvop-scene-svg')
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  await expect(scene.locator('[data-block-label="Briefs"]')).toHaveAttribute('opacity', '1')
  await page.getByRole('button', { name: 'Play animations', exact: true }).click()
  await page.getByRole('tab', { name: 'Outreach', exact: true }).click()
  await expect(scene).toHaveAttribute('data-motion-phase', 'outgoing')
  await page.getByRole('tab', { name: 'Media', exact: true }).click()
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  await expect(scene.locator('[data-block-label="Shoots"]')).toHaveAttribute('opacity', '1')
  await expect(scene.locator('[data-block-set="outgoing"]')).toHaveCount(0)
})

test('black canvas reaches every viewport edge', async ({ page }) => {
  for (const width of [320, 390, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 })
    await page.goto(origin)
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

test('operations title, copy and one continuously animated diagram stay in the same pinned stage', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(origin)
  const story = page.locator('#workflows')
  const visual = page.locator('.nvop-workflow-visual')
  const svg = visual.locator('.nvop-scene-svg')
  const scroll = async (position: number) => story.evaluate((element, value) => {
    const header = document.querySelector('.nvop-header')!.getBoundingClientRect().height
    const pin = element.querySelector('.nvop-operations-pin')!.getBoundingClientRect().height
    window.scrollTo(0, element.getBoundingClientRect().top + scrollY - header + (element.clientHeight - pin) * value / 3)
  }, position)
  await scroll(0)
  await expect(svg).toBeVisible()
  await svg.evaluate(element => element.setAttribute('data-test-identity', 'same-svg'))
  const titleTop = (await page.locator('.nvop-operations-heading').boundingBox())!.y
  for (const position of [0, .7, 1.35, 2.2, 3]) {
    await scroll(position)
    await expect.poll(async () => Number(await story.getAttribute('data-story-position'))).toBeCloseTo(position, 1)
    await expect(svg).toHaveAttribute('data-test-identity', 'same-svg')
    const title = await page.locator('.nvop-operations-heading').boundingBox()
    expect(Math.abs(title!.y - titleTop)).toBeLessThanOrEqual(1)
    for (const selector of ['.nvop-workflow-copy.is-active', '.nvop-workflow-rail', '.nvop-workflow-visual']) {
      const box = await page.locator(selector).boundingBox()
      expect(box!.y).toBeGreaterThanOrEqual(76)
      expect(box!.y + box!.height).toBeLessThanOrEqual(1000)
    }
  }
  await scroll(1.35)
  await expect(svg.locator('[data-sequence-mode]')).toHaveCount(2)
  const moving = await svg.innerHTML()
  await expect.poll(() => svg.innerHTML()).not.toBe(moving)
})

test('manual operations navigation keeps copy and diagram grouped on mobile and short screens', async ({ page }) => {
  for (const [width, height] of [[390, 844], [844, 390]]) {
    await page.setViewportSize({ width, height })
    await page.goto(origin)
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
  await page.goto(`${origin}/#workflow-2`)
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
    await page.goto(origin)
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
  await page.goto(origin)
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
  await page.goto(origin)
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
  await expect(page).toHaveURL(`${origin}/login`)
})

test('reference cube transforms on entry and pause freezes it while navigation remains usable', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.goto(`${origin}/#workflow-0`)
  const visual = page.locator('.nvop-workflow-visual')
  const scene = visual.locator('.nvop-scene-svg')
  await expect(scene).toHaveAttribute('data-motion-phase', 'wireframe')
  const cube = scene.locator('[data-reference-view="orbit"] > [data-reference-cube]')
  const initialCube = await cube.boundingBox()
  await expect(scene).toHaveAttribute('data-motion-phase', 'transforming')
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  expect((await cube.boundingBox())!.height).toBeLessThan(initialCube!.height * .6)
  const before = await scene.innerHTML()
  await expect.poll(() => scene.innerHTML()).not.toBe(before)
  await page.getByRole('button', { name: 'Pause animations', exact: true }).click()
  const frozen = await scene.innerHTML()
  await page.waitForTimeout(200)
  expect(await scene.innerHTML()).toBe(frozen)
  await page.locator('.nvop-workflow-rail a[href="#workflow-1"]').click()
  await expect(scene).toHaveAttribute('data-scene-mode', 'knowledge')
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  await expect(scene.locator('[data-data-planes]')).toBeVisible()
  await page.getByRole('button', { name: 'Play animations', exact: true }).click()
  await page.locator('.nvop-workflow-rail a[href="#workflow-2"]').click()
  await expect(scene).toHaveAttribute('data-scene-mode', 'insights')
  const column = scene.locator('[data-insight-column] > [data-reference-cube]')
  const initialColumn = await column.boundingBox()
  await expect(scene).toHaveAttribute('data-motion-phase', 'assembled')
  expect((await column.boundingBox())!.height).toBeGreaterThan(initialColumn!.height * 1.5)
  await expect(scene.locator('[data-wire-columns]')).toBeVisible()
})
