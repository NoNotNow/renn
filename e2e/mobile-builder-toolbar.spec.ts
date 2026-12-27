import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

test('mobile Builder keeps the editor toolbar accessible alongside the menu', async ({ page }) => {
  await page.goto('/renn/')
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
  const toggle = page.getByRole('button', { name: 'Mobile performance mode' })
  await expect(toggle).toBeVisible()
  const bounds = await toggle.boundingBox()
  expect(bounds!.y).toBeLessThan(72)
  expect(bounds!.x + bounds!.width).toBeGreaterThan(350)
  const pressed = await toggle.getAttribute('aria-pressed')
  await toggle.click()
  await expect(toggle).not.toHaveAttribute('aria-pressed', pressed!)
})
