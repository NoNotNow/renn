import { expect, test } from '@playwright/test'

test('large ground planes do not cover a raised surface as the camera moves', async ({ page }) => {
  await page.goto('/renn/')
  const result = await page.evaluate(async () => {
    const url = '/renn/e2e/helpers/groundDepthProbe.ts'
    const probe = await import(/* @vite-ignore */ url)
    return probe.measureGroundDepthErrors() as { incorrect: number; sampled: number }
  })
  expect(result.sampled).toBeGreaterThan(0)
  expect(result.incorrect).toBe(0)
})
