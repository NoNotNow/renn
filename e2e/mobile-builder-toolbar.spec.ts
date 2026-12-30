import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

test('mobile Builder keeps the editor toolbar accessible alongside the menu', async ({ page }) => {
  await page.goto('/renn/')
  await page.getByRole('button', { name: 'New project' }).click()
  const toolbar = page.getByRole('region', { name: 'Editor toolbar' })
  await expect(toolbar).toBeVisible()
  const move = toolbar.getByRole('button', { name: 'Move gizmo' })
  await move.scrollIntoViewIfNeeded()
  await move.click()
  await expect(move).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Open builder menu' }).click()
  await expect(page.getByRole('navigation', { name: 'Builder menu' })).toBeVisible()
})

test('mobile performance switch stays at the scene edge', async ({ page }) => {
  await page.goto('/renn/play')
  const toggle = page.getByRole('button', { name: 'Performance mode' })
  await expect(toggle).toBeVisible()
  const bounds = await page.getByRole('toolbar', { name: 'Scene tools' }).boundingBox()
  expect(bounds!.y).toBeLessThan(72)
  expect(bounds!.x + bounds!.width).toBeGreaterThan(350)
  const pressed = await toggle.getAttribute('aria-pressed')
  await toggle.click()
  await expect(toggle).not.toHaveAttribute('aria-pressed', pressed!)
})

test('scene tools fold and control the Builder minimap independently of the HUD', async ({ page }) => {
  await page.goto('/renn/')
  await page.getByRole('button', { name: 'New project' }).click()
  const tools = page.getByRole('toolbar', { name: 'Scene tools' })
  await expect(tools).toBeVisible()
  const minimap = tools.getByRole('button', { name: 'Minimap' })
  await expect(minimap).toHaveAttribute('aria-pressed', 'false')
  await minimap.click()
  await expect(page.getByRole('group', { name: 'Live mini-map' })).toBeVisible()
  await tools.getByRole('button', { name: 'Collapse scene tools' }).click()
  await expect(minimap).toHaveCount(0)
  await expect(page.getByRole('group', { name: 'Live mini-map' })).toBeVisible()
  await tools.getByRole('button', { name: 'Expand scene tools' }).click()
  await minimap.click()
  await expect(page.getByRole('group', { name: 'Live mini-map' })).toHaveCount(0)
})

test('play keeps the mobile minimap hidden until enabled from scene tools', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('gameHudVisibility', JSON.stringify({ minimap: true })))
  await page.goto('/renn/play')
  const minimap = page.getByRole('toolbar', { name: 'Scene tools' }).getByRole('button', { name: 'Minimap' })
  await expect(minimap).toHaveAttribute('aria-pressed', 'false')
  await minimap.click()
  await expect(page.getByRole('group', { name: 'Live mini-map' })).toBeVisible()
  await minimap.click()
  await expect(page.getByRole('group', { name: 'Live mini-map' })).toHaveCount(0)
})

test('scene tools allow game keys to reach window when a button has focus', async ({ page }) => {
  await page.goto('/renn/play')
  const performance = page.getByRole('button', { name: 'Performance mode' })
  await performance.focus()
  await page.evaluate(() => {
    window.addEventListener('keydown', event => { document.body.dataset.lastKey = event.code }, { once: true })
  })
  await page.keyboard.press('w')
  await expect(page.locator('body')).toHaveAttribute('data-last-key', 'KeyW')
})
