import { test, expect } from '@playwright/test'

/**
 * WebGPU backend, with WebGL as the guaranteed fallback.
 *
 * The renderer factory annotates its canvas with the backend it actually built
 * (`data-renderer`, `data-meshlets`, `data-renderer-fallback` — see
 * `src/runtime/sceneRenderer.ts`), so this spec asserts the *outcome* instead of guessing from GPU
 * counters: either a working WebGPU canvas, or a clean WebGL fallback with the reason surfaced.
 *
 * Missing hardware must never fail the suite: when the browser exposes no `navigator.gpu` the test
 * verifies the fallback and then skips with the observed reason.
 */

const RENDERER_CANVAS = 'canvas[data-renderer]'

test.describe('WebGPU renderer backend', () => {
  test('builds WebGPU, or falls back to WebGL with a surfaced reason', async ({ page }) => {
    const pageErrors: Error[] = []
    page.on('pageerror', (err) => pageErrors.push(err))

    await page.goto('/renn/?renderer=webgpu')

    const canvas = page.locator(RENDERER_CANVAS).first()
    // World load + `WebGPURenderer.init()` + `compileAsync()`: give a cold dev server room.
    await expect(canvas).toBeVisible({ timeout: 30_000 })

    const hasNavigatorGpu = await page.evaluate(() => {
      const gpu = (navigator as Navigator & { gpu?: unknown }).gpu
      return typeof gpu === 'object' && gpu !== null
    })

    const backend = await canvas.getAttribute('data-renderer')
    const meshlets = await canvas.getAttribute('data-meshlets')
    const fallbackReason = await canvas.getAttribute('data-renderer-fallback')
    const size = await canvas.evaluate((el: HTMLCanvasElement) => ({
      width: el.width,
      height: el.height,
      clientWidth: el.clientWidth,
      clientHeight: el.clientHeight,
    }))

    // Readable in the HTML report / CI log: this is the machine-specific outcome.
    console.log(
      `[webgpu-spec] navigator.gpu=${hasNavigatorGpu} backend=${backend} meshlets=${meshlets} ` +
        `fallback=${fallbackReason ?? 'none'} buffer=${size.width}x${size.height} ` +
        `css=${size.clientWidth}x${size.clientHeight}`,
    )

    // Both outcomes must have produced a real canvas: no blank/unbacked surface either way.
    expect(backend === 'webgpu' || backend === 'webgl').toBe(true)
    expect(size.clientWidth).toBeGreaterThan(0)
    expect(size.clientHeight).toBeGreaterThan(0)

    if (!hasNavigatorGpu) {
      // No WebGPU in this browser: only the silent WebGL fallback is acceptable, with a reason.
      expect(backend).toBe('webgl')
      expect(fallbackReason).toBeTruthy()
      expect(pageErrors).toEqual([])
      test.skip(
        true,
        `Browser exposes no navigator.gpu; verified silent WebGL fallback ("${fallbackReason}").`,
      )
      return
    }

    if (backend === 'webgpu') {
      expect(fallbackReason).toBeNull()
      // A meshlet renderer is the requested configuration; the flag must be reported explicitly.
      expect(meshlets === '1' || meshlets === '0').toBe(true)
      // The drawing buffer was sized, i.e. the WebGPU surface is backed and configured.
      expect(size.width).toBeGreaterThan(0)
      expect(size.height).toBeGreaterThan(0)
    } else {
      // WebGPU is exposed but unusable (no adapter, init threw, pipeline rejected): the app must
      // still render, and say why.
      expect(fallbackReason).toBeTruthy()
    }

    expect(pageErrors).toEqual([])
  })

  test('WebGL stays the default backend without any query override', async ({ page }) => {
    const pageErrors: Error[] = []
    page.on('pageerror', (err) => pageErrors.push(err))

    await page.goto('/renn/')
    const canvas = page.locator(RENDERER_CANVAS).first()
    await expect(canvas).toBeVisible({ timeout: 30_000 })

    expect(await canvas.getAttribute('data-renderer')).toBe('webgl')
    expect(await canvas.getAttribute('data-meshlets')).toBe('0')
    // The default path did not try WebGPU, so there is nothing to report as a fallback.
    expect(await canvas.getAttribute('data-renderer-fallback')).toBeNull()
    expect(pageErrors).toEqual([])
  })
})
