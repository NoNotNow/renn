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

test('touching a character scene never requests pointer lock', async ({ page, browserName }) => {
  const characterWorld = {
    ...world,
    entities: world.entities.map((entity) => entity.id === 'first'
      ? { ...entity, bodyType: 'kinematic', characterController: {} }
      : entity),
  }
  await page.addInitScript(() => {
    const probe = { requests: 0, touchDowns: 0 }
    Object.assign(window, { pointerLockProbe: probe })
    Object.defineProperty(HTMLCanvasElement.prototype, 'requestPointerLock', {
      configurable: true,
      value: () => { probe.requests++; return Promise.resolve() },
    })
    document.addEventListener('pointerdown', (event) => {
      if (event.target instanceof HTMLCanvasElement && event.pointerType === 'touch') probe.touchDowns++
    }, true)
  })
  const probe = () => page.evaluate(() => (window as unknown as {
    pointerLockProbe: { requests: number; touchDowns: number }
  }).pointerLockProbe)
  await page.goto('/renn/play?world=' + encodeURIComponent(JSON.stringify(characterWorld)))
  await expect(page.getByTestId('mobile-pad-wasd')).toBeVisible()
  const canvas = page.locator('canvas').first()
  const box = await canvas.boundingBox()
  expect(box).toBeTruthy()
  const x = box!.x + box!.width / 2, y = box!.y + box!.height / 3
  await page.touchscreen.tap(x, y)
  await expect.poll(probe).toEqual({ requests: 0, touchDowns: 1 })
  if (browserName === 'chromium') {
    // The same scene must still request capture for a genuine mouse click.
    await page.mouse.click(x, y)
    await expect.poll(probe).toEqual({ requests: 1, touchDowns: 1 })
  }
})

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

test('mobile controls remain available in Builder edit navigation', async ({ page, browserName }) => {
  await page.addInitScript(() => localStorage.setItem('builderEditNavigationMode', 'true'))
  await page.goto('/renn/?example=av_neural_crowd')
  const editStatus = page.getByRole('status', { name: 'Edit-Modus aktiv' })
  const pad = page.getByTestId('mobile-pad-wasd')
  await expect(editStatus).toBeVisible()
  await expect(pad).toBeVisible({ timeout: 30_000 })
  if (browserName === 'chromium') {
    const box = await pad.boundingBox()
    expect(box).toBeTruthy()
    const x = box!.x + box!.width / 2, y = box!.y + box!.height / 2
    const knob = pad.locator('span').last()
    const restingTransform = await knob.evaluate((el) => getComputedStyle(el).transform)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 20, id: 0 }] })
    await expect.poll(() => knob.evaluate((el) => getComputedStyle(el).transform)).not.toBe(restingTransform)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  }
  await page.keyboard.press('Control+e')
  await expect(editStatus).toHaveCount(0)
  await expect(pad).toBeVisible()
  await page.keyboard.press('Control+e')
  await expect(editStatus).toBeVisible()
  await expect(pad).toBeVisible()
})

test.describe('touch control size', () => {
  test.use({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true })

  test('scales the pads from the scene-tools stepper and persists the factor', async ({ page }) => {
    await page.goto('/renn/play?world=' + encodeURIComponent(JSON.stringify(world)))
    const controls = page.getByTestId('mobile-keyboard-controls')
    const wasd = page.getByTestId('mobile-pad-wasd')
    await expect(wasd).toHaveCSS('width', '64px')
    await expect(controls).toHaveAttribute('data-control-scale', '1')
    await expect(page.getByRole('button', { name: 'Smaller touch controls' })).toBeEnabled()

    const larger = page.getByRole('button', { name: 'Larger touch controls' })
    for (let i = 0; i < 8; i += 1) await larger.tap()
    await expect(controls).toHaveAttribute('data-control-scale', '1.8')
    await expect(larger).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Smaller touch controls' })).toBeEnabled()

    // The largest factor must still fit: both pads inside the viewport, clear of the scene tools.
    const wasdBounds = (await wasd.boundingBox())!
    const arrowsBounds = (await page.getByTestId('mobile-pad-arrows').boundingBox())!
    const controlsBounds = (await controls.boundingBox())!
    const toolbarBounds = (await page.getByRole('toolbar', { name: 'Scene tools' }).boundingBox())!
    // Chromium lays out in 1/64 px, so compare the box instead of the computed CSS string.
    expect(wasdBounds.width).toBeCloseTo(115.2, 1)
    expect(controlsBounds.x).toBeGreaterThanOrEqual(0)
    expect(controlsBounds.x + controlsBounds.width).toBeLessThanOrEqual(390)
    expect(controlsBounds.y + controlsBounds.height).toBeLessThanOrEqual(664)
    expect(wasdBounds.x + wasdBounds.width).toBeLessThan(arrowsBounds.x)
    expect(controlsBounds.y).toBeGreaterThan(toolbarBounds.y + toolbarBounds.height)

    // A reload keeps the factor: it is persisted, not component state.
    await page.reload()
    await expect(page.getByTestId('mobile-keyboard-controls')).toHaveAttribute('data-control-scale', '1.8')
    expect((await page.getByTestId('mobile-pad-wasd').boundingBox())!.width).toBeCloseTo(115.2, 1)
  })

  test('offers no control-size stepper without touch input', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, hasTouch: false, isMobile: false })
    const page = await context.newPage()
    await page.goto('/renn/play?world=' + encodeURIComponent(JSON.stringify(world)))
    await expect(page.getByRole('toolbar', { name: 'Scene tools' })).toBeVisible()
    await expect(page.getByRole('group', { name: 'Touch controls size' })).toHaveCount(0)
    await expect(page.getByTestId('mobile-pad-wasd')).toHaveCount(0)
    await context.close()
  })
})
