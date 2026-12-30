import { test, expect } from '@playwright/test'

// A small world with two avatars using different keyboard mappings.
const world = {
  version: '1.0',
  world: {
    gravity: [0, -9.81, 0],
    camera: { control: 'follow', mode: 'thirdPerson', target: 'first', distance: 8, height: 3 },
  },
  assets: {},
  transformers: {
    both: { type: 'input', inputMapping: { keyboard: {
      w: 'forward', a: 'left', s: 'backward', d: 'right', arrowUp: 'lift', space: 'jump',
    } } },
    arrows: { type: 'input', inputMapping: { keyboard: { arrowUp: 'forward', arrowDown: 'backward' } } },
  },
  entities: [
    { id: 'ground', bodyType: 'static', shape: { type: 'plane' } },
    { id: 'first', avatar: {}, bodyType: 'dynamic', shape: { type: 'box', width: 1, height: 1, depth: 1 },
      position: [0, 2, 0], transformers: ['both'] },
    { id: 'second', avatar: {}, bodyType: 'dynamic', shape: { type: 'box', width: 1, height: 1, depth: 1 },
      position: [4, 2, 0], transformers: ['arrows'] },
  ],
}

test('mobile pads follow the active avatar and support simultaneous touches', async ({ page, browserName }) => {
  await page.goto('/renn/play?world=' + encodeURIComponent(JSON.stringify(world)))
  const wasd = page.getByTestId('mobile-pad-wasd')
  const arrows = page.getByTestId('mobile-pad-arrows')
  await expect(wasd).toBeVisible()
  await expect(arrows).toBeVisible()
  await expect(page.getByRole('button', { name: 'Space', exact: true })).toBeVisible()
  if (browserName === 'chromium') {
    const a = await wasd.boundingBox()
    const b = await arrows.boundingBox()
    expect(a && b).toBeTruthy()
    const x0 = a!.x + a!.width / 2, y0 = a!.y + a!.height / 2
    const x1 = b!.x + b!.width / 2, y1 = b!.y + b!.height / 2
    const knob = wasd.locator('span').last()
    const restingTransform = await knob.evaluate((el) => getComputedStyle(el).transform)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [
      { x: x0, y: y0, id: 0 }, { x: x1, y: y1, id: 1 },
    ] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [
      { x: x0, y: y0 - 20, id: 0 }, { x: x1, y: y1 + 20, id: 1 },
    ] })
    await expect.poll(() => knob.evaluate((el) => getComputedStyle(el).transform)).not.toBe(restingTransform)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect.poll(() => knob.evaluate((el) => getComputedStyle(el).transform)).toBe(restingTransform)
    await cdp.detach()
  }
  await page.getByRole('button', { name: 'Next avatar' }).tap()
  await expect(wasd).toHaveCount(0)
  await expect(arrows).toBeVisible()
})
