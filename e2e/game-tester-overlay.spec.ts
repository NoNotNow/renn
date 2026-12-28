import { test, expect, type Page } from '@playwright/test'

const LAYOUT_COOKIE = 'rennGameTesterLayout'

interface StoredLayout {
  x: number
  y: number
  width: number
  height: number
  opacity: number
  zoom: number
  collapsed: boolean
}

async function openPlay(page: Page): Promise<void> {
  await page.goto('/renn/play')
  await expect(page.getByRole('button', { name: 'Spieltester' })).toBeVisible()
  await expect(page.locator('canvas').first()).toBeVisible()
}

async function openTester(page: Page): Promise<void> {
  await page.keyboard.press('Alt+Shift+KeyT')
  await expect(page.locator('[data-game-tester-panel]')).toBeVisible()
}

async function readLayoutCookie(page: Page): Promise<StoredLayout | null> {
  const cookies = await page.context().cookies()
  const cookie = cookies.find((entry) => entry.name === LAYOUT_COOKIE)
  return cookie ? (JSON.parse(decodeURIComponent(cookie.value)) as StoredLayout) : null
}

/** Sets a range input through React's onChange, which needs the native value setter. */
async function setRange(page: Page, label: string, value: string): Promise<void> {
  await page.getByRole('slider', { name: label }).evaluate((element, next) => {
    const input = element as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, next)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

test('keeps dragged, resized, faded and minimized layout across a real reload', async ({ page }) => {
  await openPlay(page)
  await openTester(page)
  const panel = page.locator('[data-game-tester-panel]')
  const before = await panel.boundingBox()
  if (!before) throw new Error('The tester has no box.')

  const header = await panel.locator('> div').first().boundingBox()
  if (!header) throw new Error('The tester has no header.')
  await page.mouse.move(header.x + 60, header.y + header.height / 2)
  await page.mouse.down()
  await page.mouse.move(header.x + 200, header.y + header.height / 2 + 90, { steps: 8 })
  await page.mouse.up()

  // The 24px corner handle reaches outside the panel, where `overflow: hidden` clips it,
  // so only its inner quarter is hittable: grab 6px inside the panel corner.
  const moved = await panel.boundingBox()
  if (!moved) throw new Error('The tester has no box.')
  const gripX = moved.x + moved.width - 6
  const gripY = moved.y + moved.height - 6
  await page.mouse.move(gripX, gripY)
  await page.mouse.down()
  await page.mouse.move(gripX + 50, gripY + 30, { steps: 8 })
  await page.mouse.up()

  await page.getByRole('button', { name: 'Layout einstellen' }).click()
  await setRange(page, 'Deckkraft des Fensters', '0.55')
  await page.getByRole('button', { name: 'Spieltester minimieren' }).click()
  await expect(panel).toHaveCSS('height', '29px')

  const stored = await readLayoutCookie(page)
  if (!stored) throw new Error('The layout cookie is missing.')
  expect(stored).toMatchObject({ opacity: 0.55, collapsed: true })
  expect(stored.x).toBeGreaterThan(16)
  expect(stored.y).toBeGreaterThan(64)
  expect(stored.width).toBeGreaterThan(before.width)

  await page.reload()
  await openPlay(page)
  await openTester(page)
  const restored = page.locator('[data-game-tester-panel]')
  await expect(restored).toHaveCSS('left', `${stored.x}px`)
  await expect(restored).toHaveCSS('top', `${stored.y}px`)
  await expect(restored).toHaveCSS('width', `${stored.width}px`)
  await expect(restored).toHaveCSS('height', '29px')
  await expect(restored).toHaveCSS('opacity', '0.55')

  await page.getByRole('button', { name: 'Spieltester aufklappen' }).click()
  await expect(restored).toHaveCSS('height', `${stored.height}px`)

  await page.getByRole('button', { name: 'Layout einstellen' }).click()
  await page.getByRole('button', { name: 'Layout zurücksetzen' }).click()
  await expect(restored).toHaveCSS('left', '16px')
  await expect(restored).toHaveCSS('top', '64px')
  await expect(restored).toHaveCSS('width', '390px')
  await expect(restored).toHaveCSS('height', '440px')
})

test('keeps the tester inside the game area when the window shrinks and stores the fitted layout', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 })
  await openPlay(page)
  await openTester(page)
  const panel = page.locator('[data-game-tester-panel]')
  const header = await panel.locator('> div').first().boundingBox()
  if (!header) throw new Error('The tester has no header.')
  await page.mouse.move(header.x + 60, header.y + header.height / 2)
  await page.mouse.down()
  await page.mouse.move(header.x + 2000, header.y + 2000, { steps: 8 })
  await page.mouse.up()

  const hostBox = () => page.locator('body').evaluate(() => {
    const element = document.querySelector('[data-game-tester-panel]')?.parentElement
    if (!element) throw new Error('The tester is not mounted in a host.')
    const rect = element.getBoundingClientRect()
    return { width: rect.width, height: rect.height }
  })

  await page.setViewportSize({ width: 520, height: 420 })
  await expect.poll(async () => (await hostBox()).height).toBeLessThan(600)
  await expect.poll(async () => {
    const box = await panel.boundingBox()
    const host = await hostBox()
    if (!box) return false
    return box.width <= host.width + 1 && box.height <= host.height + 1
  }).toBe(true)

  const fitted = await panel.boundingBox()
  const shrunk = await hostBox()
  if (!fitted) throw new Error('The tester has no box.')
  expect(fitted.x).toBeGreaterThanOrEqual(-1)
  expect(fitted.y).toBeGreaterThanOrEqual(-1)
  expect(fitted.x + fitted.width).toBeLessThanOrEqual(shrunk.width + 1)
  expect(fitted.y + fitted.height).toBeLessThanOrEqual(shrunk.height + 1)

  const stored = await readLayoutCookie(page)
  if (!stored) throw new Error('The layout cookie is missing.')
  expect(stored.width).toBeLessThanOrEqual(shrunk.width + 1)
  expect(stored.height).toBeLessThanOrEqual(shrunk.height + 1)
  expect(stored.x + stored.width).toBeLessThanOrEqual(shrunk.width + 1)
  expect(stored.y + stored.height).toBeLessThanOrEqual(shrunk.height + 1)
})

test('changes nothing about the game while the tester is closed and keeps game keys outside the tester', async ({ page }) => {
  await openPlay(page)
  expect(await page.locator('[data-game-tester-panel]').count()).toBe(0)
  expect(await readLayoutCookie(page)).toBeNull()

  await page.evaluate(() => {
    const seen: boolean[] = []
    Reflect.set(window, '__gameTesterKeySeen', seen)
    window.addEventListener('keydown', (event) => {
      if (event.code === 'KeyW') seen.push(event.defaultPrevented)
    })
  })

  await page.keyboard.press('w')
  await expect.poll(() => page.evaluate(() => (Reflect.get(window, '__gameTesterKeySeen') as boolean[]).length)).toBe(1)
  expect(await page.evaluate(() => (Reflect.get(window, '__gameTesterKeySeen') as boolean[])[0])).toBe(false)

  await openTester(page)
  await page.getByRole('button', { name: 'Layout einstellen' }).click()
  await page.getByRole('slider', { name: 'Deckkraft des Fensters' }).click()
  await page.keyboard.press('w')
  expect(await page.evaluate(() => (Reflect.get(window, '__gameTesterKeySeen') as boolean[]).length)).toBe(1)

  await page.keyboard.press('Alt+Shift+KeyT')
  await expect(page.locator('[data-game-tester-panel]')).toHaveCount(0)
  await expect(page.locator('canvas').first()).toBeVisible()
})
