import { test, expect, type Page } from '@playwright/test'

/**
 * The optional game tester must stay inactive by default: no panel, no stored layout cookie,
 * only its launcher, and the game keeps a plain input key (no preventDefault) while it runs.
 * Proven against two shipped example worlds loaded through the real Play session path.
 */
const WORLDS = [
  { id: 'self_hunt_rebuild', name: 'Self Hunt Rebuild' },
  { id: 'hunt_repair2', name: 'Hunt Repair 2' },
] as const

const LAUNCHER_NAME = 'Spieltester'
const LAYOUT_COOKIE = 'rennGameTesterLayout'
const RENDERER_CANVAS = 'canvas[data-renderer]'
const ASSET_CONCURRENCY = 12

interface KeyProbeEntry {
  code: string
  defaultPrevented: boolean
}

interface KeyProbeWindow {
  __rennKeyProbe?: KeyProbeEntry[]
}

/** Stores the shipped example world (and its assets) as the Play session — the same handover Builder uses. */
async function openExampleWorldInPlay(page: Page, worldId: string, worldName: string): Promise<void> {
  await page.goto('/renn/play')
  await page.evaluate(async ({ exampleId, worldName: name, concurrency }) => {
    const base = `/renn/exampleWorlds/${exampleId}`
    const persistenceUrl = '/renn/src/persistence/indexedDb.ts'
    const [{ defaultPersistence }, worldResponse] = await Promise.all([
      import(/* @vite-ignore */ persistenceUrl) as Promise<typeof import('../src/persistence/indexedDb')>,
      fetch(`${base}/world.json`),
    ])
    if (!worldResponse.ok) throw new Error(`world.json for ${exampleId} responded ${worldResponse.status}`)
    const world = await worldResponse.json() as { assets?: Record<string, { path?: string }> }

    // Assets are shipped next to the world; feed them through the session so models load for real.
    const assets = new Map<string, Blob>()
    const pending = Object.entries(world.assets ?? {})
    const worker = async (): Promise<void> => {
      for (let entry = pending.shift(); entry; entry = pending.shift()) {
        const [assetId, ref] = entry
        if (!ref?.path) continue
        const response = await fetch(`${base}/${ref.path}`)
        if (response.ok) assets.set(assetId, await response.blob())
      }
    }
    await Promise.all(Array.from({ length: concurrency }, worker))

    await defaultPersistence.savePlaySessionWorld(
      world as import('../src/types/world').RennWorld,
      assets,
      { id: `example:${exampleId}`, name },
    )
  }, { exampleId: worldId, worldName, concurrency: ASSET_CONCURRENCY })
  await page.goto('/renn/play?session=1')
}

async function installedKeyProbe(page: Page): Promise<void> {
  await page.evaluate(() => {
    const probe = window as unknown as KeyProbeWindow
    probe.__rennKeyProbe = []
    window.addEventListener('keydown', (event) => {
      probe.__rennKeyProbe!.push({ code: event.code, defaultPrevented: event.defaultPrevented })
    })
  })
}

test.use({
  viewport: { width: 1100, height: 760 },
  launchOptions: { args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
})

for (const world of WORLDS) {
  test(`keeps the game tester inactive by default in ${world.id}`, async ({ page }) => {
    test.setTimeout(600_000)
    const pageErrors: Error[] = []
    page.on('pageerror', (error) => pageErrors.push(error))
    // Play silently substitutes the sample world when the session is missing or invalid; that would
    // make every assertion below vacuous, so treat it as a failure of world loading.
    const sampleWorldFallbacks: string[] = []
    page.on('console', (message) => {
      if (message.text().includes('sampleWorld')) sampleWorldFallbacks.push(message.text())
    })

    await openExampleWorldInPlay(page, world.id, world.name)
    await expect(page.locator(RENDERER_CANVAS).first()).toBeVisible({ timeout: 300_000 })
    await installedKeyProbe(page)

    // The tester stays closed: no panel in the DOM and no memoised layout cookie.
    await expect(page.locator('[data-game-tester-panel]')).toHaveCount(0)
    const cookies = await page.context().cookies()
    expect(cookies.find((cookie) => cookie.name === LAYOUT_COOKIE)).toBeUndefined()

    // Only its launcher is offered, and the game itself is rendering.
    await expect(page.getByRole('button', { name: LAUNCHER_NAME, exact: true })).toBeVisible({ timeout: 60_000 })

    // A plain game key reaches the page untouched.
    await page.keyboard.press('KeyW')
    const pressedKeys = (): Promise<KeyProbeEntry[]> => page.evaluate(
      () => (window as unknown as KeyProbeWindow).__rennKeyProbe!.filter((entry) => entry.code === 'KeyW'),
    )
    await expect.poll(async () => (await pressedKeys()).length, { timeout: 20_000 }).toBeGreaterThan(0)
    const keyEvents = await pressedKeys()
    expect(keyEvents.map((entry) => entry.defaultPrevented)).toEqual(keyEvents.map(() => false))

    // Still closed after playing, the shipped world really loaded, and it raised no page errors.
    await expect(page.locator('[data-game-tester-panel]')).toHaveCount(0)
    expect((await page.context().cookies()).find((cookie) => cookie.name === LAYOUT_COOKIE)).toBeUndefined()
    expect(sampleWorldFallbacks).toEqual([])
    expect(pageErrors).toEqual([])
  })
}
